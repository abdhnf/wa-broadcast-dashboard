import { normalizePhone } from './phone.js';

/**
 * Sinkronisasi status broadcast dashboard dengan batch wa-api.
 *
 * Satu sumber aturan untuk halaman detail (polling) dan halaman list (sekali per
 * muat/refresh). Status `completed` sebelumnya hanya ditulis saat broadcast
 * dibuka di detail, sehingga broadcast yang selesai tanpa ditonton menggantung
 * di `in_progress` selamanya.
 *
 * Aturan yang sama ditulis ulang di PHP (`App\Services\SinkronBroadcast`) untuk
 * command server `wa:sinkron-broadcast`; ubah keduanya bersamaan.
 */

export const STATUS_SUKSES = ['sent', 'delivered', 'read'];
export const STATUS_GAGAL = ['failed', 'invalid_number', 'not_registered'];

/** Queue broadcast bisa berupa array atau string JSON (data lama). */
export function parseQueue(broadcast) {
  const q = broadcast?.queue;
  if (Array.isArray(q)) return q;
  if (typeof q === 'string') {
    try {
      const v = JSON.parse(q);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** Item yang belum pernah diserahkan ke gateway. */
export function itemDraft(item) {
  return !item?.messageId && (!item?.status || item.status === 'draft');
}

/** Broadcast yang statusnya perlu dicocokkan dengan wa-api. */
export function perluSinkron(broadcast) {
  return Boolean(broadcast?.batchId) && (broadcast.status === 'in_progress' || broadcast.status === 'paused');
}

/**
 * Bandingkan satu broadcast dengan summary batch wa-api.
 *
 * - status + messageId tiap item queue diambil dari `recipients` (baris
 *   terakhir per nomor = pesan terbaru, mis. hasil retry);
 * - sentCount/failedCount/deliveredCount/readCount dari `byStatus` (seluruh
 *   batch, bukan hanya 5.000 penerima pertama). deliveredCount = pernah sampai
 *   (delivered + read), readCount = dibaca;
 * - `completed` hanya bila `done`, tidak dijeda, tidak sedang mengirim, ada
 *   pesan di wa-api, dan tidak ada draft lokal yang belum diserahkan;
 * - batch dijeda di wa-api → `paused`.
 *
 * Bila summary terpotong (`truncated`), penerima yang tidak terlihat tidak bisa
 * dibuktikan sudah terkirim. Item tanpa jejak dianggap draft hanya bila wa-api
 * memegang lebih sedikit pesan daripada panjang queue.
 *
 * `batchHilang`: wa-api tidak punya satu pun pesan untuk batch ini padahal di
 * lokal sudah ada yang terkirim (pesan dibersihkan / batch milik akun lain).
 * Status tidak diubah otomatis; pemanggil menandainya "perlu dicek".
 *
 * Mengembalikan `patch` null bila tidak ada perubahan.
 */
export function hitungSinkron(broadcast, summary, { sending = false } = {}) {
  const queue = parseQueue(broadcast);
  const recipients = Array.isArray(summary?.recipients) ? summary.recipients : [];
  const total = Number(summary?.total) || 0;

  const liveMap = new Map();
  recipients.forEach((r) => {
    const k = normalizePhone(r.to);
    if (k && r.status) liveMap.set(k, r);
  });

  let queueBerubah = false;
  const nextQueue = queue.map((item) => {
    const live = liveMap.get(normalizePhone(item.phone));
    if (live && (live.status !== item.status || (live.id && live.id !== item.messageId))) {
      queueBerubah = true;
      return { ...item, status: live.status, messageId: live.id || item.messageId };
    }
    return item;
  });

  const by = summary?.byStatus || {};
  const sentCount = STATUS_SUKSES.reduce((a, k) => a + (Number(by[k]) || 0), 0);
  const failedCount = STATUS_GAGAL.reduce((a, k) => a + (Number(by[k]) || 0), 0);
  const readCount = Number(by.read) || 0;
  const deliveredCount = (Number(by.delivered) || 0) + readCount;

  const terpotong = Boolean(summary?.truncated);
  const draftTersisa = nextQueue.filter((i) => !liveMap.has(normalizePhone(i.phone)) && itemDraft(i));
  const adaDraft = terpotong ? draftTersisa.length > 0 && total < nextQueue.length : draftTersisa.length > 0;

  const sudahAdaTerkirim =
    queue.some((i) => i.messageId) ||
    Number(broadcast?.sentCount || 0) > 0 ||
    Number(broadcast?.failedCount || 0) > 0;
  const batchHilang = total === 0 && sudahAdaTerkirim;

  if (batchHilang) {
    return { patch: null, nextQueue: queue, adaDraft: queue.some(itemDraft), batchHilang: true };
  }

  let status = broadcast?.status;
  if (summary?.isPaused) {
    if (status === 'in_progress') status = 'paused';
  } else if (Boolean(summary?.done) && total > 0 && !adaDraft && !sending) {
    status = 'completed';
  }

  const angkaBerubah =
    sentCount !== Number(broadcast?.sentCount || 0) ||
    failedCount !== Number(broadcast?.failedCount || 0) ||
    deliveredCount !== Number(broadcast?.deliveredCount || 0) ||
    readCount !== Number(broadcast?.readCount || 0);
  const statusBerubah = status !== broadcast?.status;

  let patch = null;
  if (queueBerubah || angkaBerubah || statusBerubah) {
    patch = { sentCount, failedCount, deliveredCount, readCount, status };
    if (queueBerubah) patch.queue = nextQueue;
  }
  return { patch, nextQueue, adaDraft, batchHilang: false };
}

/**
 * Sinkronkan banyak broadcast sekaligus, maks. `konkurensi` permintaan paralel.
 *
 * Error per broadcast tidak menggagalkan yang lain. Hasil per id:
 * - `ok`          : summary terbaca (patch sudah dikirim bila ada perubahan);
 * - `perlu_dicek` : batch milik akun lain (403/404) atau tidak ada di wa-api;
 * - `gagal`       : gangguan jaringan/gateway, status lokal tidak diubah.
 * `adaDraft` hanya bermakna untuk `ok` dan `perlu_dicek` batch hilang.
 *
 * Berhenti mengambil broadcast baru saat `signal` di-abort; yang belum
 * diproses tidak punya entri di hasil.
 */
export async function sinkronDaftar(
  broadcasts,
  { ambilRingkasan, simpan, signal, konkurensi = 3, onProgres } = {},
) {
  const target = (broadcasts || []).filter(perluSinkron);
  const hasil = {};
  let berikut = 0;
  let selesai = 0;

  const pekerja = async () => {
    while (berikut < target.length) {
      if (signal?.aborted) return;
      const b = target[berikut++];
      try {
        const summary = await ambilRingkasan(b.batchId, { signal });
        if (signal?.aborted) return;
        const { patch, adaDraft, batchHilang } = hitungSinkron(b, summary);
        if (batchHilang) {
          hasil[b.id] = { status: 'perlu_dicek', alasan: 'Batch tidak ditemukan di wa-api', adaDraft, kode: 404 };
        } else {
          if (patch && simpan) await simpan(b.id, patch);
          hasil[b.id] = { status: 'ok', adaDraft, patch };
        }
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) return;
        const kode = Number(err?.status) || 0;
        hasil[b.id] =
          kode === 403 || kode === 404
            ? { status: 'perlu_dicek', alasan: err?.message || 'Batch tidak bisa diakses', adaDraft: false, kode }
            : { status: 'gagal', alasan: err?.message || 'Gagal menghubungi wa-api', adaDraft: false, kode };
      }
      selesai += 1;
      onProgres?.(selesai, target.length);
    }
  };

  await Promise.all(Array.from({ length: Math.min(konkurensi, target.length) }, pekerja));
  return hasil;
}

/**
 * Broadcast yang penyerahannya terhenti sebelum tuntas (mis. tab tertutup)
 * dan boleh ditawarkan untuk dilanjutkan.
 *
 * Anti kirim ganda: broadcast ber-batch yang belum tersinkron, gagal sinkron,
 * atau batch-nya milik akun lain TIDAK ditawarkan. Untuk yang tersinkron,
 * penentunya `adaDraft` hasil sinkron (item yang sudah ada di wa-api tidak
 * dihitung draft walau `messageId`-nya belum tersimpan di DB lokal).
 */
export function broadcastTerhenti(broadcasts, hasilSinkron = {}) {
  return (broadcasts || []).filter((b) => {
    if (b.status !== 'in_progress' && b.status !== 'paused') return false;
    if (!perluSinkron(b)) return parseQueue(b).some(itemDraft);
    const h = hasilSinkron[b.id];
    if (!h) return false;
    if (h.status === 'ok') return h.adaDraft;
    if (h.status === 'perlu_dicek' && h.kode === 404) return parseQueue(b).some(itemDraft);
    return false;
  });
}
