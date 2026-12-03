import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  susunBarisExport,
  ringkasExport,
  ambilSemuaPesanBatch,
  namaFileExport,
  exportBroadcastXlsx,
} from '../../resources/js/lib/exportBroadcast.js';

const broadcast = {
  id: 7,
  name: 'Undangan: Rapat/Dosen',
  batchId: 'b1',
  status: 'completed',
  queue: [
    { phone: '081111', name: 'Ani', custom: { prodi: 'Fisika' } },
    { phone: '082222', name: 'Budi', status: 'draft' },
    { phone: '083333', name: 'Cici' },
  ],
};
const pesan = [
  // urutan terbaru dulu; 081111 dicoba dua kali (retry)
  { id: 'm3', to: '6281111', status: 'read', sessionId: 's1', timestamp: 3000, statusTimes: { sent: 3100, delivered: 3200, read: 3300 }, text: 'Halo Ani' },
  { id: 'm1', to: '6281111', status: 'failed', sessionId: 's1', timestamp: 1000, errorDetail: 'timeout' },
  { id: 'm2', to: '6283333', status: 'not_registered', sessionId: 's2', timestamp: 2000, errorDetail: 'Nomor tidak terdaftar', statusTimes: { not_registered: 2100 } },
  { id: 'm9', to: '6289999', status: 'queued', sessionId: 's2', timestamp: 2500 },
];

test('baris memakai status terbaru per nomor, menghitung percobaan, dan menyertakan draft', () => {
  const b = susunBarisExport(broadcast, pesan, { namaSesi: (s) => `Sesi ${s}` });
  assert.equal(b.length, 4);
  const [ani, budi, cici, ekstra] = b;
  assert.equal(ani.status, 'read');
  assert.equal(ani.messageId, 'm3');
  assert.equal(ani.percobaan, 2);
  assert.equal(ani.sesi, 'Sesi s1');
  assert.equal(ani.dibaca.getTime(), 3300);
  assert.deepEqual(ani.custom, { prodi: 'Fisika' });
  assert.equal(budi.status, 'draft');
  assert.equal(budi.kategori, 'Belum dikirim');
  assert.equal(cici.kategori, 'Gagal');
  assert.equal(cici.alasan, 'Nomor tidak terdaftar');
  assert.equal(cici.gagal.getTime(), 2100);
  assert.equal(ekstra.nomor, '6289999'); // ada di wa-api, tidak di queue lokal
  assert.equal(ekstra.kategori, 'Menunggu');
});

test('ringkasan per kategori, status, sesi, dan tingkat berhasil', () => {
  const r = ringkasExport(susunBarisExport(broadcast, pesan));
  assert.equal(r.total, 4);
  assert.equal(r.perKategori.Berhasil, 1);
  assert.equal(r.perKategori.Gagal, 1);
  assert.equal(r.perKategori['Belum dikirim'], 1);
  assert.equal(r.tingkatBerhasil, 0.5);
  assert.equal(r.tingkatDibaca, 1);
  assert.equal(r.perSesi.s1.berhasil, 1);
});

test('ambil semua halaman sampai total tercapai', async () => {
  const data = Array.from({ length: 450 }, (_, i) => ({ id: `m${i}`, to: `62800${i}` }));
  const panggil = [];
  const hasil = await ambilSemuaPesanBatch('b1', {
    ambilHalaman: async ({ limit, offset }) => {
      panggil.push(offset);
      return Object.assign(data.slice(offset, offset + limit), { total: data.length });
    },
  });
  assert.equal(hasil.length, 450);
  assert.deepEqual(panggil, [0, 200, 400]);
});

test('nama file aman dari karakter terlarang', () => {
  assert.equal(namaFileExport(broadcast, new Date(2026, 11, 3, 14, 5)), 'Broadcast - Undangan Rapat Dosen - 2026-12-03 1405.xlsx');
});

test('workbook bergaya terbentuk dan bisa dibaca ulang', async () => {
  const { default: ExcelJS } = await import('exceljs');
  let unduhan = null;
  globalThis.document = {
    body: { appendChild() {} },
    createElement: () => ({ click() { unduhan = this.download; }, remove() {} }),
  };
  let blob = null;
  const asli = URL.createObjectURL;
  URL.createObjectURL = (b) => { blob = b; return 'blob:x'; };
  URL.revokeObjectURL = () => {};
  try {
    const n = await exportBroadcastXlsx(broadcast, { ambilHalaman: async () => Object.assign(pesan.slice(), { total: pesan.length }) });
    assert.equal(n, 4);
    assert.match(unduhan, /\.xlsx$/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await blob.arrayBuffer()));
    assert.deepEqual(wb.worksheets.map((w) => w.name), ['Ringkasan', 'Semua Penerima', 'Gagal', 'Belum Selesai']);
    const ws = wb.getWorksheet('Semua Penerima');
    assert.equal(ws.getCell('A1').value, 'No');
    assert.equal(ws.getCell('A1').font.bold, true);
    assert.equal(ws.getCell('A1').fill.fgColor.argb, 'FFC2610C');
    assert.equal(ws.getCell('C2').value, '6281111');
    assert.equal(ws.getCell('D2').value, 'Dibaca');
    assert.equal(ws.getCell('D2').fill.fgColor.argb, 'FFE6F4EA');
    assert.ok(ws.getCell('J2').value instanceof Date);
    assert.equal(ws.getRow(1).values.at(-1), 'prodi');
    assert.ok(ws.autoFilter);
  } finally {
    URL.createObjectURL = asli;
    delete globalThis.document;
  }
});
