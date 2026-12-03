import { normalizePhone } from './phone.js';
import { parseQueue } from './sinkronBroadcast.js';

/**
 * Export lengkap satu antrean broadcast ke XLSX bergaya.
 *
 * Sumber data:
 * - queue lokal broadcast (semua target, termasuk draft yang belum diserahkan);
 * - seluruh pesan batch di wa-api (`GET /messages/all?batchId=`), dibaca per
 *   halaman 200 baris: status terbaru, jam per status, sesi, alasan gagal, isi
 *   pesan, dan jumlah percobaan (retry membuat baris baru dengan nomor sama).
 *
 * Bagian penyusun baris (`susunBarisExport`, `ringkasExport`) murni dan dites di
 * tests/js; penulisan workbook memakai exceljs yang dimuat saat dibutuhkan saja
 * supaya bundle halaman tidak membengkak.
 */

export const LABEL_STATUS = {
  draft: 'Draft (belum diserahkan)',
  queued: 'Antre di gateway',
  pending: 'Menunggu',
  pacing: 'Jeda pacing',
  sending: 'Sedang dikirim',
  sent: 'Terkirim',
  delivered: 'Diterima',
  read: 'Dibaca',
  failed: 'Gagal',
  invalid_number: 'Nomor tidak valid',
  not_registered: 'Tidak terdaftar WA',
  cancelled: 'Dibatalkan',
};

const KATEGORI = {
  sent: 'Berhasil',
  delivered: 'Berhasil',
  read: 'Berhasil',
  failed: 'Gagal',
  invalid_number: 'Gagal',
  not_registered: 'Gagal',
  cancelled: 'Dibatalkan',
  draft: 'Belum dikirim',
};
export const kategoriStatus = (s) => KATEGORI[s] || 'Menunggu';

const URUTAN_STATUS = Object.keys(LABEL_STATUS);
const URUTAN_KATEGORI = ['Berhasil', 'Gagal', 'Menunggu', 'Dibatalkan', 'Belum dikirim'];

