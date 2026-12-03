import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hitungSinkron,
  sinkronDaftar,
  broadcastTerhenti,
  parseQueue,
} from '../../resources/js/lib/sinkronBroadcast.js';

const broadcast = (over = {}) => ({
  id: 1,
  name: 'Uji',
  batchId: 'b-1',
  status: 'in_progress',
  sentCount: 0,
  failedCount: 0,
  queue: [
    { phone: '081111', status: 'queued', messageId: 'm1' },
    { phone: '082222', status: 'queued', messageId: 'm2' },
    { phone: '083333', status: 'queued', messageId: 'm3' },
  ],
  ...over,
});

const summary = (over = {}) => ({
  total: 3,
  byStatus: { delivered: 2, read: 0, sent: 0, failed: 1 },
  done: true,
  isPaused: false,
  truncated: false,
  recipients: [
    { id: 'm1', to: '6281111', status: 'delivered' },
    { id: 'm2', to: '6282222', status: 'delivered' },
    { id: 'm3', to: '6283333', status: 'failed' },
  ],
  ...over,
});

test('in_progress + summary done → completed dengan angka dari wa-api', () => {
  const { patch } = hitungSinkron(broadcast(), summary());
  assert.equal(patch.status, 'completed');
  assert.equal(patch.sentCount, 2);
  assert.equal(patch.failedCount, 1);
  assert.equal(patch.deliveredCount, 2);
  assert.equal(patch.readCount, 0);
  assert.deepEqual(patch.queue.map((i) => i.status), ['delivered', 'delivered', 'failed']);
});

test('tanpa perubahan → patch null', () => {
  const b = broadcast({
    status: 'completed',
    sentCount: 2,
    failedCount: 1,
    deliveredCount: 2,
    readCount: 0,
    queue: summary().recipients.map((r) => ({ phone: r.to, status: r.status, messageId: r.id })),
  });
  assert.equal(hitungSinkron(b, summary()).patch, null);
});

test('batch dijeda → paused, tidak completed', () => {
  const { patch } = hitungSinkron(broadcast(), summary({ isPaused: true }));
  assert.equal(patch.status, 'paused');
  const tetap = hitungSinkron(broadcast({ status: 'paused' }), summary({ isPaused: true }));
  assert.notEqual(tetap.patch?.status, 'completed');
});

test('belum done → status tetap in_progress', () => {
  const { patch } = hitungSinkron(broadcast(), summary({ done: false, byStatus: { queued: 3 } }));
  assert.equal(patch?.status ?? 'in_progress', 'in_progress');
});

test('sedang mengirim → tidak completed', () => {
  const { patch } = hitungSinkron(broadcast(), summary(), { sending: true });
  assert.equal(patch.status, 'in_progress');
});

test('draft lokal belum diserahkan → tidak completed dan tetap bisa di-resume', async () => {
  const b = broadcast({
    queue: [
      { phone: '081111', status: 'queued', messageId: 'm1' },
      { phone: '084444', status: 'draft' },
    ],
  });
  const s = summary({ total: 1, byStatus: { delivered: 1 }, recipients: [{ id: 'm1', to: '6281111', status: 'delivered' }] });
  const { patch, adaDraft } = hitungSinkron(b, s);
  assert.equal(adaDraft, true);
  assert.equal(patch.status, 'in_progress');

  const hasil = await sinkronDaftar([b], { ambilRingkasan: async () => s, simpan: async () => {} });
  assert.deepEqual(broadcastTerhenti([b], hasil).map((x) => x.id), [1]);
});

test('anti kirim ganda: item sudah ada di wa-api tanpa messageId lokal → tidak memicu resume', async () => {
  // Tab tertutup setelah send-bulk sukses tapi sebelum PATCH messageId tersimpan.
  const b = broadcast({
    queue: [
      { phone: '081111', status: 'draft' },
      { phone: '082222' },
    ],
  });
  const s = summary({
    total: 2,
    done: false,
    byStatus: { queued: 2 },
    recipients: [
      { id: 'm1', to: '6281111', status: 'queued' },
      { id: 'm2', to: '6282222', status: 'queued' },
    ],
  });

  // Sebelum sinkron selesai: tidak ditawarkan sama sekali.
  assert.equal(broadcastTerhenti([b], {}).length, 0);

  const disimpan = [];
  const hasil = await sinkronDaftar([b], {
    ambilRingkasan: async () => s,
    simpan: async (id, patch) => disimpan.push({ id, patch }),
  });
  assert.equal(hasil[1].status, 'ok');
  assert.equal(hasil[1].adaDraft, false);
  assert.equal(broadcastTerhenti([b], hasil).length, 0);
  assert.deepEqual(disimpan[0].patch.queue.map((i) => i.messageId), ['m1', 'm2']);
});