/** Jam status dari wa-api: angka epoch ms atau string ISO → Date, selain itu null. */
function keTanggal(t) {
  if (t == null || t === '') return null;
  const d = new Date(typeof t === 'number' ? t : String(t));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Ambil seluruh pesan batch, halaman demi halaman (wa-api membatasi 200 per halaman). */
export async function ambilSemuaPesanBatch(batchId, { ambilHalaman, signal, onProgres, perHalaman = 200, maksHalaman = 500 }) {
  const semua = [];
  let total = null;
  for (let hal = 0; hal < maksHalaman; hal += 1) {
    if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError');
    const res = await ambilHalaman({ batchId, limit: perHalaman, offset: hal * perHalaman, signal });
    const list = Array.isArray(res) ? res : res?.messages || [];
    if (typeof res?.total === 'number') total = res.total;
    semua.push(...list);
    onProgres?.(semua.length, total);
    if (list.length < perHalaman || (total != null && semua.length >= total)) break;
  }
  return semua;
}

/**
 * Gabungkan queue lokal dengan pesan wa-api menjadi baris export.
 * Pesan wa-api urut terbaru dulu; baris pertama per nomor = status terkini.
 * Nomor yang ada di wa-api tapi tidak di queue lokal (mis. ditambah lewat API)
 * tetap diikutkan supaya export mencerminkan isi batch sebenarnya.
 */
export function susunBarisExport(broadcast, pesan = [], { customFor, namaSesi } = {}) {
  const terbaru = new Map();
  const percobaan = new Map();
  for (const m of pesan) {
    const k = normalizePhone(m.to);
    if (!k) continue;
    percobaan.set(k, (percobaan.get(k) || 0) + 1);
    const ada = terbaru.get(k);
    if (!ada || (keTanggal(m.timestamp)?.getTime() || 0) > (keTanggal(ada.timestamp)?.getTime() || 0)) terbaru.set(k, m);
  }

  const sesi = (id) => (id ? (namaSesi ? namaSesi(id) : id) : '');
  const baris = [];
  const dipakai = new Set();

  const buat = (item, m) => {
    const st = m?.statusTimes || {};
    const status = m?.status || (item?.status && item.status !== 'pending' ? item.status : 'draft');
    const k = normalizePhone(item?.phone || m?.to);
    return {
      nama: item?.name || m?.name || '',
      nomor: k,
      status,
      label: LABEL_STATUS[status] || status,
      kategori: kategoriStatus(status),
      sesi: sesi(m?.sessionId || item?.session || ''),
      messageId: m?.id || item?.messageId || '',
      masuk: keTanggal(m?.timestamp),
      terkirim: keTanggal(st.sent),
      diterima: keTanggal(st.delivered),
      dibaca: keTanggal(st.read),
      gagal: keTanggal(st.failed || st.invalid_number || st.not_registered || st.cancelled),
      alasan: m?.errorDetail || item?.error || '',
      percobaan: percobaan.get(k) || 0,
      pesan: m?.text || m?.caption || '',
      media: m?.hasMedia ? m?.fileName || m?.mediaType || 'Ada' : '',
      custom: (customFor ? customFor(item || { phone: k }) : item?.custom) || {},
    };
  };

  for (const item of parseQueue(broadcast)) {
    const k = normalizePhone(item.phone);
    if (k && dipakai.has(k)) continue;
    if (k) dipakai.add(k);
    baris.push(buat(item, terbaru.get(k)));
  }
  for (const [k, m] of terbaru) {
    if (!dipakai.has(k)) baris.push(buat(null, m));
  }
  return baris;
}

/** Hitungan per status, per kategori, dan per sesi untuk sheet Ringkasan. */
export function ringkasExport(baris) {
  const perStatus = {};
  const perKategori = Object.fromEntries(URUTAN_KATEGORI.map((k) => [k, 0]));
  const perSesi = {};
  for (const b of baris) {
    perStatus[b.status] = (perStatus[b.status] || 0) + 1;
    perKategori[b.kategori] = (perKategori[b.kategori] || 0) + 1;
    const s = b.sesi || '(belum ada)';
    perSesi[s] = perSesi[s] || { total: 0, berhasil: 0, gagal: 0 };
    perSesi[s].total += 1;
    if (b.kategori === 'Berhasil') perSesi[s].berhasil += 1;
    if (b.kategori === 'Gagal') perSesi[s].gagal += 1;
  }
  const diproses = perKategori.Berhasil + perKategori.Gagal;
  return {
    total: baris.length,
    perStatus: URUTAN_STATUS.filter((s) => perStatus[s]).map((s) => ({ status: s, label: LABEL_STATUS[s], jumlah: perStatus[s] }))
      .concat(Object.keys(perStatus).filter((s) => !LABEL_STATUS[s]).map((s) => ({ status: s, label: s, jumlah: perStatus[s] }))),
    perKategori,
    perSesi,
    tingkatBerhasil: diproses > 0 ? perKategori.Berhasil / diproses : null,
    tingkatDibaca: perKategori.Berhasil > 0 ? (perStatus.read || 0) / perKategori.Berhasil : null,
  };
}

/** Nama file aman: "Broadcast - <nama> - 2026-12-03 1405.xlsx". */
export function namaFileExport(broadcast, sekarang = new Date()) {
  const nama = String(broadcast?.name || 'broadcast').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${sekarang.getFullYear()}-${p(sekarang.getMonth() + 1)}-${p(sekarang.getDate())} ${p(sekarang.getHours())}${p(sekarang.getMinutes())}`;
  return `Broadcast - ${nama} - ${stamp}.xlsx`;
}

// ---------------------------------------------------------------------------
// Penulisan workbook
// ---------------------------------------------------------------------------

const WARNA = {
  brand: 'FFC2610C',
  brandDeep: 'FF5F2F04',
  brandWash: 'FFFDF0E0',
  garis: 'FFE3DCCB',
  zebra: 'FFFAF8F3',
  tinta: 'FF23301F',
  redup: 'FF6B6B5E',
};
const GAYA_KATEGORI = {
  Berhasil: { isi: 'FFE6F4EA', teks: 'FF1B5E20' },
  Gagal: { isi: 'FFFDECEA', teks: 'FF8A1C1C' },
  Menunggu: { isi: 'FFFFF4D6', teks: 'FF7A4A05' },
  Dibatalkan: { isi: 'FFEEEEEE', teks: 'FF555555' },
  'Belum dikirim': { isi: 'FFF1F1EC', teks: 'FF555555' },
};
const FORMAT_TANGGAL = 'dd/mm/yyyy hh:mm:ss';

/** Excel tidak punya zona waktu: geser ke jam lokal supaya sel tampil sesuai WIB/jam browser. */
const keLokal = (d) => (d ? new Date(d.getTime() - d.getTimezoneOffset() * 60000) : null);

const isi = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const garisTipis = { style: 'thin', color: { argb: WARNA.garis } };
const bingkai = { top: garisTipis, left: garisTipis, bottom: garisTipis, right: garisTipis };

function gayaHeader(row) {
  row.height = 22;
  row.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    c.fill = isi(WARNA.brand);
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    c.border = bingkai;
  });
}

function judul(ws, teks, sub, lebarKolom) {
  ws.mergeCells(1, 1, 1, lebarKolom);
  const a = ws.getCell(1, 1);
  a.value = teks;
  a.font = { bold: true, size: 15, color: { argb: WARNA.brandDeep } };
  a.alignment = { vertical: 'middle' };
  ws.getRow(1).height = 26;
  ws.mergeCells(2, 1, 2, lebarKolom);
  const b = ws.getCell(2, 1);
  b.value = sub;
  b.font = { italic: true, size: 9, color: { argb: WARNA.redup } };
}

function sheetRingkasan(wb, broadcast, ringkas, meta) {
  const ws = wb.addWorksheet('Ringkasan', { views: [{ showGridLines: false }], properties: { tabColor: { argb: WARNA.brand } } });
  ws.columns = [{ width: 30 }, { width: 44 }, { width: 14 }, { width: 14 }];
  judul(ws, `Laporan Broadcast: ${broadcast?.name || '-'}`, `Diekspor ${meta.diekspor.toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short' })} dari WA Blast Dashboard`, 4);

  let r = 4;
  const bagian = (teks) => {
    ws.mergeCells(r, 1, r, 4);
    const c = ws.getCell(r, 1);
    c.value = teks;
    c.font = { bold: true, size: 11, color: { argb: WARNA.brandDeep } };
    c.border = { bottom: { style: 'medium', color: { argb: WARNA.brand } } };
    r += 1;
  };
  const kv = (k, v, fmt) => {
    const ck = ws.getCell(r, 1);
    const cv = ws.getCell(r, 2);
    ck.value = k;
    ck.font = { bold: true, color: { argb: WARNA.redup }, size: 10 };
    ck.fill = isi(WARNA.zebra);
    cv.value = v ?? '-';
    cv.font = { color: { argb: WARNA.tinta }, size: 10 };
    if (fmt) cv.numFmt = fmt;
    cv.alignment = { wrapText: true, vertical: 'top', horizontal: 'left' };
    [ck, cv].forEach((c) => { c.border = bingkai; });
    r += 1;
  };

  bagian('Informasi broadcast');
  kv('Nama broadcast', broadcast?.name);
  kv('ID batch wa-api', broadcast?.batchId || '-');
  kv('Status broadcast', LABEL_BROADCAST[broadcast?.status] || broadcast?.status);
  kv('Segmen / target', broadcast?.groupName || '-');
  kv('Pesan', broadcast?.messageSource === 'manual' ? 'Teks manual' : broadcast?.templateTitle || '-');
  kv('Sesi pengirim', meta.namaSesi(broadcast?.sessionUsed) || 'Auto-Rotate');
  kv('Penerima mengenal pengirim', broadcast?.optIn ? 'Ya' : 'Tidak');
  kv('Dibuat', broadcast?.createdAt || '-');
  if (broadcast?.messageSource === 'manual' && broadcast?.messageContent) kv('Isi pesan', broadcast.messageContent);
  r += 1;

  bagian('Hasil pengiriman');
  const persen = (x) => (x == null ? '-' : x);
  kv('Total penerima', ringkas.total, '#,##0');
  URUTAN_KATEGORI.forEach((k) => {
    kv(k, ringkas.perKategori[k] || 0, '#,##0');
    const g = GAYA_KATEGORI[k];
    const c = ws.getCell(r - 1, 1);
    c.fill = isi(g.isi);
    c.font = { bold: true, color: { argb: g.teks }, size: 10 };
  });
  kv('Tingkat berhasil (dari yang diproses)', persen(ringkas.tingkatBerhasil), '0.0%');
  kv('Tingkat dibaca (dari yang berhasil)', persen(ringkas.tingkatDibaca), '0.0%');
  r += 1;

  bagian('Rincian per status');
  const hdr = ws.getRow(r);
  hdr.values = ['Status', 'Kategori', 'Jumlah', 'Persentase'];
  gayaHeader(hdr);
  r += 1;
  ringkas.perStatus.forEach((s) => {
    const row = ws.getRow(r);
    const kat = kategoriStatus(s.status);
    row.values = [s.label, kat, s.jumlah, ringkas.total ? s.jumlah / ringkas.total : 0];
    row.getCell(3).numFmt = '#,##0';
    row.getCell(4).numFmt = '0.0%';
    row.eachCell((c) => { c.border = bingkai; c.font = { size: 10, color: { argb: WARNA.tinta } }; });
    const g = GAYA_KATEGORI[kat];
    row.getCell(2).fill = isi(g.isi);
    row.getCell(2).font = { size: 10, bold: true, color: { argb: g.teks } };
    r += 1;
  });
  r += 1;

  bagian('Rincian per sesi pengirim');
  const hdr2 = ws.getRow(r);
  hdr2.values = ['Sesi', 'Total', 'Berhasil', 'Gagal'];
  gayaHeader(hdr2);
  r += 1;
  Object.entries(ringkas.perSesi).sort((a, b) => b[1].total - a[1].total).forEach(([s, v]) => {
    const row = ws.getRow(r);
    row.values = [s, v.total, v.berhasil, v.gagal];
    row.eachCell((c, i) => {
      c.border = bingkai;
      c.font = { size: 10, color: { argb: WARNA.tinta } };
      if (i > 1) c.numFmt = '#,##0';
    });
    row.getCell(2).alignment = { horizontal: 'right' };
    r += 1;
  });
  return ws;
}

const LABEL_BROADCAST = { idle: 'Siap mulai', in_progress: 'Berjalan', paused: 'Dijeda', completed: 'Selesai', failed: 'Gagal' };

function sheetPenerima(wb, nama, baris, kunciCustom, { tabColor } = {}) {
  const ws = wb.addWorksheet(nama, {
    views: [{ state: 'frozen', xSplit: 3, ySplit: 1 }],
    properties: tabColor ? { tabColor: { argb: tabColor } } : {},
  });
  const kolom = [
    { header: 'No', key: 'no', width: 6 },
    { header: 'Nama', key: 'nama', width: 24 },
    { header: 'Nomor WhatsApp', key: 'nomor', width: 17 },
    { header: 'Status', key: 'label', width: 22 },
    { header: 'Kategori', key: 'kategori', width: 14 },
    { header: 'Sesi pengirim', key: 'sesi', width: 20 },
    { header: 'Masuk antrean', key: 'masuk', width: 19, tanggal: true },
    { header: 'Terkirim', key: 'terkirim', width: 19, tanggal: true },
    { header: 'Diterima', key: 'diterima', width: 19, tanggal: true },
    { header: 'Dibaca', key: 'dibaca', width: 19, tanggal: true },
    { header: 'Gagal / batal pada', key: 'gagal', width: 19, tanggal: true },
    { header: 'Alasan gagal', key: 'alasan', width: 34 },
    { header: 'Percobaan', key: 'percobaan', width: 10 },
    { header: 'Message ID', key: 'messageId', width: 24 },
    { header: 'Media', key: 'media', width: 16 },
    { header: 'Isi pesan', key: 'pesan', width: 60 },
    ...kunciCustom.map((k) => ({ header: k, key: `c_${k}`, width: Math.min(30, Math.max(12, k.length + 4)) })),
  ];
  ws.columns = kolom.map(({ header, key, width }) => ({ header, key, width }));
  gayaHeader(ws.getRow(1));

  baris.forEach((b, i) => {
    const data = { ...b, no: i + 1 };
    ['masuk', 'terkirim', 'diterima', 'dibaca', 'gagal'].forEach((k) => { data[k] = keLokal(b[k]); });
    kunciCustom.forEach((k) => { data[`c_${k}`] = b.custom?.[k] ?? ''; });
    const row = ws.addRow(data);
    const zebra = i % 2 === 1;
    row.eachCell({ includeEmpty: true }, (c, n) => {
      c.border = bingkai;
      c.font = { size: 10, color: { argb: WARNA.tinta } };
      c.alignment = { vertical: 'top', wrapText: n === 12 || n === 16 };
      if (zebra) c.fill = isi(WARNA.zebra);
      if (kolom[n - 1]?.tanggal) c.numFmt = FORMAT_TANGGAL;
    });
    row.getCell('nomor').numFmt = '@';
    row.getCell('no').alignment = { horizontal: 'center', vertical: 'top' };
    row.getCell('percobaan').alignment = { horizontal: 'center', vertical: 'top' };
    const g = GAYA_KATEGORI[b.kategori] || GAYA_KATEGORI.Menunggu;
    ['label', 'kategori'].forEach((k) => {
      const c = row.getCell(k);
      c.fill = isi(g.isi);
      c.font = { size: 10, bold: true, color: { argb: g.teks } };
    });
    if (b.alasan) row.getCell('alasan').font = { size: 10, color: { argb: GAYA_KATEGORI.Gagal.teks } };
  });

  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, baris.length + 1), column: kolom.length } };
  return ws;
}

/**
 * Buat workbook dan unduh. Mengembalikan jumlah baris yang diekspor.
 * `ambilHalaman` = fetchMessages('all', {...}); `customFor(item)` = variabel
 * personalisasi penerima; `namaSesi(id)` = nama sesi untuk ditampilkan.
 */
export async function exportBroadcastXlsx(broadcast, { ambilHalaman, customFor, namaSesi = (s) => s, signal, onProgres } = {}) {
  let pesan = [];
  if (broadcast?.batchId) {
    pesan = await ambilSemuaPesanBatch(broadcast.batchId, {
      ambilHalaman,
      signal,
      onProgres: (n, total) => onProgres?.({ tahap: 'ambil', n, total }),
    });
  }
  onProgres?.({ tahap: 'susun' });

  const baris = susunBarisExport(broadcast, pesan, { customFor, namaSesi });
  const ringkas = ringkasExport(baris);
  const kunciCustom = [...new Set(baris.flatMap((b) => Object.keys(b.custom || {})))].filter((k) => !['name', 'nama', 'phone', 'nomor'].includes(k.toLowerCase()));

  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WA Blast Dashboard';
  wb.created = new Date();
  wb.title = `Broadcast ${broadcast?.name || ''}`;

  const diekspor = new Date();
  sheetRingkasan(wb, broadcast, ringkas, { diekspor, namaSesi });
  sheetPenerima(wb, 'Semua Penerima', baris, kunciCustom);
  const gagal = baris.filter((b) => b.kategori === 'Gagal');
  if (gagal.length > 0) sheetPenerima(wb, 'Gagal', gagal, kunciCustom, { tabColor: 'FFB23A2E' });
  const belum = baris.filter((b) => b.kategori === 'Menunggu' || b.kategori === 'Belum dikirim');
  if (belum.length > 0) sheetPenerima(wb, 'Belum Selesai', belum, kunciCustom, { tabColor: 'FFE0A100' });

  if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError');
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = namaFileExport(broadcast, diekspor);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return baris.length;
}