test('gagal sinkron (jaringan) atau batch milik akun lain (403) → tidak ditawarkan resume', async () => {
  const a = broadcast({ id: 1, queue: [{ phone: '081', status: 'draft' }] });
  const c = broadcast({ id: 2, batchId: 'b-2', queue: [{ phone: '082', status: 'draft' }] });
  const hasil = await sinkronDaftar([a, c], {
    ambilRingkasan: async (batchId) => {
      const e = new Error(batchId === 'b-1' ? 'Tidak bisa menghubungi' : 'bukan milik Anda');
      e.status = batchId === 'b-1' ? 0 : 403;
      throw e;
    },
  });
  assert.equal(hasil[1].status, 'gagal');
  assert.equal(hasil[2].status, 'perlu_dicek');
  assert.equal(broadcastTerhenti([a, c], hasil).length, 0);
});

test('batch tidak ditemukan di wa-api → perlu dicek, status tidak diubah', async () => {
  let dipanggil = false;
  const b = broadcast({ sentCount: 3 });
  const hasil = await sinkronDaftar([b], {
    ambilRingkasan: async () => ({ total: 0, byStatus: {}, done: true, recipients: [] }),
    simpan: async () => { dipanggil = true; },
  });
  assert.equal(hasil[1].status, 'perlu_dicek');
  assert.equal(dipanggil, false);
});

test('batch belum punya pesan sama sekali → tidak completed, draft tetap bisa di-resume', async () => {
  const b = broadcast({ queue: [{ phone: '081', status: 'draft' }] });
  const s = { total: 0, byStatus: {}, done: true, recipients: [] };
  assert.notEqual(hitungSinkron(b, s).patch?.status, 'completed');
  const hasil = await sinkronDaftar([b], { ambilRingkasan: async () => s, simpan: async () => {} });
  assert.equal(broadcastTerhenti([b], hasil).length, 1);
});

test('summary terpotong: penerima di luar 5.000 pertama tidak dianggap draft', () => {
  const b = broadcast({ queue: [{ phone: '081111', status: 'queued', messageId: 'm1' }, { phone: '089999' }] });
  const s = summary({ total: 6000, truncated: true, byStatus: { delivered: 6000 }, recipients: [{ id: 'm1', to: '6281111', status: 'delivered' }] });
  const { patch, adaDraft } = hitungSinkron(b, s);
  assert.equal(adaDraft, false);
  assert.equal(patch.status, 'completed');
});

test('konkurensi maks. 3 dan hanya in_progress/paused ber-batch yang diproses', async () => {
  const daftar = Array.from({ length: 8 }, (_, i) => broadcast({ id: i + 1, batchId: `b-${i}` }));
  daftar.push(broadcast({ id: 99, status: 'completed' }), broadcast({ id: 100, batchId: null }));
  let aktif = 0;
  let puncak = 0;
  const hasil = await sinkronDaftar(daftar, {
    ambilRingkasan: async () => {
      aktif += 1;
      puncak = Math.max(puncak, aktif);
      await new Promise((r) => setTimeout(r, 5));
      aktif -= 1;
      return summary();
    },
    simpan: async () => {},
  });
  assert.ok(puncak <= 3, `puncak ${puncak}`);
  assert.equal(Object.keys(hasil).length, 8);
  assert.equal(hasil[99], undefined);
});

test('abort menghentikan sisa antrean', async () => {
  const ctrl = new AbortController();
  const daftar = Array.from({ length: 6 }, (_, i) => broadcast({ id: i + 1, batchId: `b-${i}` }));
  let panggilan = 0;
  const hasil = await sinkronDaftar(daftar, {
    signal: ctrl.signal,
    konkurensi: 1,
    ambilRingkasan: async () => {
      panggilan += 1;
      if (panggilan === 2) ctrl.abort();
      return summary();
    },
    simpan: async () => {},
  });
  assert.equal(panggilan, 2);
  assert.equal(Object.keys(hasil).length, 1);
});

test('parseQueue menerima string JSON lama', () => {
  assert.equal(parseQueue({ queue: '[{"phone":"1"}]' }).length, 1);
  assert.deepEqual(parseQueue({ queue: 'rusak' }), []);
});
