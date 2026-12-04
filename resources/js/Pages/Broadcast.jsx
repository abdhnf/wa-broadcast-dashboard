import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Send,
  Users,
  FileText,
  Shield,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  Clock,
  Play,
  Pause,
  RotateCcw,
  Zap,
  ArrowRight,
  Eye,
  Plus,
  Trash2,
  ListOrdered,
  Filter,
  Search,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Loader2,
  Smartphone,
  Square,
  CheckSquare,
  MinusSquare,
  Info,
  AlertCircle,
  AlertTriangle,
  Check,
  Radio,
  X,
  XCircle,
  Edit2,
  Type,
  FileEdit,
  FileSpreadsheet,
  QrCode,
  ArrowRightLeft,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Progress } from '../components/ui/Progress';
import { Switch } from '../components/ui/Switch';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter
} from '../components/ui/Dialog';
import { WhatsAppBubblePreview } from '../components/WhatsAppBubblePreview';
import { WhatsAppFormattingToolbar } from '../components/WhatsAppFormattingToolbar';
import {
  clearQueue,
  clearBatch,
  pauseBatch,
  resumeBatch,
  fetchBatchStatus,
  fetchBatchSummary,
  fetchAntiBanSettings,
  updateAntiBanPreset,
  updateAntiBanSettings,
  setKontakBaruBypass,
  fetchMessages,
  fetchQueueStatus,
  reconnectSession,
  moveQueue,
  pauseQueue,
  resumeQueue,
  retryMessage,
  startMessage,
  cancelMessage,
  sendLocation,
  sendMedia,
  sendText,
  sendBulkMessages,
  checkKnownContacts,
} from '../lib/api';
import { renderMessage } from '../lib/utils';
import { resolveWaPanelUrl } from '../lib/endpoints';
import { PHONE_ERROR_MESSAGE, isValidPhone, normalizePhone, toPhoneInput } from '../lib/phone';
import { broadcastTerhenti, hitungSinkron, perluSinkron, sinkronDaftar } from '../lib/sinkronBroadcast';
import { exportBroadcastXlsx } from '../lib/exportBroadcast';
import { ContactSearchInput } from '../components/ContactSearchInput';
import {
  QUEUE_STATUS_OPTIONS,
  statusLabel,
} from '../lib/messageStatus';

// Status antrean disamakan dengan `MessageStatus` wa-api (types.ts).
// Status yang sah dari wa-api gateway dan status draft lokal
const QUEUE_RUNNING_STATUSES = ['queued', 'pending', 'pacing', 'sending'];
const QUEUE_SUCCESS_STATUSES = ['sent', 'delivered', 'read'];
const QUEUE_FAILURE_STATUSES = ['failed', 'invalid_number', 'not_registered'];
const QUEUE_CANCELLED_STATUSES = ['cancelled'];
// Aksi per pesan mengikuti aturan wa-api (`session-manager.ts`):
// - Start satuan hanya untuk pesan yang masih menunggu giliran. `pacing` sudah
//   dikerjakan loop pengiriman, jadi menyalinnya lagi akan mengirim dua kali.
// - Stop satuan berlaku sampai `pacing`; `sending` sudah di tangan socket.
const QUEUE_STARTABLE_STATUSES = ['queued', 'pending'];
const QUEUE_CANCELLABLE_STATUSES = ['queued', 'pending', 'pacing'];
const QUEUE_PAGE_SIZE = 50;

/** 7 -> "07.00" (jam kirim wa-api berupa jam bulat, zona WIB). */
const jamLabel = (h) => `${String(h).padStart(2, '0')}.00`;

/** Jam status untuk sel tabel antrean: waktu status ini dicatat, atau update terakhir. */
function waktuStatus(item) {
  const live = item.liveData;
  const t = live?.statusTimes?.[item.status] || live?.updatedAt || live?.timestamp;
  if (!t) return null;
  const d = new Date(typeof t === 'number' ? t : String(t));
  if (Number.isNaN(d.getTime())) return null;
  const hariIni = d.toDateString() === new Date().toDateString();
  return {
    singkat: hariIni
      ? d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
    lengkap: d.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'medium' }),
  };
}

const GAYA_STATUS = {
  draft: { ikon: Clock, warna: 'text-ink-muted' },
  queued: { ikon: Clock, warna: 'text-ink-muted' },
  pending: { ikon: Clock, warna: 'text-honey' },
  pacing: { ikon: Clock, warna: 'text-indigo-600 dark:text-indigo-400' },
  sending: { ikon: Send, warna: 'text-cyan-600 dark:text-cyan-400' },
  sent: { ikon: CheckCircle2, warna: 'text-brand-deep' },
  delivered: { ikon: CheckCircle2, warna: 'text-brand-deep' },
  read: { ikon: CheckCircle2, warna: 'text-brand-deep' },
  cancelled: { ikon: XCircle, warna: 'text-ink-muted' },
  failed: { ikon: AlertCircle, warna: 'text-clay' },
  invalid_number: { ikon: AlertCircle, warna: 'text-clay' },
  not_registered: { ikon: AlertCircle, warna: 'text-clay' },
};

/**
 * Sel "Status" tabel antrean: satu baris (ikon, label, jam), ditambah alasan
 * gagal/batal atau hitung mundur jeda pacing di baris kedua bila ada.
 */
function SelStatus({ item, sekarangServer }) {
  const gaya = GAYA_STATUS[item.status] || GAYA_STATUS.queued;
  const Ikon = gaya.ikon;
  const live = item.liveData;
  const waktu = item.status === 'draft' || item.status === 'pacing' ? null : waktuStatus(item);
  const alasan = live?.errorDetail || item.error;
  const bermasalah = QUEUE_FAILURE_STATUSES.includes(item.status) || item.status === 'cancelled';

  let jeda = null;
  if (item.status === 'pacing') {
    const sisa = sisaJedaDetik(live, sekarangServer);
    const total = Number(live?.jitterDelayMs) / 1000;
    if (sisa !== null && total > 0) {
      jeda = { sisa, persen: Math.min(100, Math.max(0, ((total - sisa) / total) * 100)), total };
    } else if (total > 0) {
      jeda = { sisa: null, persen: null, total };
    }
  }

  return (
    <div className="min-w-0">
      <div className={`flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap ${gaya.warna}`}>
        <Ikon
          className={`w-3.5 h-3.5 shrink-0 ${item.status === 'pacing' ? 'animate-spin [animation-duration:3s]' : ''} ${
            item.status === 'sending' ? 'animate-pulse' : ''
          }`}
          aria-hidden="true"
        />
        <span>
          {item.status === 'pacing' && jeda?.sisa === 0 ? 'Mengirim…' : statusLabel(item.status)}
        </span>
        {jeda && jeda.sisa > 0 && <span className="font-mono">{jeda.sisa} dtk</span>}
        {jeda && jeda.sisa === null && <span className="font-mono">{jeda.total.toFixed(0)} dtk</span>}
        {waktu && (
          <span className="font-normal text-[10px] text-ink-faint" title={waktu.lengkap}>
            {waktu.singkat}
          </span>
        )}
      </div>
      {jeda && jeda.persen !== null && (
        <div
          className="mt-1 h-1 w-24 rounded-full bg-line overflow-hidden"
          role="progressbar"
          aria-label="Sisa jeda sebelum dikirim"
          aria-valuenow={Math.round(jeda.persen)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="h-full bg-indigo-500 transition-[width] duration-1000 ease-linear" style={{ width: `${jeda.persen}%` }} />
        </div>
      )}
      {bermasalah && alasan && (
        <div className="text-[10px] text-ink-faint truncate max-w-[220px]" title={alasan}>
          {alasan}
        </div>
      )}
    </div>
  );
}

/** Tombol ikon aksi baris antrean. */
function TombolAksi({ label, onClick, disabled, sibuk, ikon: Ikon, nada, putar }) {
  const NADA = {
    brand: 'text-brand-deep hover:bg-brand-wash border-brand-line',
    clay: 'text-clay-deep hover:bg-clay-wash border-clay-line',
    honey: 'text-honey hover:bg-honey-wash border-honey-line',
    netral: 'text-ink-faint hover:text-clay hover:bg-clay-wash border-transparent',
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`h-7 w-7 inline-flex items-center justify-center rounded-md border transition cursor-pointer disabled:opacity-50 ${NADA[nada]}`}
    >
      <Ikon className={`w-3.5 h-3.5 ${sibuk ? (putar ? 'animate-spin' : 'animate-pulse') : ''}`} aria-hidden="true" />
    </button>
  );
}

/** Satu kartu di panel "Aturan anti-ban" tampilan antrean. */
/**
 * Ringkasan penerima dikenal vs baru di pratinjau wizard, plus kuota penerima
 * baru yang berlaku untuk broadcast ini dan perkiraan berapa hari habis.
 *
 * Kuota yang berlaku:
 * - tidak dicentang: kuota penerima baru sesi;
 * - dicentang & kelonggaran aktif: ×kali (`longgar`) atau tanpa kuota (`batasUmum`);
 * - dicentang tetapi kelonggaran dicabut (463/475, rasio balasan rendah): kuota biasa.
 * Pemakaian hari ini (semua broadcast sesi itu) mengurangi sisa kuota.
 */
function RingkasanPenerimaDikenal({ pratinjau, autoRotate, optIn, targetCount, batchId = null, rencanaBypass = null }) {
  if (targetCount === 0) return null;
  const bungkus = (isi) => (
    <div className="p-2 rounded-lg bg-surface border border-line text-[11px]">
      <span className="text-ink-muted block text-[10px]">Status penerima</span>
      {isi}
    </div>
  );
  if (autoRotate) {
    return bungkus(
      <span className="text-ink-faint text-[10px] block">
        Auto-Rotate: status dikenal milik tiap nomor pengirim, jadi dicek per sesi saat dikirim. Pilih satu sesi untuk melihat
        perkiraan penerima baru.
      </span>
    );
  }
  if (pratinjau.status === 'memuat' || pratinjau.status === 'idle') {
    return bungkus(<span className="text-ink-faint text-[10px] block">Memeriksa penerima…</span>);
  }
  if (pratinjau.status === 'gagal') {
    return bungkus(<span className="text-honey text-[10px] block">Tidak bisa memeriksa penerima: {pratinjau.pesan}</span>);
  }
  const r = pratinjau.ringkasan || { dikenal: 0, inbox: 0, tctoken: 0, baru: 0 };
  const kb = pratinjau.antiban?.kontakBaru || {};
  const kd = pratinjau.antiban?.kontakDitandai || null;

  let kuota = null; // { hari, jam } | null = tanpa kuota penerima baru
  let sumberKuota = '';
  if (kb.enabled === false) {
    sumberKuota = 'kuota penerima baru tidak aktif';
  } else if (optIn && kd?.kelonggaranAktif && kd.mode === 'batasUmum') {
    sumberKuota = 'ditandai, ikut batas umum sesi';
  } else if (optIn && kd?.kelonggaranAktif) {
    kuota = { hari: kd.kuotaHari ?? 0, jam: kd.kuotaJam ?? 0 };
    sumberKuota = `ditandai, kuota ${kd.kali}×`;
  } else {
    kuota = { hari: kb.kuotaHari ?? 0, jam: kb.kuotaJam ?? 0 };
    sumberKuota = optIn && kd && !kd.kelonggaranAktif ? `kelonggaran dicabut: ${kd.alasanDicabut}` : 'kuota penerima baru biasa';
  }

  // Bypass yang sedang aktif di wa-api dan berlaku untuk broadcast ini.
  const bypassAktif = kb.bypass?.aktif && (!kb.bypass.batchId || kb.bypass.batchId === batchId) ? kb.bypass : null;
  let perkiraan = null;
  if (r.baru > 0 && kuota && (bypassAktif || rencanaBypass)) {
    perkiraan = bypassAktif
      ? 'Kuota penerima baru dilewati selama bypass darurat aktif.'
      : `Bypass darurat ${rencanaBypass.jam} jam akan dinyalakan saat broadcast mulai dikirim; kuota penerima baru dilewati selama itu.`;
  } else if (r.baru > 0 && kuota) {
    const sisa = Math.max(0, kuota.hari - (kb.terpakaiHari ?? 0));
    if (kuota.hari <= 0) perkiraan = 'Penerima baru sedang tidak diizinkan; pesan ke mereka tertahan.';
    else if (r.baru <= sisa) perkiraan = `Semua penerima baru muat di sisa kuota hari ini (${sisa}).`;
    else perkiraan = `Sisa kuota hari ini ${sisa}; penerima baru habis ±${1 + Math.ceil((r.baru - sisa) / kuota.hari)} hari.`;
  }

  return bungkus(
    <>
      <span className="font-semibold text-ink block">
        {r.dikenal} dikenal · <span className={r.baru > 0 ? 'text-honey' : ''}>{r.baru} baru</span>
      </span>
      <span className="text-ink-faint text-[10px] block mt-0.5">
        Dikenal: {r.inbox} pernah chat, {r.tctoken} dikenal WhatsApp (token). Penerima baru: {sumberKuota}
        {kuota ? ` (${kuota.hari}/hari, ${kuota.jam}/jam)` : ''}.
        {perkiraan ? ` ${perkiraan}` : ''}
        {pratinjau.tokenDiperiksa === false ? ' Sesi tidak aktif, jadi token belum bisa dicek; penerima dikenal mungkin lebih banyak.' : ''}
      </span>
      {kb.bypass?.aktif && (
        <span className="text-honey text-[10px] block mt-0.5">{teksBypassAktif(kb.bypass, batchId)}</span>
      )}
    </>
  );
}

function KartuAturan({ judul, nilai, catatan, peringatan, children }) {
  return (
    <div className={`rounded-lg border p-2.5 min-w-0 ${peringatan ? 'border-honey-line bg-honey-wash' : 'border-line bg-surface'}`}>
      <div className="text-[10px] font-medium text-ink-muted">{judul}</div>
      <div className={`text-sm font-semibold font-mono ${peringatan ? 'text-honey' : 'text-ink'}`}>{nilai}</div>
      {catatan && <div className={`text-[10px] mt-0.5 ${peringatan ? 'text-honey' : 'text-ink-faint'}`}>{catatan}</div>}
      {children}
    </div>
  );
}

/** Sisa detik jeda pacing; null bila data tidak cukup. */
function sisaJedaDetik(live, sekarangServer) {
  const mulai = Number(live?.pacingSince);
  const jeda = Number(live?.jitterDelayMs);
  if (!mulai || !jeda || !sekarangServer) return null;
  return Math.max(0, Math.ceil((mulai + jeda - sekarangServer) / 1000));
}

/**
 * batchId kanonik untuk sebuah broadcast.
 *
 * Broadcast lama (dibuat sebelum kolom batch_id terisi) tidak punya batchId,
 * sehingga penyerahan memakai `camp_<id>` sementara kontrol broadcast memakai
 * null — tombol Jeda/Stop jadi tidak mengenai broadcast yang
 * sedang berjalan. Semua jalur wajib memakai helper ini.
 *
 * Fallback `camp_<id>` dipilih karena itu nilai yang SUDAH tersimpan di gateway
 * untuk broadcast lama (mis. `camp_7`), jadi riwayat pengiriman tidak terputus.
 */
/**
 * Rencana bypass darurat kuota penerima baru per broadcast (batchId → { jam, alasan }).
 *
 * Disimpan di browser, bukan langsung dinyalakan di wa-api: bypass berbatas
 * waktu, jadi hitungannya harus mulai saat broadcast benar-benar dikirim
 * (Mulai Blast), bukan saat wizard disimpan.
 */
const KUNCI_RENCANA_BYPASS = 'blast_rencana_bypass_kb';
function bacaRencanaBypass(batchId) {
  if (!batchId) return null;
  try {
    const semua = JSON.parse(localStorage.getItem(KUNCI_RENCANA_BYPASS) || '{}');
    const r = semua?.[batchId];
    return r && [1, 4, 24].includes(r.jam) ? { jam: r.jam, alasan: String(r.alasan || '') } : null;
  } catch {
    return null;
  }
}
function simpanRencanaBypass(batchId, rencana) {
  if (!batchId) return;
  try {
    const semua = JSON.parse(localStorage.getItem(KUNCI_RENCANA_BYPASS) || '{}') || {};
    if (rencana) semua[batchId] = { jam: rencana.jam, alasan: rencana.alasan || '' };
    else delete semua[batchId];
    localStorage.setItem(KUNCI_RENCANA_BYPASS, JSON.stringify(semua));
  } catch {
    // penyimpanan browser penuh/diblokir: rencana tidak tersimpan, bukan galat fatal
  }
}

/** Teks status bypass yang sedang aktif di wa-api, relatif terhadap broadcast `batchId`. */
function teksBypassAktif(bypass, batchId) {
  if (!bypass?.aktif) return '';
  const jam = new Date(bypass.sampai).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const untuk = !bypass.batchId ? 'semua broadcast' : bypass.batchId === batchId ? 'broadcast ini' : `broadcast lain (${bypass.batchId})`;
  return `Bypass darurat aktif sampai ${jam} untuk ${untuk}.`;
}

const resolveBatchId = (campaign) =>
  campaign?.batchId || (campaign?.id != null ? `camp_${campaign.id}` : null);

/**
 * Batalkan satu per satu pesan batch yang masih lolos setelah `clearBatch`.
 *
 * `POST /batches/:id/clear` di wa-api hanya mengosongkan antrean blast di
 * memori. Dua jenis pesan lolos darinya:
 *   - pesan yang sedang `pacing` (jeda aman sampai 60 detik) — tetap terkirim;
 *   - pesan broadcast berprioritas tinggi, yang berada di antrean prioritas.
 * Stop satuan (`POST /messages/:id/cancel`) menangani keduanya, termasuk
 * penandaan pesan pacing supaya dibuang tepat sebelum dikirim.
 *
 * Selalu membaca halaman pertama: pesan yang berhasil dibatalkan keluar dari
 * filter, jadi offset tidak perlu digeser. Berhenti bila satu putaran tidak
 * membatalkan apa pun, supaya pesan yang menolak dibatalkan tidak membuat loop.
 */
async function cancelBatchLeftovers(batchId, reason) {
  const MAX_ROUNDS = 25; // 25 x 200 = 5000, batas antrean broadcast
  const result = { cancelled: 0, failed: 0 };
  const rejected = new Set();
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    let rows;
    try {
      rows = await fetchMessages('all', {
        batchId,
        status: QUEUE_CANCELLABLE_STATUSES,
        limit: 200,
      });
    } catch {
      break;
    }
    const pending = rows.filter((m) => m?.id && !rejected.has(m.id));
    if (pending.length === 0) break;
    for (const m of pending) {
      try {
        await cancelMessage(m.id, reason);
        result.cancelled += 1;
      } catch {
        rejected.add(m.id);
      }
    }
    if (pending.every((m) => rejected.has(m.id))) break;
  }
  result.failed = rejected.size;
  return result;
}

// Penyerahan antrean broadcast ke gateway.
//   true  -> satu request per 500 penerima lewat POST /messages/send-bulk (payload
//            per penerima), sehingga tab boleh ditutup begitu request selesai.
//   false -> jalur lama: satu request per penerima dengan worker pool paralel.
//            Berguna sebagai fallback bila kontrak bulk di gateway berubah.
const USE_BULK_ENQUEUE = true;
const BULK_CHUNK_SIZE = 500;

/**
 * Jalankan penyerahan antrean secara paralel dengan batas concurrency terkontrol (worker pool)
 * dan dukungan jeda/batal instan via shouldStop().
 */
async function runConcurrentPool(items, limit, workerFn, shouldStop) {
  let index = 0;
  async function worker() {
    while (index < items.length) {
      if (shouldStop && shouldStop()) break;
      const i = index++;
      await workerFn(items[i], i);
    }
  }
  const workers = [];
  const count = Math.min(limit, items.length);
  for (let w = 0; w < count; w++) {
    workers.push(worker());
  }
  await Promise.all(workers);
}

/**
 * Hitung metrik dan status turunan broadcast secara reaktif mengikuti isi antreannya.
 */
function getCampaignStats(camp) {
  const queue = Array.isArray(camp?.queue)
    ? camp.queue
    : (typeof camp?.queue === 'string'
        ? (() => { try { return JSON.parse(camp.queue) || []; } catch { return []; } })()
        : []);

  let total = Number(camp?.totalRecipients) || queue.length;
  if (total === 0 && queue.length > 0) total = queue.length;

  let successCount = Number(camp?.sentCount) || 0;
  let failedCount = Number(camp?.failedCount) || 0;
  let inFlightCount = 0;
  let draftCount = 0;

  const isCampActive = camp?.status === 'in_progress' || camp?.status === 'paused';

  if (queue.length > 0) {
    let qSuccess = 0;
    let qFailed = 0;
    let qCancelled = 0;
    let qInFlight = 0;
    let qDraft = 0;

    queue.forEach((item) => {
      const st = item?.status;
      if (['sent', 'delivered', 'read'].includes(st)) {
        qSuccess += 1;
      } else if (['failed', 'invalid_number', 'not_registered'].includes(st)) {
        qFailed += 1;
      } else if (st === 'cancelled') {
        qCancelled += 1;
      } else if (['pacing', 'sending'].includes(st) || (['pending', 'queued'].includes(st) && isCampActive)) {
        qInFlight += 1;
      } else {
        qDraft += 1;
      }
    });

    if (qSuccess > 0 || qFailed > 0 || qInFlight > 0 || qCancelled > 0) {
      successCount = qSuccess;
      failedCount = qFailed;
      inFlightCount = qInFlight;
      draftCount = qDraft;
      total = queue.length;
    } else {
      draftCount = Math.max(0, total - (successCount + failedCount + qCancelled));
    }
  }

  // Tentukan status turunan yang sinkron dengan antrean
  let derivedStatus = camp?.status || 'idle';

  if (derivedStatus === 'in_progress') {
    if (inFlightCount === 0 && draftCount === 0 && total > 0) {
      derivedStatus = 'completed';
    }
  } else if (derivedStatus === 'idle') {
    if (total > 0 && draftCount === 0 && inFlightCount === 0) {
      derivedStatus = 'completed';
    }
  }

  const successPct = total > 0 ? (successCount / total) * 100 : 0;
  const failedPct = total > 0 ? (failedCount / total) * 100 : 0;
  const inFlightPct = total > 0 ? (inFlightCount / total) * 100 : 0;
  const draftPct = total > 0 ? (draftCount / total) * 100 : 0;

  return {
    total,
    successCount,
    failedCount,
    inFlightCount,
    draftCount,
    successPct,
    failedPct,
    inFlightPct,
    draftPct,
    derivedStatus,
  };
}

/** Batas kolom `group_name` (150) untuk label segmen gabungan. */
function labelSegmen(names) {
  const teks = (names || []).join(', ');
  return teks.length > 150 ? `${teks.slice(0, 147)}...` : teks;
}

/** Daftar segmen target broadcast; broadcast lama hanya punya `groupName`. */
function segmenBroadcast(camp) {
  if (Array.isArray(camp?.targetGroups) && camp.targetGroups.length > 0) return camp.targetGroups;
  return camp?.groupName && !camp.groupName.startsWith('Tag: ') ? [camp.groupName] : [];
}

export function BroadcastPage({ groups, templates, sessions, contacts = [], launchGroup, onLaunchConsumed, onSessionsRefresh, campaigns: initialCampaigns, onCampaignsRefresh, onCampaignCreate, onCampaignUpdate, onCampaignDelete }) {
  // Daftar broadcast berasal dari tabel `wa_campaigns` (MySQL, lewat app.jsx),
  // bukan lagi array di dalam memori komponen. Jadi broadcast yang dibuat di sini
  // tetap ada setelah halaman di-refresh atau dibuka dari perangkat lain.
  const campaigns = initialCampaigns || [];
  const [subView, setSubView] = useState('campaigns'); // 'campaigns' | 'queue'
  const [selectedCampaign, setSelectedCampaign] = useState(null);

  // Broadcast di wa-api hanya terlihat sebagai kumpulan pesan ber-batch_id.
  // User harus memilih batch (mis. dari Dashboard) untuk dipantau di sini.
  const [batchId, setBatchId] = useState('');
  const [queueStatusFilter, setQueueStatusFilter] = useState('all');
  const [queueSearch, setQueueSearch] = useState('');
  const [queuePage, setQueuePage] = useState(1);
  // Pagination daftar broadcast (tampilan 'campaigns').
  const [campaignPage, setCampaignPage] = useState(1);
  const [campaignPerPage, setCampaignPerPage] = useState(10);

  const [queueMessages, setQueueMessages] = useState([]);
  /**
   * Ringkasan broadcast dari `GET /batches/:id/summary`: hitungan per status
   * atas SELURUH pesan batch dan daftar penerima tanpa payload. Dipakai untuk
   * statistik dan status selesai; `queueMessages` hanya halaman tabel.
   */
  const [batchSummary, setBatchSummary] = useState(null);
  const [queueTotal, setQueueTotal] = useState(0);
  const [queuePaused, setQueuePaused] = useState(false);
  /**
   * Detail jeda level sesi dari wa-api: alasan, jumlah tertahan, dan agregasi
   * per status. `byStatus`/`totalMessages` dihitung backend atas SELURUH
   * riwayat sesi, bukan halaman tabel — dipakai untuk ringkasan yang tidak
   * ikut berubah saat tabel difilter.
   */
  const [sessionPauseInfo, setSessionPauseInfo] = useState(null);
  // Antrean tertahan karena sesi pengirim terputus (bukan jeda): { sessionId, koneksi, menunggu } | null.
  const [koneksiTertahan, setKoneksiTertahan] = useState(null);
  /** id sesi yang sedang disambung ulang dari banner (null = tidak ada). */
  const [menyambungUlang, setMenyambungUlang] = useState(null);
  /** Dialog "Pindahkan sekarang": { sessionId, menunggu, batchId, tujuan } atau null. */
  const [pindahForm, setPindahForm] = useState(null);
  const [memindah, setMemindah] = useState(false);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [queueError, setQueueError] = useState('');
  const [sending, setSending] = useState(false);
  const [blastProgress, setBlastProgress] = useState({ total: 0, current: 0, ok: 0, fail: 0 });
  const [pendingResumeCampaign, setPendingResumeCampaign] = useState(null);
  const [hasCheckedResumePrompt, setHasCheckedResumePrompt] = useState(false);
  const isPausedRef = useRef(false);
  const isStoppedRef = useRef(false);

  // Form State Setup Campaign
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState(1); // Step 1: Audiens | Step 2: Pesan & Template | Step 3: Pengirim & Pacing
  const [editingCampaign, setEditingCampaign] = useState(null); // Broadcast yang sedang diedit
  const [campaignName, setCampaignName] = useState('');
  const [targetType, setTargetType] = useState('group'); // 'group' | 'tag'
  const [selectedGroups, setSelectedGroups] = useState([]); // nama segmen terpilih (bisa lebih dari satu)
  const [tagSelectionType, setTagSelectionType] = useState('single'); // 'single' | 'multiple'
  const [selectedTags, setSelectedTags] = useState([]); // array tag terpilih
  const [tagMatchMode, setTagMatchMode] = useState('or'); // 'or' | 'and'
  const [messageSource, setMessageSource] = useState('template'); // 'template' | 'manual'
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [manualMessage, setManualMessage] = useState('');
  const manualTextareaRef = useRef(null);
  const [selectedSessionId, setSelectedSessionId] = useState('auto_rotate'); // Default: Auto Rotate
  // "Penerima sudah mengenal nomor pengirim". Diteruskan ke send-bulk sebagai
  // `optIn`; penerima yang belum dikenal wa-api lalu diperlakukan sesuai setelan
  // sesi `kontakDitandai` (kuota kontak baru ×3, atau ikut batas umum).
  const [campaignOptIn, setCampaignOptIn] = useState(false);
  /**
   * Pratinjau wizard untuk sesi pengirim terpilih: berapa penerima yang sudah
   * dikenal (pernah chat / punya token kontak tepercaya WhatsApp) dan setelan
   * anti-ban sesi itu. Status dikenal milik NOMOR PENGIRIM, jadi tidak dihitung
   * untuk Auto-Rotate.
   */
  const [kenalPreview, setKenalPreview] = useState({ status: 'idle' });
  const [savingKontakDitandai, setSavingKontakDitandai] = useState(false);
  // Dinaikkan untuk memuat ulang pratinjau setelah setelan sesi berubah.
  const [kenalVersi, setKenalVersi] = useState(0);
  const [formError, setFormError] = useState('');
  const [creating, setCreating] = useState(false);

  // Sumber antrean broadcast dibaca dari tabel `wa_campaigns.queue` (kolom JSON)
  // lewat app.jsx. wa-api tidak punya konsep "broadcast", jadi daftar nomor harus
  // disimpan di sisi dashboard -- kalau hanya di memori, nomor hilang begitu
  // halaman di-refresh dan blast berikutnya mengirim ke antrean kosong.
  const [recipientQueue, setRecipientQueue] = useState([]);

  // Antrean Filter & Modal State
  const [isAddRecipientModalOpen, setIsAddRecipientModalOpen] = useState(false);
  const [isCancelConfirmOpen, setIsCancelConfirmOpen] = useState(false);
  const [isCancellingQueue, setIsCancellingQueue] = useState(false);
  const [targetCampaignId, setTargetCampaignId] = useState('');
  const [newRecipientPhone, setNewRecipientPhone] = useState('');
  const [newRecipientName, setNewRecipientName] = useState('');
  const [newRecipientCustom, setNewRecipientCustom] = useState({});
  const [selectedQueueIds, setSelectedQueueIds] = useState([]);
  const [isBulkDeleteQueueOpen, setIsBulkDeleteQueueOpen] = useState(false);

  const activeSessionId = selectedSessionId === 'auto_rotate' ? 'auto' : selectedSessionId;
  const isRunning = Boolean(sending || selectedCampaign?.status === 'in_progress');

  // Anti-Ban Preset State & Controls (Item #4)
  const [activeAntibanPreset, setActiveAntibanPreset] = useState('broadcast');
  const [loadingAntiban, setLoadingAntiban] = useState(false);
  const [updatingAntiban, setUpdatingAntiban] = useState(false);
  const [antibanFeedback, setAntibanFeedback] = useState(null);
  /**
   * Setelan anti-ban sesi pengirim dari `GET /sessions/:id/antiban/settings`:
   * batas kirim + pemakaian, kuota kontak baru, jam kirim (bypass, jendela
   * khusus), warm-up, dan `izin`. Ditampilkan supaya broadcast yang lama di
   * status antre punya penjelasan, dan jam kirim bisa diatur dari sini.
   */
  const [antibanInfo, setAntibanInfo] = useState(null);
  const [antibanSessionId, setAntibanSessionId] = useState(null);
  const [savingJamKirim, setSavingJamKirim] = useState(false);
  const [isBypassConfirmOpen, setIsBypassConfirmOpen] = useState(false);
  // Rencana bypass darurat di wizard: null = tidak direncanakan.
  const [wizBypass, setWizBypass] = useState(null);
  // Bypass darurat kuota kontak baru: null = dialog tertutup.
  const [bypassKbForm, setBypassKbForm] = useState(null);
  const [savingBypassKb, setSavingBypassKb] = useState(false);
  const [jamKirimForm, setJamKirimForm] = useState(null); // { mulai, selesai } saat modal Atur terbuka
  // loadQueueStatus didefinisikan jauh di bawah; ref ini dipakai handler jam kirim.
  const loadQueueStatusRef = useRef(null);

  // Sesi target yang diatur preset anti-ban nya
  const targetAntibanSession = useMemo(() => {
    if (activeSessionId !== 'auto') {
      return sessions?.find((s) => s.id === activeSessionId) || null;
    }
    const used = selectedCampaign?.sessionUsed;
    if (used && used !== 'auto_rotate' && used !== 'all' && used !== 'auto' && used !== 'Auto-Rotate') {
      return sessions?.find((s) => s.id === used || s.name === used) || null;
    }
    return null; // Mode Auto-Rotate
  }, [activeSessionId, selectedCampaign?.sessionUsed, sessions]);

  /** Sesi yang terkena perubahan setelan: sesi target, atau semua sesi terhubung di Auto-Rotate. */
  const sesiSasaranAntiban = useCallback(() => {
    if (targetAntibanSession) return [targetAntibanSession];
    return (sessions || []).filter((s) => s.status === 'connected');
  }, [targetAntibanSession, sessions]);

  const loadAntibanStatus = useCallback(async () => {
    const sessId = targetAntibanSession?.id || sessions?.find((s) => s.status === 'connected')?.id;
    if (!sessId) return;
    try {
      setLoadingAntiban(true);
      const res = await fetchAntiBanSettings(sessId);
      if (res?.preset) {
        setActiveAntibanPreset(res.preset);
      }
      setAntibanInfo(res || null);
      setAntibanSessionId(sessId);
    } catch {
      // abaikan bila sesi belum merespons
    } finally {
      setLoadingAntiban(false);
    }
  }, [targetAntibanSession?.id, sessions]);

  useEffect(() => {
    void loadAntibanStatus();
  }, [loadAntibanStatus]);

  // Pemakaian kuota dan jam kirim berubah seiring pengiriman; cukup disegarkan
  // tiap menit selama tabel antrean terbuka.
  useEffect(() => {
    if (subView !== 'queue') return undefined;
    const timer = setInterval(() => void loadAntibanStatus(), 60000);
    return () => clearInterval(timer);
  }, [subView, loadAntibanStatus]);

  /**
   * Terapkan perubahan jam kirim ke sesi sasaran. wa-api melepas jeda jam
   * kirim yang sedang berjalan supaya setelan baru langsung dinilai ulang.
   */
  const terapkanJamKirim = async (jamKirim, pesanSukses) => {
    const sasaran = sesiSasaranAntiban();
    if (sasaran.length === 0) {
      setAntibanFeedback({ type: 'error', text: 'Tidak ada sesi WhatsApp yang sedang terhubung.' });
      return false;
    }
    setSavingJamKirim(true);
    setAntibanFeedback(null);
    try {
      await Promise.all(sasaran.map((s) => updateAntiBanSettings(s.id, { jamKirim })));
      setAntibanFeedback({
        type: 'success',
        text: sasaran.length > 1 ? `${pesanSukses} (${sasaran.length} sesi Auto-Rotate).` : `${pesanSukses} (${sasaran[0].name}).`,
      });
      setTimeout(() => setAntibanFeedback(null), 5000);
      await loadAntibanStatus();
      void loadQueueStatusRef.current?.();
      return true;
    } catch (err) {
      setAntibanFeedback({ type: 'error', text: `Gagal mengubah jam kirim: ${err?.message || 'Error'}` });
      return false;
    } finally {
      setSavingJamKirim(false);
    }
  };

  const handleToggleJamKirimBypass = async (aktif) => {
    if (aktif) {
      // Menyalakan bypass selalu lewat konfirmasi.
      setIsBypassConfirmOpen(true);
      return;
    }
    await terapkanJamKirim({ bypass: false }, 'Jam kirim kembali berlaku');
  };

  const handleConfirmBypass = async () => {
    const ok = await terapkanJamKirim({ bypass: true }, 'Jam kirim diabaikan untuk broadcast');
    if (ok) setIsBypassConfirmOpen(false);
  };

  /**
   * Bypass darurat kuota kontak baru untuk broadcast yang sedang dibuka saja
   * (batchId-nya), di semua sesi sasaran. Broadcast lain tetap ikut kuota.
   */
  const terapkanBypassKb = async (aktif) => {
    const sasaran = sesiSasaranAntiban();
    if (sasaran.length === 0) {
      setAntibanFeedback({ type: 'error', text: 'Tidak ada sesi WhatsApp yang sedang terhubung.' });
      return;
    }
    const batchId = resolveBatchId(selectedCampaign) || null;
    setSavingBypassKb(true);
    setAntibanFeedback(null);
    try {
      await Promise.all(sasaran.map((s) => setKontakBaruBypass(s.id, aktif
        ? { enabled: true, jam: bypassKbForm?.jam ?? 1, batchId, alasan: bypassKbForm?.alasan?.trim() }
        : { enabled: false })));
      setAntibanFeedback({
        type: 'success',
        text: aktif
          ? `Bypass kuota penerima baru aktif ${bypassKbForm?.jam ?? 1} jam ${batchId ? 'untuk broadcast ini' : 'untuk semua broadcast'}; mati sendiri setelahnya.`
          : 'Bypass kuota penerima baru dimatikan.',
      });
      setTimeout(() => setAntibanFeedback(null), 6000);
      setBypassKbForm(null);
      await loadAntibanStatus();
      void loadQueueStatusRef.current?.();
    } catch (err) {
      setAntibanFeedback({ type: 'error', text: `Gagal mengubah bypass: ${err?.message || 'Error'}` });
    } finally {
      setSavingBypassKb(false);
    }
  };

  const handleOpenJamKirimForm = () => {
    const j = antibanInfo?.jamKirim?.jendela || antibanInfo?.jamKirim?.jendelaPreset || { mulai: 7, selesai: 21 };
    setJamKirimForm({ mulai: j.mulai, selesai: j.selesai });
  };

  const handleSaveJamKirimForm = async (ikutPreset = false) => {
    if (!jamKirimForm) return;
    const mulai = Number(jamKirimForm.mulai);
    const selesai = Number(jamKirimForm.selesai);
    if (!ikutPreset && !(mulai >= 0 && mulai <= 23 && selesai >= 1 && selesai <= 24 && selesai > mulai)) {
      setAntibanFeedback({ type: 'error', text: 'Jam selesai harus lebih besar dari jam mulai (0-24).' });
      return;
    }
    const ok = await terapkanJamKirim(
      { jendela: ikutPreset ? null : { mulai, selesai } },
      ikutPreset ? 'Jam kirim kembali mengikuti preset' : `Jam kirim diubah ke ${jamLabel(mulai)}-${jamLabel(selesai)}`
    );
    if (ok) setJamKirimForm(null);
  };

  const handleChangeAntibanPreset = async (newPreset) => {
    if (!newPreset || newPreset === activeAntibanPreset) return;
    setUpdatingAntiban(true);
    setAntibanFeedback(null);
    try {
      if (targetAntibanSession) {
        await updateAntiBanPreset(targetAntibanSession.id, newPreset);
        setAntibanFeedback({
          type: 'success',
          text: `Preset anti-ban untuk "${targetAntibanSession.name}" berhasil diubah ke ${newPreset.toUpperCase()}.`,
        });
      } else {
        const connectedSessions = (sessions || []).filter((s) => s.status === 'connected');
        if (connectedSessions.length === 0) {
          throw new Error('Tidak ada sesi WhatsApp yang sedang terhubung.');
        }
        await Promise.all(connectedSessions.map((s) => updateAntiBanPreset(s.id, newPreset)));
        setAntibanFeedback({
          type: 'success',
          text: `Preset anti-ban untuk seluruh ${connectedSessions.length} sesi Auto-Rotate Pool berhasil diubah ke ${newPreset.toUpperCase()}.`,
        });
      }
      setActiveAntibanPreset(newPreset);
      setTimeout(() => setAntibanFeedback(null), 5000);
    } catch (err) {
      setAntibanFeedback({
        type: 'error',
        text: `Gagal mengubah preset: ${err?.message || 'Error'}`,
      });
    } finally {
      setUpdatingAntiban(false);
    }
  };

  /**
   * Ubah perlakuan broadcast bertanda "penerima sudah mengenal" untuk sesi
   * sasaran: sesi terpilih di wizard, sesi target antrean, atau seluruh pool
   * Auto-Rotate yang terhubung.
   */
  const handleChangeKontakDitandai = async (mode, sesiId) => {
    const sasaran = sesiId
      ? (sessions || []).filter((s) => s.id === sesiId)
      : sesiSasaranAntiban();
    if (sasaran.length === 0) {
      setAntibanFeedback({ type: 'error', text: 'Tidak ada sesi WhatsApp yang sedang terhubung.' });
      return;
    }
    // Tampilkan pilihan baru seketika; dikembalikan bila penyimpanan gagal.
    const pasangMode = (m) => {
      const ganti = (info) => (info?.kontakDitandai ? { ...info, kontakDitandai: { ...info.kontakDitandai, mode: m } } : info);
      setKenalPreview((p) => (p.antiban ? { ...p, antiban: ganti(p.antiban) } : p));
      setAntibanInfo((info) => ganti(info));
    };
    const modeSebelum = (sesiId ? kenalPreview.antiban?.kontakDitandai?.mode : antibanInfo?.kontakDitandai?.mode) || 'longgar';
    pasangMode(mode);
    setSavingKontakDitandai(true);
    setAntibanFeedback(null);
    try {
      await Promise.all(sasaran.map((s) => updateAntiBanSettings(s.id, { kontakDitandai: mode })));
      const label = mode === 'batasUmum' ? 'ikut batas umum sesi' : 'dilonggarkan 3× kuota penerima baru';
      setAntibanFeedback({
        type: 'success',
        text: `Broadcast bertanda kini ${label} (${sasaran.length > 1 ? `${sasaran.length} sesi Auto-Rotate` : sasaran[0].name}).`,
      });
      setTimeout(() => setAntibanFeedback(null), 5000);
      setKenalVersi((v) => v + 1);
      await loadAntibanStatus();
    } catch (err) {
      pasangMode(modeSebelum);
      setAntibanFeedback({ type: 'error', text: `Gagal mengubah setelan: ${err?.message || 'Error'}` });
    } finally {
      setSavingKontakDitandai(false);
    }
  };

  // Resolusi nama sesi WhatsApp agar selalu ramah manusia (bukan ID teknis sess-xxx)
  const resolveSessionName = useCallback(
    (raw) => {
      if (!raw || raw === 'auto_rotate' || raw === 'all' || raw === 'auto' || raw === 'Auto-Rotate Pool') {
        return 'Auto-Rotate';
      }
      const s = sessions?.find((sess) => sess.id === raw || sess.name === raw);
      return s?.name || raw;
    },
    [sessions],
  );

  /** Kontak anggota satu atau beberapa segmen; nomor yang sama hanya dihitung sekali. */
  const segmentMembers = useCallback(
    (names) => {
      const pilih = new Set((names || []).filter(Boolean));
      if (pilih.size === 0) return [];
      const seen = new Set();
      return (contacts || []).filter((c) => {
        if (!pilih.has(c.group) && !pilih.has(c.group_name)) return false;
        const key = normalizePhone(c.phone) || c.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    [contacts],
  );

  // Kumpulan seluruh tag unik dari kontak untuk pilihan audiens
  const availableTags = useMemo(() => {
    const set = new Set();
    (contacts || []).forEach((c) => {
      if (c.tag) {
        c.tag.split(',').forEach((t) => {
          const trimmed = t.trim();
          if (trimmed) set.add(trimmed);
        });
      }
    });
    return Array.from(set).sort();
  }, [contacts]);

  // Peta variabel kustom per nomor telepon (fallback bila objek antrean belum menyimpan field kustom)
  const contactCustomMap = useMemo(() => {
    const map = new Map();
    (contacts || []).forEach((c) => {
      const p = normalizePhone(c.phone);
      if (p) {
        let customObj = c.custom;
        if (typeof customObj === 'string') {
          try {
            customObj = JSON.parse(customObj);
          } catch {
            customObj = null;
          }
        }
        if (customObj && typeof customObj === 'object' && Object.keys(customObj).length > 0) {
          map.set(p, customObj);
          if (c.phone && c.phone !== p) {
            map.set(c.phone, customObj);
          }
        }
      }
    });
    return map;
  }, [contacts]);

  // Resolusi variabel kustom penerima secara konsisten di seluruh alur blast, retry, dan tabel antrean
  const resolveRecipientCustom = useCallback(
    (item) => {
      let custom = item?.custom;
      if (typeof custom === 'string') {
        try {
          custom = JSON.parse(custom);
        } catch {
          custom = null;
        }
      }
      if (custom && typeof custom === 'object' && Object.keys(custom).length > 0) {
        return custom;
      }
      const pNorm = normalizePhone(item?.phone);
      return contactCustomMap.get(pNorm) || (item?.phone ? contactCustomMap.get(item.phone) : null) || {};
    },
    [contactCustomMap],
  );

  // Anggota target dinamis: berdasarkan group atau tag (or / and)
  const resolvedTargetMembers = useMemo(() => {
    if (targetType === 'group') {
      if (selectedGroups.length === 0) return [];
      return segmentMembers(selectedGroups);
    }

    if (selectedTags.length === 0) return [];

    return (contacts || []).filter((c) => {
      const cTags = c.tag
        ? c.tag.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
        : [];
      if (cTags.length === 0) return false;

      if (tagSelectionType === 'multiple' && tagMatchMode === 'and') {
        return selectedTags.every((st) => cTags.includes(st.toLowerCase()));
      }
      return selectedTags.some((st) => cTags.includes(st.toLowerCase()));
    });
  }, [targetType, selectedGroups, selectedTags, tagSelectionType, tagMatchMode, contacts, segmentMembers]);

  // Pratinjau penerima dikenal/baru untuk sesi pengirim terpilih (langkah 3).
  useEffect(() => {
    if (!isWizardOpen || wizardStep !== 3) return undefined;
    const phones = resolvedTargetMembers.map((c) => c.phone).filter(Boolean);
    if (selectedSessionId === 'auto_rotate' || !selectedSessionId || phones.length === 0) {
      setKenalPreview({ status: 'idle' });
      return undefined;
    }
    const ctrl = new AbortController();
    setKenalPreview((p) => ({ ...p, status: 'memuat' }));
    const timer = setTimeout(async () => {
      try {
        const [kenal, antiban] = await Promise.all([
          checkKnownContacts(selectedSessionId, phones, { signal: ctrl.signal }),
          fetchAntiBanSettings(selectedSessionId, { signal: ctrl.signal }),
        ]);
        setKenalPreview({ status: 'siap', ringkasan: kenal.ringkasan, tokenDiperiksa: kenal.tokenDiperiksa, antiban });
      } catch (err) {
        if (err?.name === 'AbortError' || ctrl.signal.aborted) return;
        setKenalPreview({ status: 'gagal', pesan: err?.message || 'Gagal memeriksa penerima' });
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [isWizardOpen, wizardStep, selectedSessionId, resolvedTargetMembers, kenalVersi]);

  useEffect(() => {
    if (!launchGroup) return;
    setEditingCampaign(null);
    setCampaignName(`Blast ${launchGroup}`);
    setTargetType('group');
    setSelectedGroups([launchGroup]);
    setSelectedTemplate('');
    setCampaignOptIn(false);
    setWizBypass(null);
    setWizardStep(1);
    setFormError('');
    setIsWizardOpen(true);
    onLaunchConsumed?.();
  }, [launchGroup, onLaunchConsumed]);

  /**
   * Sinkron status broadcast di halaman list: sekali saat list dibuka, plus tombol
   * "Sinkronkan". Tanpa ini, broadcast yang selesai saat tidak dibuka di detail
   * menggantung di `in_progress`. `hasil` per id dipakai badge "Perlu dicek" dan
   * deteksi broadcast terhenti di bawah.
   */
  const [sinkronList, setSinkronList] = useState({ berjalan: false, siap: false, selesai: 0, total: 0, hasil: {} });
  const sinkronCtrlRef = useRef(null);
  const campaignsRef = useRef(campaigns);
  campaignsRef.current = campaigns;

  const jalankanSinkronList = useCallback(async (daftar) => {
    sinkronCtrlRef.current?.abort();
    const ctrl = new AbortController();
    sinkronCtrlRef.current = ctrl;
    const sumber = daftar || campaignsRef.current;
    const total = sumber.filter(perluSinkron).length;
    setSinkronList((prev) => ({ ...prev, berjalan: total > 0, siap: total === 0, selesai: 0, total }));
    if (total === 0) return;
    const hasil = await sinkronDaftar(sumber, {
      ambilRingkasan: (id, opsi) => fetchBatchSummary(id, opsi),
      simpan: (id, patch) => onCampaignUpdate?.(id, patch),
      signal: ctrl.signal,
      konkurensi: 3,
      onProgres: (selesai) => {
        if (!ctrl.signal.aborted) setSinkronList((prev) => ({ ...prev, selesai }));
      },
    });
    if (ctrl.signal.aborted) return;
    setSinkronList({ berjalan: false, siap: true, selesai: total, total, hasil });
  }, [onCampaignUpdate]);

  // List dibuka (pertama kali, atau kembali dari detail) → sinkron sekali.
  // Pindah ke detail / halaman lain → permintaan yang tersisa dibatalkan.
  const autoSinkronRef = useRef(false);
  useEffect(() => {
    if (subView !== 'campaigns') {
      autoSinkronRef.current = false;
      sinkronCtrlRef.current?.abort();
      return;
    }
    if (autoSinkronRef.current || campaigns.length === 0) return;
    autoSinkronRef.current = true;
    void jalankanSinkronList();
  }, [subView, campaigns.length, jalankanSinkronList]);
  useEffect(() => () => sinkronCtrlRef.current?.abort(), []);

  const handleSinkronManual = async () => {
    const terbaru = await onCampaignsRefresh?.();
    await jalankanSinkronList(Array.isArray(terbaru) ? terbaru : undefined);
  };

  /**
   * Export lengkap antrean satu broadcast ke XLSX (ringkasan, semua penerima,
   * gagal, belum selesai). Data diambil ulang dari wa-api saat tombol diklik,
   * bukan dari halaman tabel, supaya isinya mencakup seluruh penerima.
   */
  const [exportState, setExportState] = useState(null); // { id, teks } | null
  const exportCtrlRef = useRef(null);
  useEffect(() => () => exportCtrlRef.current?.abort(), []);

  const handleExportBroadcast = async (camp) => {
    if (!camp || exportState) return;
    const ctrl = new AbortController();
    exportCtrlRef.current = ctrl;
    setExportState({ id: camp.id, teks: 'Menyiapkan…' });
    try {
      const jumlah = await exportBroadcastXlsx(camp, {
        ambilHalaman: (opsi) => fetchMessages('all', opsi),
        customFor: resolveRecipientCustom,
        namaSesi: resolveSessionName,
        signal: ctrl.signal,
        onProgres: ({ tahap, n, total }) => {
          setExportState({
            id: camp.id,
            teks: tahap === 'ambil' ? `Mengambil ${n}${total ? `/${total}` : ''}…` : 'Menyusun file…',
          });
        },
      });
      setExportState({ id: camp.id, teks: `${jumlah} baris diekspor`, selesai: true });
      setTimeout(() => setExportState((s) => (s?.selesai ? null : s)), 2500);
    } catch (err) {
      setExportState(null);
      if (err?.name !== 'AbortError') alert(`Export gagal: ${err?.message || err}`);
    }
  };

  // Deteksi broadcast yang penyerahannya terhenti sebelum tuntas (misal tab tertutup).
  // Broadcast ber-batch baru dihitung setelah tersinkron dengan wa-api: item yang
  // sudah ada di gateway tidak boleh dianggap draft (anti kirim ganda).
  const interruptedCampaigns = useMemo(
    () => broadcastTerhenti(campaigns, sinkronList.hasil),
    [campaigns, sinkronList.hasil]
  );

  // Dialog konfirmasi resume saat pertama kali membuka halaman, SETELAH sinkron selesai.
  useEffect(() => {
    if (hasCheckedResumePrompt || sending || !sinkronList.siap) return;
    if (interruptedCampaigns.length > 0) {
      setPendingResumeCampaign(interruptedCampaigns[0]);
      setHasCheckedResumePrompt(true);
    }
  }, [interruptedCampaigns, hasCheckedResumePrompt, sending, sinkronList.siap]);

  // Guard beforeunload: cegah tab tertutup tanpa sengaja saat loop penyerahan sedang berjalan
  useEffect(() => {
    if (!sending) return;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = 'Penyerahan broadcast ke gateway sedang berlangsung. Menutup tab akan menghentikan sisa penyerahan nomor.';
      return e.returnValue;
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [sending]);

  useEffect(() => {
    if (sending) return; // Jangan timpa antrean lokal saat blast aktif menyerahkan ke gateway
    if (selectedCampaign) {
      const liveCamp = campaigns.find((c) => c.id === selectedCampaign.id);
      if (liveCamp) {
        setSelectedCampaign(liveCamp);
        setRecipientQueue(liveCamp.queue || []);
        return;
      }
    }
    setRecipientQueue(selectedCampaign?.queue || []);
  }, [campaigns, selectedCampaign?.id, sending]);

  /**
   * Simpan antrean broadcast ke MySQL.
   *
   * wa-api tidak mengenal konsep "broadcast", jadi daftar nomor harus hidup di
   * dashboard. State lokal diperbarui dulu supaya UI tetap responsif, lalu
   * perubahannya diteruskan ke app.jsx yang menyimpannya ke tabel `wa_campaigns`.
   */
  const persistQueue = (nextQueue) => {
    setRecipientQueue(nextQueue);
    if (selectedCampaign) {
      const updated = {
        ...selectedCampaign,
        queue: nextQueue,
        totalRecipients: nextQueue.length,
      };
      setSelectedCampaign(updated);
      void onCampaignUpdate?.(selectedCampaign.id, { queue: nextQueue, totalRecipients: nextQueue.length });
    }
  };

  // Handler Buka Antrean Broadcast Tertentu
  const handleOpenQueueView = (camp) => {
    setSelectedCampaign(camp);
    setRecipientQueue(camp?.queue || []);
    setSubView('queue');
  };

  const handleOpenAddRecipientModal = () => {
    setTargetCampaignId(selectedCampaign?.id || (campaigns.length > 0 ? campaigns[0].id : ''));
    setNewRecipientPhone('');
    setNewRecipientName('');
    setNewRecipientCustom({});
    setFormError('');
    setIsAddRecipientModalOpen(true);
  };

  /**
   * Handler Buat Broadcast Baru.
   *
   * Broadcast ditulis ke tabel `wa_campaigns` lewat app.jsx, dan antrean awalnya
   * diisi dari daftar kontak segmen yang dipilih (kalau ada). Kalau segmen masih
   * kosong, broadcast tetap dibuat dan pengguna menambah nomor secara manual.
   */
  // Handler Buka Modal Edit Broadcast (Hanya untuk broadcast yang belum 'completed')
  const handleOpenEditCampaign = (camp, e) => {
    e?.stopPropagation();
    if (camp.status === 'completed') return;
    setEditingCampaign(camp);
    setCampaignName(camp.name || '');

    const isTagTarget = camp.targetType === 'tag' || Boolean(camp.groupName?.startsWith('Tag: '));
    setTargetType(isTagTarget ? 'tag' : 'group');
    setSelectedGroups(!isTagTarget ? segmenBroadcast(camp) : []);

    const campTags = Array.isArray(camp.targetTags)
      ? camp.targetTags
      : camp.groupName?.startsWith('Tag: ')
      ? camp.groupName.replace('Tag: ', '').split(',').map((t) => t.trim()).filter(Boolean)
      : [];
    setSelectedTags(campTags);
    setTagSelectionType(campTags.length > 1 ? 'multiple' : 'single');

    const isManual = camp.messageSource === 'manual' || (!camp.templateId && Boolean(camp.messageContent));
    setMessageSource(isManual ? 'manual' : 'template');
    setSelectedTemplate(camp.templateId || '');
    setManualMessage(camp.messageContent || '');

    setCampaignOptIn(Boolean(camp.optIn));
    setWizBypass(bacaRencanaBypass(resolveBatchId(camp)));
    setSelectedSessionId(
      camp.sessionUsed === 'Auto-Rotate Pool' || !camp.sessionUsed ? 'auto_rotate' : (
        sessions?.find((s) => s.name === camp.sessionUsed || s.id === camp.sessionUsed)?.id || camp.sessionUsed
      )
    );
    setFormError('');
    setWizardStep(1);
    setIsWizardOpen(true);
  };

  const handleCreateCampaign = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!campaignName.trim()) {
      setFormError('Nama broadcast wajib diisi.');
      return;
    }
    if (targetType === 'group' && selectedGroups.length === 0) {
      setFormError('Pilih minimal satu segmen audiens terlebih dahulu.');
      return;
    }
    if (targetType === 'tag' && selectedTags.length === 0) {
      setFormError('Pilih minimal satu tag target audiens terlebih dahulu.');
      return;
    }

    let tpl = null;
    if (messageSource === 'template') {
      if (!selectedTemplate) {
        setFormError('Pilih template pesan terlebih dahulu.');
        return;
      }
      tpl = templates?.find((t) => t.id === selectedTemplate);
      if (!tpl) {
        setFormError('Template yang dipilih tidak ditemukan. Muat ulang halaman lalu coba lagi.');
        return;
      }
    } else {
      if (!manualMessage.trim()) {
        setFormError('Tulis isi pesan teks broadcast terlebih dahulu.');
        return;
      }
    }

    const isManual = messageSource === 'manual';
    const finalTemplateId = isManual ? null : tpl?.id;
    const finalTemplateTitle = isManual ? 'Teks Manual' : tpl?.title;
    const finalMessageContent = isManual ? manualMessage.trim() : (tpl?.content || null);

    const chosenSession = sessions?.find((s) => s.id === selectedSessionId);
    const sessionLabel = selectedSessionId === 'auto_rotate' ? 'Auto-Rotate Pool' : chosenSession?.name || selectedSessionId;

    setCreating(true);
    try {
      if (editingCampaign) {
        // Mode Update Broadcast
        const updatedFields = {
          name: campaignName.trim(),
          groupName: targetType === 'group' ? labelSegmen(selectedGroups) : `Tag: ${selectedTags.join(', ')}`,
          targetType,
          targetGroups: targetType === 'group' ? selectedGroups : [],
          targetTags: targetType === 'tag' ? selectedTags : null,
          templateId: finalTemplateId,
          templateTitle: finalTemplateTitle,
          messageSource: isManual ? 'manual' : 'template',
          messageContent: finalMessageContent,
          sessionUsed: sessionLabel,
          optIn: campaignOptIn,
        };
        await onCampaignUpdate?.(editingCampaign.id, updatedFields);
        simpanRencanaBypass(resolveBatchId(editingCampaign), wizBypass);
        if (selectedCampaign?.id === editingCampaign.id) {
          setSelectedCampaign((prev) => (prev ? { ...prev, ...updatedFields } : prev));
        }
        setEditingCampaign(null);
        setCampaignName('');
        setSelectedTemplate('');
        setManualMessage('');
        setMessageSource('template');
        setSelectedGroups([]);
        setSelectedTags([]);
        setTagSelectionType('single');
        setCampaignOptIn(false);
        setIsWizardOpen(false);
      } else {
        // Mode Buat Broadcast Baru - gunakan batchId unik agar terisolasi dari broadcast lain
        const newBatchId = `cmp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const seed = resolvedTargetMembers.map((c, i) => ({
          id: `q_${Date.now()}_${i}`,
          campaignId: newBatchId,
          phone: normalizePhone(c.phone),
          name: c.name,
          custom: resolveRecipientCustom(c),
          status: 'draft',
          sentAt: '-',
          session: sessionLabel,
        }));

        const displayGroup = targetType === 'group' ? labelSegmen(selectedGroups) : `Tag: ${selectedTags.join(', ')}`;

        const created = await onCampaignCreate?.({
          name: campaignName.trim(),
          batchId: newBatchId,
          groupName: displayGroup,
          targetType,
          targetGroups: targetType === 'group' ? selectedGroups : [],
          targetTags: targetType === 'tag' ? selectedTags : null,
          templateId: finalTemplateId,
          templateTitle: finalTemplateTitle,
          messageSource: isManual ? 'manual' : 'template',
          messageContent: finalMessageContent,
          sessionUsed: sessionLabel,
          optIn: campaignOptIn,
          totalRecipients: seed.length,
          status: 'idle',
          campaignId: newBatchId,
          queue: seed,
        });

        if (!created) {
          setFormError('Broadcast gagal disimpan. Coba lagi.');
          return;
        }

        setCampaignName('');
        setSelectedTemplate('');
        setManualMessage('');
        setMessageSource('template');
        setSelectedGroups([]);
        setSelectedTags([]);
        setTagSelectionType('single');
        setCampaignOptIn(false);
        simpanRencanaBypass(resolveBatchId(created) || newBatchId, wizBypass);
        setIsWizardOpen(false);
        setSelectedCampaign(created);
        setRecipientQueue(created.queue || []);
        setSubView('queue');
      }
    } catch (err) {
      setFormError(err?.message || 'Broadcast gagal disimpan.');
    } finally {
      setCreating(false);
    }
  };

  const [deletingRecipient, setDeletingRecipient] = useState(null); // { id, phone, name } untuk konfirmasi dialog
  const [retryingPhones, setRetryingPhones] = useState(new Set());
  const [isRetryingAllFailed, setIsRetryingAllFailed] = useState(false);

  // Handler Retry Pengiriman Pesan Gagal
  const handleRetryRecipient = async (item) => {
    if (!item?.phone) return;
    setRetryingPhones((prev) => new Set(prev).add(item.phone));

    try {
      if (item.messageId) {
        await retryMessage(item.messageId);
      } else {
        // Fallback kirim ulang langsung jika messageId belum ada
        const isManual = selectedCampaign?.messageSource === 'manual' || (!selectedCampaign?.templateId && Boolean(selectedCampaign?.messageContent));
        const tpl = isManual
          ? {
              messageType: 'text',
              content: selectedCampaign?.messageContent || '',
            }
          : templates.find((t) => t.id === selectedCampaign?.templateId) || {
              messageType: 'text',
              content: selectedCampaign?.messageContent || selectedCampaign?.content || 'Pemberitahuan',
            };
        const recipientCustom = resolveRecipientCustom(item);
        const rendered = renderMessage(tpl.content, {
          name: item.name || 'Pelanggan',
          nama: item.name || 'Pelanggan',
          phone: item.phone,
          ...recipientCustom,
          custom: recipientCustom,
        });

        if (tpl.messageType === 'media') {
          await sendMedia({
            sessionId: activeSessionId,
            to: item.phone,
            mediaType: tpl.mediaType || 'image',
            mediaUrl: tpl.mediaUrl,
            fileName: tpl.fileName || undefined,
            caption: rendered,
            batchId: resolveBatchId(selectedCampaign) || undefined,
          });
        } else {
          await sendText({
            sessionId: activeSessionId,
            to: item.phone,
            text: rendered,
            batchId: resolveBatchId(selectedCampaign) || undefined,
          });
        }
      }

      // Perbarui status kontak di antrean lokal menjadi queued (menunggu di gateway)
      const nextQueue = recipientQueue.map((q) => {
        if (q.phone === item.phone) {
          return { ...q, status: 'queued', error: null };
        }
        return q;
      });
      persistQueue(nextQueue);
      // Muat ulang: summary batch tidak lagi `done`, polling otomatis hidup lagi.
      void loadLiveQueueRef.current?.();
    } catch (err) {
      alert(`Gagal retry pengiriman: ${err.message}`);
    } finally {
      setRetryingPhones((prev) => {
        const next = new Set(prev);
        next.delete(item.phone);
        return next;
      });
    }
  };

  // Aksi Start/Stop satuan yang sedang berjalan, per nomor: { [phone]: 'start' | 'cancel' }
  const [rowActionByPhone, setRowActionByPhone] = useState({});
  // Info non-galat hasil aksi antrean (mis. start satuan saat antrean dijeda).
  const [queueNotice, setQueueNotice] = useState('');

  const runRowAction = async (item, action, fn) => {
    if (!item?.phone || rowActionByPhone[item.phone]) return;
    setRowActionByPhone((prev) => ({ ...prev, [item.phone]: action }));
    setQueueError('');
    setQueueNotice('');
    try {
      await fn();
    } catch (err) {
      setQueueError(err?.message || 'Aksi pada pesan ini gagal di wa-api.');
    } finally {
      setRowActionByPhone((prev) => {
        const next = { ...prev };
        delete next[item.phone];
        return next;
      });
      void loadLiveQueue();
    }
  };

  /**
   * Start satuan: kirim pesan ini sekarang, mendahului antrean.
   *
   * Lolos dari jeda broadcast maupun jeda sesi, tetapi guard anti-ban dan jeda
   * aman tetap berlaku — bila guard menahannya, pesan kembali ke depan antrean
   * dan statusnya tetap `queued`.
   */
  const handleStartRecipient = (item) => runRowAction(item, 'start', async () => {
    const res = await startMessage(item.messageId);
    if (res?.antreanDijeda || queuePaused) {
      setQueueNotice(
        `Pesan ke ${item.phone} didahulukan. Antrean lain tetap dijeda; guard anti-ban dan jeda aman tetap berlaku.`
      );
    } else {
      setQueueNotice(`Pesan ke ${item.phone} dipindah ke depan antrean.`);
    }
  });

  /** Stop satuan: batalkan pesan ini. Pesan yang dibatalkan bisa di-Retry. */
  const handleCancelRecipient = (item) => runRowAction(item, 'cancel', async () => {
    await cancelMessage(
      item.messageId,
      `Dihentikan dari broadcast "${selectedCampaign?.name || ''}"`
    );
    persistQueue(
      recipientQueue.map((q) => (q.phone === item.phone ? { ...q, status: 'cancelled' } : q))
    );
  });

  // Handler Hapus Nomor dari Antrean dengan fallback pencocokan id / phone
  const handleRemoveRecipient = (target) => {
    const targetId = typeof target === 'object' ? target.id : target;
    const targetPhone = typeof target === 'object' ? target.phone : null;

    const nextQueue = recipientQueue.filter((item) => {
      if (item.id && targetId && item.id === targetId) return false;
      if (targetPhone && item.phone === targetPhone) return false;
      return true;
    });

    persistQueue(nextQueue);
    setDeletingRecipient(null);
  };

  /**
   * Handler Tambah Nomor ke Antrean.
   *
   * Nomor dirapikan ke format 62xxx dan ditolak lebih awal bila bentuknya tidak
   * sah atau sudah ada di antrean - mencegah blast terkirim dua kali ke nomor
   * yang sama.
   */
  const handleAddRecipient = (e) => {
    e.preventDefault();
    const targetCampaign = campaigns.find((c) => String(c.id) === String(targetCampaignId))
      || selectedCampaign
      || (campaigns.length > 0 ? campaigns[0] : null);

    if (!targetCampaign) {
      setFormError('Pilih atau buat broadcast terlebih dahulu sebelum menambah nomor antrean.');
      return;
    }

    const phone = normalizePhone(newRecipientPhone);
    if (!phone) {
      setFormError('Nomor WhatsApp wajib diisi.');
      return;
    }
    if (!isValidPhone(phone)) {
      setFormError(PHONE_ERROR_MESSAGE);
      return;
    }

    const currentCampQueue = (targetCampaign.id === selectedCampaign?.id)
      ? recipientQueue
      : (targetCampaign.queue || []);

    if (currentCampQueue.some((item) => item.phone === phone)) {
      setFormError(`Nomor itu sudah ada di antrean broadcast "${targetCampaign.name}".`);
      return;
    }

    const newItem = {
      id: `q_${Date.now()}`,
      campaignId: targetCampaign.id,
      phone,
      name: newRecipientName.trim() || phone,
      custom: newRecipientCustom || {},
      status: 'draft',
      sentAt: '-',
      session: targetCampaign.sessionUsed || 'Auto-Rotate Pool',
    };

    const nextQueue = [newItem, ...currentCampQueue];
    const nextStatus = (targetCampaign.status === 'completed' || targetCampaign.status === 'failed')
      ? 'idle'
      : targetCampaign.status;

    // Jika broadcast yang dipilih sama dengan broadcast aktif di subview antrean
    if (!selectedCampaign || selectedCampaign.id === targetCampaign.id) {
      setRecipientQueue(nextQueue);
      setSelectedCampaign({
        ...targetCampaign,
        status: nextStatus,
        queue: nextQueue,
        totalRecipients: nextQueue.length,
      });
    }

    void onCampaignUpdate?.(targetCampaign.id, {
      status: nextStatus,
      queue: nextQueue,
      totalRecipients: nextQueue.length,
    });

    setNewRecipientPhone('');
    setNewRecipientName('');
    setNewRecipientCustom({});
    setFormError('');
    setIsAddRecipientModalOpen(false);
  };

  /**
   * Muat seluruh kontak segmen broadcast ke antrean sekaligus.
   * Nomor duplikat dilewati supaya tidak dobel kirim.
   */
  const handleLoadSegmentContacts = () => {
    if (!selectedCampaign) return;
    const segmen = segmenBroadcast(selectedCampaign);
    const groupName = segmen.join(', ');
    const members = segmentMembers(segmen);

    if (members.length === 0) {
      setQueueError(`Segmen "${groupName || '-'}" belum punya kontak. Tambahkan kontak lewat halaman Kontak dulu.`);
      return;
    }

    const existing = new Set(recipientQueue.map((i) => i.phone));
    const additions = members
      .map((c, i) => ({
        id: `q_${Date.now()}_${i}`,
        campaignId: selectedCampaign.id,
        phone: normalizePhone(c.phone),
        name: c.name,
        custom: c.custom || {},
        status: 'draft',
        sentAt: '-',
        session: selectedCampaign.sessionUsed || 'Auto-Rotate Pool',
      }))
      .filter((item) => isValidPhone(item.phone) && !existing.has(item.phone));

    if (additions.length === 0) {
      setQueueError(`Seluruh kontak (${members.length}) di segmen "${groupName}" sudah ada di antrean.`);
      return;
    }

    setQueueError('');
    persistQueue([...additions, ...recipientQueue]);
  };

  // Handler Mulai Blast - serahkan antrean ke wa-api gateway secara paralel (concurrency pool)
  const handleStartBlast = async () => {
    if (!selectedCampaign || sending) return;

    // Filter target idempoten: hanya yang BELUM diserahkan ke gateway (belum punya messageId)
    // dan berstatus draft / gagal lokal. Target yang sudah di-enqueue tidak akan dikirim ulang.
    const targets = recipientQueue.filter(
      (item) => !item.messageId && (!item.status || item.status === 'draft' || item.status === 'failed')
    );
    if (targets.length === 0) {
      setQueueError('Semua target dalam antrean sudah diserahkan ke gateway atau sudah terkirim.');
      return;
    }

    const isManual = selectedCampaign.messageSource === 'manual' || (!selectedCampaign.templateId && Boolean(selectedCampaign.messageContent));
    const tpl = isManual
      ? {
          id: 'manual',
          title: 'Teks Manual',
          messageType: 'text',
          content: selectedCampaign.messageContent || '',
        }
      : templates?.find((t) => t.id === selectedCampaign.templateId);

    if (!tpl) {
      setQueueError('Template atau isi pesan broadcast ini tidak ditemukan. Pastikan pesan sudah diisi.');
      return;
    }

    // Berkas di penyimpanan sementara wa-api sudah/akan terhapus: seluruh
    // penerima akan gagal menerima media. Lebih baik berhenti di sini.
    if (tpl.messageType === 'media' && tpl.mediaEphemeral) {
      setQueueError(
        `Media template "${tpl.title}" masih di penyimpanan sementara wa-api dan sudah kedaluwarsa. Unggah ulang berkasnya di menu Template, lalu mulai lagi.`
      );
      return;
    }

    // Pastikan broadcast punya batchId unik yang konsisten
    const activeBatchId = resolveBatchId(selectedCampaign);

    isPausedRef.current = false;
    isStoppedRef.current = false;
    setQueuePaused(false);
    setSending(true);
    setBlastProgress({ total: targets.length, current: 0, ok: 0, fail: 0 });
    setQueueError('');

    // Rencana bypass darurat dari wizard dinyalakan SEKARANG, supaya batas
    // waktunya dihitung dari mulai kirim. Gagal menyalakan tidak menghentikan
    // broadcast: pesan tetap dikirim dengan kuota biasa.
    const rencanaBypass = bacaRencanaBypass(activeBatchId);
    if (rencanaBypass) {
      const sasaran = sesiSasaranAntiban();
      try {
        if (sasaran.length === 0) throw new Error('tidak ada sesi terhubung');
        await Promise.all(sasaran.map((s) => setKontakBaruBypass(s.id, {
          enabled: true, jam: rencanaBypass.jam, batchId: activeBatchId, alasan: rencanaBypass.alasan?.trim() || null,
        })));
        simpanRencanaBypass(activeBatchId, null);
        setQueueNotice(`Bypass darurat kuota penerima baru aktif ${rencanaBypass.jam} jam untuk broadcast ini.`);
        void loadAntibanStatus();
      } catch (err) {
        setQueueNotice(`Bypass darurat gagal dinyalakan (${err?.message || 'error'}); broadcast tetap dikirim dengan kuota penerima baru biasa.`);
      }
    }

    // Status broadcast aktif seketika menjadi in_progress
    const startingCamp = {
      ...selectedCampaign,
      batchId: activeBatchId,
      status: 'in_progress',
    };
    setSelectedCampaign(startingCamp);
    void onCampaignUpdate?.(selectedCampaign.id, {
      batchId: activeBatchId,
      status: 'in_progress',
    });

    const statusByPhone = new Map();
    let batch = activeBatchId;
    let okCount = 0;
    let failCount = 0;
    let lastError = '';

    if (USE_BULK_ENQUEUE) {
      // Susun payload per penerima. Spintax dan variabel kustom di-render DI SINI
      // (sisi klien), bukan di gateway, supaya tiap penerima mendapat varian sendiri.
      const payloads = targets.map((item) => {
        const recipientCustom = resolveRecipientCustom(item);
        const rendered = renderMessage(tpl.content, {
          name: item.name || '',
          nama: item.name || '',
          phone: item.phone,
          ...recipientCustom,
          custom: recipientCustom,
        });

        if (tpl.messageType === 'media') {
          return {
            mode: 'media',
            to: item.phone,
            mediaType: tpl.mediaType || 'image',
            ...(tpl.mediaUrl ? { mediaUrl: tpl.mediaUrl } : {}),
            ...(tpl.fileName ? { fileName: tpl.fileName } : {}),
            caption: rendered,
          };
        }
        if (tpl.messageType === 'location') {
          return {
            mode: 'location',
            to: item.phone,
            latitude: Number(tpl.location?.latitude),
            longitude: Number(tpl.location?.longitude),
            ...(tpl.location?.name ? { name: tpl.location.name } : {}),
            ...(tpl.location?.address ? { address: tpl.location.address } : {}),
          };
        }
        return { mode: 'text', to: item.phone, text: rendered };
      });

      const enqueueOptIn = Boolean(selectedCampaign?.optIn ?? campaignOptIn);

      for (let offset = 0; offset < payloads.length; offset += BULK_CHUNK_SIZE) {
        if (isPausedRef.current || isStoppedRef.current) break;
        const slice = payloads.slice(offset, offset + BULK_CHUNK_SIZE);

        try {
          const res = await sendBulkMessages({
            sessionId: activeSessionId,
            batchId: activeBatchId,
            optIn: enqueueOptIn,
            messages: slice,
          });

          // Status awal dari gateway adalah 'queued', bukan 'pending'.
          (res?.messages || []).forEach((m) => {
            statusByPhone.set(m.to, {
              status: m.status || 'queued',
              messageId: m.id,
              sentAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
            });
            okCount += 1;
          });
          // Kegagalan per penerima dikumpulkan gateway, tidak menggagalkan seluruh chunk.
          (res?.errors || []).forEach((e) => {
            statusByPhone.set(e.to, { status: 'failed', error: e.error, sentAt: '-' });
            failCount += 1;
            lastError = e.error;
          });
        } catch (err) {
          // Kegagalan satu chunk tidak menghentikan chunk berikutnya; target yang belum
          // diserahkan tetap berstatus draft sehingga masih bisa dikirim ulang.
          const msg = err?.message || 'Gagal menyerahkan batch ke gateway.';
          lastError = msg;
          failCount += slice.length;
          slice.forEach((m) => statusByPhone.set(m.to, { status: 'failed', error: msg, sentAt: '-' }));
        } finally {
          setBlastProgress({
            total: payloads.length,
            current: Math.min(offset + slice.length, payloads.length),
            ok: okCount,
            fail: failCount,
          });
        }
      }
    } else {
      // Jalur lama: satu request per penerima, 15 worker paralel.
      // Concurrency limit: 15 request paralel ke backend wa-api.
      // Memangkas waktu penyerahan 500 target dari puluhan detik menjadi 1-2 detik.
      const BATCH_CONCURRENCY = 15;

      await runConcurrentPool(
        targets,
        BATCH_CONCURRENCY,
        async (item) => {
          try {
            const recipientCustom = resolveRecipientCustom(item);
            const rendered = renderMessage(tpl.content, {
              name: item.name || '',
              nama: item.name || '',
              phone: item.phone,
              ...recipientCustom,
              custom: recipientCustom,
            });

            const res = tpl.messageType === 'media'
              ? await sendMedia({
                  sessionId: activeSessionId,
                  to: item.phone,
                  mediaType: tpl.mediaType || 'image',
                  mediaUrl: tpl.mediaUrl,
                  fileName: tpl.fileName || undefined,
                  caption: rendered,
                  batchId: activeBatchId,
                })
              : tpl.messageType === 'location'
                ? await sendLocation({
                    sessionId: activeSessionId,
                    to: item.phone,
                    latitude: tpl.location?.latitude,
                    longitude: tpl.location?.longitude,
                    name: tpl.location?.name,
                    address: tpl.location?.address,
                    batchId: activeBatchId,
                  })
                : await sendText({
                    sessionId: activeSessionId,
                    to: item.phone,
                    text: rendered,
                    batchId: activeBatchId,
                  });

            batch = batch || res?.batchId || activeBatchId;
            okCount += 1;
            // Status resmi dari gateway wa-api adalah 'queued'
            statusByPhone.set(item.phone, {
              status: res?.status || 'queued',
              messageId: res?.messageId,
              sentAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
            });
          } catch (err) {
            failCount += 1;
            lastError = err?.message || 'Pengiriman gagal.';
            statusByPhone.set(item.phone, { status: 'failed', error: lastError, sentAt: '-' });
          } finally {
            setBlastProgress((prev) => ({
              ...prev,
              current: prev.current + 1,
              ok: okCount,
              fail: failCount,
            }));
          }
        },
        () => isPausedRef.current || isStoppedRef.current
      );
    }

    setSending(false);

    // Update antrean lokal dengan status yang diterima gateway
    const nextQueue = recipientQueue.map((item) => {
      const result = statusByPhone.get(item.phone);
      return result ? { ...item, ...result } : item;
    });

    // Setelah seluruh target di-enqueue ke wa-api, pesan sedang diproses oleh gateway
    // Broadcast tetap in_progress (atau paused jika dijeda), bukan langsung completed.
    let finalStatus = 'in_progress';
    if (isStoppedRef.current) {
      finalStatus = 'completed';
    } else if (isPausedRef.current) {
      finalStatus = 'paused';
    } else if (failCount > 0 && okCount === 0) {
      finalStatus = 'failed';
    } else {
      finalStatus = 'in_progress';
    }

    const updated = {
      ...selectedCampaign,
      batchId: batch || resolveBatchId(selectedCampaign),
      status: finalStatus,
      sentCount: (selectedCampaign.sentCount || 0) + okCount,
      failedCount: (selectedCampaign.failedCount || 0) + failCount,
      totalRecipients: nextQueue.length,
      queue: nextQueue,
    };

    if (failCount > 0) {
      setQueueError(`${failCount} dari ${targets.length} pesan gagal diserahkan ke gateway. Terakhir: ${lastError}`);
    }

    void onCampaignUpdate?.(updated.id, {
      batchId: updated.batchId,
      status: updated.status,
      sentCount: updated.sentCount,
      failedCount: updated.failedCount,
      totalRecipients: updated.totalRecipients,
      queue: nextQueue,
    });

    setRecipientQueue(nextQueue);
    setSelectedCampaign(updated);
    setBatchId((prev) => prev || updated.batchId || '');
    if (okCount > 0) void onSessionsRefresh?.();
    void loadLiveQueue();
  };

  const mergedQueue = useMemo(() => {
    // Status live wa-api dipetakan per nomor yang sudah dinormalisasi
    // Detail halaman tabel (daftar lite) diutamakan; nomor di luar halaman
    // memakai baris summary (id, status, sesi, error) supaya filter status dan
    // tombol Retry/Start/Stop tetap benar di semua halaman.
    const liveMap = new Map();
    (batchSummary?.recipients || []).forEach((r) => {
      const key = normalizePhone(r.to);
      if (key) liveMap.set(key, r);
    });
    const pageSeen = new Set();
    queueMessages.forEach((m) => {
      const key = normalizePhone(m.to);
      if (key && !pageSeen.has(key)) {
        pageSeen.add(key);
        liveMap.set(key, m);
      }
    });

    const isCampaignStarted = selectedCampaign && (
      selectedCampaign.status === 'in_progress' ||
      selectedCampaign.status === 'paused' ||
      selectedCampaign.status === 'completed' ||
      Number(selectedCampaign.sentCount) > 0
    );

    const rawQueue = Array.isArray(selectedCampaign?.queue)
      ? selectedCampaign.queue
      : (typeof selectedCampaign?.queue === 'string'
          ? (() => { try { return JSON.parse(selectedCampaign.queue) || []; } catch { return []; } })()
          : (recipientQueue || []));
    const normalizedQueue = rawQueue.map((item, idx) => ({
      ...item,
      id: item.id || `q_${item.phone || idx}`,
    }));

    return normalizedQueue.map((item) => {
      const live = liveMap.get(normalizePhone(item.phone));

      // Diferensiasi status:
      // 1. Jika sudah diserahkan ke gateway (liveMap ada atau status lokal gateway): gunakan status gateway.
      // 2. Jika belum diserahkan ke gateway (belum di-start / draft): status 'draft' (Siap Dikirim).
      let realStatus = 'draft';
      let isEnqueuedToGateway = false;

      if (live && live.status) {
        realStatus = live.status;
        isEnqueuedToGateway = true;
      } else if (item.status && item.status !== 'pending' && item.status !== 'draft') {
        realStatus = item.status;
        isEnqueuedToGateway = true;
      } else if (isCampaignStarted && (selectedCampaign?.status === 'in_progress' || selectedCampaign?.status === 'paused')) {
        realStatus = 'pending';
        isEnqueuedToGateway = true;
      } else {
        realStatus = 'draft';
        isEnqueuedToGateway = false;
      }

      // canDelete HANYA berlaku untuk data draft lokal yang belum diserahkan ke gateway wa-api.
      // Pesan yang sudah berada di gateway wa-api terkunci (tidak bisa dihapus dari tabel lokal).
      const canDelete = !isEnqueuedToGateway && realStatus === 'draft' && !isRunning;
      const isFailed = QUEUE_FAILURE_STATUSES.includes(realStatus);
      const isCancelled = QUEUE_CANCELLED_STATUSES.includes(realStatus);
      const canRetry = (isFailed || isCancelled) && !isRunning;
      // Start/Stop satuan hanya berdasar status LIVE dari gateway dan id pesan
      // asli. Status `pending` hasil tebakan lokal (baris belum terbaca dari
      // wa-api) tidak cukup: aksinya bisa mengenai pesan yang sudah berubah.
      const liveMessageId = live?.id || null;
      const canStart = Boolean(liveMessageId && QUEUE_STARTABLE_STATUSES.includes(live?.status));
      const canCancel = Boolean(liveMessageId && QUEUE_CANCELLABLE_STATUSES.includes(live?.status));
      const mergedCustom = resolveRecipientCustom(item);

      const rawSession = live?.sessionId || item.session || selectedCampaign?.sessionUsed || 'Auto-Rotate';
      const sessionLabel = resolveSessionName(rawSession);

      return {
        id: item.id,
        name: item.name || live?.recipientName || 'Kontak',
        phone: item.phone,
        custom: mergedCustom,
        status: realStatus,
        sessionDisplay: sessionLabel,
        isEnqueuedToGateway,
        error: live?.errorDetail || live?.error || item.error || null,
        messageId: live?.id || item.messageId || null,
        liveData: isCampaignStarted ? (live || null) : null,
        canDelete,
        canRetry,
        canStart,
        canCancel,
      };
    });
  }, [selectedCampaign, recipientQueue, queueMessages, batchSummary, sending, contacts]);

  const failedItems = useMemo(() => {
    return mergedQueue.filter((i) => i.canRetry);
  }, [mergedQueue]);

  const handleRetryAllFailed = async () => {
    if (failedItems.length === 0 || isRetryingAllFailed) return;
    setIsRetryingAllFailed(true);

    try {
      for (const item of failedItems) {
        await handleRetryRecipient(item);
      }
    } finally {
      setIsRetryingAllFailed(false);
    }
  };

  const filteredUnifiedQueue = useMemo(() => {
    const needle = queueSearch.toLowerCase().trim();
    return mergedQueue.filter((item) => {
      const matchStatus = queueStatusFilter === 'all' || item.status === queueStatusFilter;
      const matchCustom = item.custom && typeof item.custom === 'object'
        ? Object.values(item.custom).some((v) => String(v).toLowerCase().includes(needle))
        : false;
      const matchSearch =
        !needle ||
        String(item.name || '').toLowerCase().includes(needle) ||
        String(item.phone || '').includes(needle) ||
        String(item.sessionDisplay || '').toLowerCase().includes(needle) ||
        String(item.liveData?.text || '').toLowerCase().includes(needle) ||
        matchCustom;
      return matchStatus && matchSearch;
    });
  }, [mergedQueue, queueStatusFilter, queueSearch]);

  // Ringkasan ini mengikuti FILTER tabel (status + pencarian), jadi angkanya
  // sengaja mewakili apa yang sedang tampil — bukan total broadcast.
  const draftCount = filteredUnifiedQueue.filter((i) => i.status === 'draft').length;
  // `queued` ikut dihitung: pesan yang tertahan di antrean gateway belum
  // terkirim, jadi tidak boleh hilang dari angka "menunggu". Sebelumnya hanya
  // `pending` yang dihitung, sehingga pesan tertahan tampil sebagai nol.
  // `pacing` sengaja TIDAK di sini: ia punya angka sendiri di header
  // ("N jeda pacing"). Memasukkannya ke sini membuat pesan yang sama dihitung
  // dua kali di ringkasan yang sama.
  const pendingCount = filteredUnifiedQueue.filter(
    (i) => QUEUE_RUNNING_STATUSES.includes(i.status) && i.status !== 'pacing',
  ).length;
  const sentCount = filteredUnifiedQueue.filter((i) => QUEUE_SUCCESS_STATUSES.includes(i.status)).length;
  const failedCount = filteredUnifiedQueue.filter((i) => QUEUE_FAILURE_STATUSES.includes(i.status)).length;
  const cancelledCount = filteredUnifiedQueue.filter((i) => QUEUE_CANCELLED_STATUSES.includes(i.status)).length;
  const activePacingCount = filteredUnifiedQueue.filter((i) => i.status === 'pacing').length;

  // Paginasi: satu halaman berisi 50 baris. Setiap kali filter atau pencarian
  // berubah, halaman dikembalikan ke awal supaya user tidak mendarat di halaman
  // kosong.
  const totalQueuePages = Math.max(1, Math.ceil(filteredUnifiedQueue.length / QUEUE_PAGE_SIZE));
  const safeQueuePage = Math.min(queuePage, totalQueuePages);

  // Halaman dijepit supaya tetap sah setelah broadcast dihapus.
  const totalCampaignPages = Math.max(1, Math.ceil(campaigns.length / campaignPerPage));
  const safeCampaignPage = Math.min(campaignPage, totalCampaignPages);
  const pagedCampaigns = campaigns.slice((safeCampaignPage - 1) * campaignPerPage, safeCampaignPage * campaignPerPage);
  const pagedQueue = useMemo(
    () => filteredUnifiedQueue.slice((safeQueuePage - 1) * QUEUE_PAGE_SIZE, safeQueuePage * QUEUE_PAGE_SIZE),
    [filteredUnifiedQueue, safeQueuePage],
  );

  useEffect(() => {
    setQueuePage(1);
  }, [queueStatusFilter, queueSearch, selectedCampaign?.id]);

  // Reset seleksi antrean HANYA jika berganti broadcast (bukan saat search berubah!)
  useEffect(() => {
    setSelectedQueueIds([]);
  }, [selectedCampaign?.id]);

  const isCampaignStarted = Boolean(
    selectedCampaign && (
      selectedCampaign.status === 'in_progress' ||
      selectedCampaign.status === 'paused' ||
      selectedCampaign.status === 'completed' ||
      Number(selectedCampaign.sentCount) > 0
    )
  );
  const canBulkDeleteQueue = !isCampaignStarted && !isRunning;

  const selectablePagedQueue = useMemo(
    () => pagedQueue.filter((i) => i.canDelete),
    [pagedQueue],
  );
  const selectablePagedKeys = useMemo(
    () => selectablePagedQueue.map((i) => i.phone || i.id),
    [selectablePagedQueue],
  );

  const isAllQueuePageSelected =
    selectablePagedKeys.length > 0 &&
    selectablePagedKeys.every((key) => selectedQueueIds.includes(key));

  const isSomeQueuePageSelected =
    selectablePagedKeys.some((key) => selectedQueueIds.includes(key)) && !isAllQueuePageSelected;

  const handleToggleSelectQueueRow = (key) => {
    setSelectedQueueIds((prev) =>
      prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]
    );
  };

  const handleToggleSelectQueuePage = () => {
    if (isAllQueuePageSelected) {
      setSelectedQueueIds((prev) => prev.filter((key) => !selectablePagedKeys.includes(key)));
    } else {
      setSelectedQueueIds((prev) => Array.from(new Set([...prev, ...selectablePagedKeys])));
    }
  };

  const handleSelectAllFilteredQueue = () => {
    const filterableDeletableKeys = filteredUnifiedQueue
      .filter((i) => i.canDelete)
      .map((i) => i.phone || i.id);
    setSelectedQueueIds((prev) => Array.from(new Set([...prev, ...filterableDeletableKeys])));
  };

  const handleExecuteBulkDeleteQueue = () => {
    if (selectedQueueIds.length === 0) return;

    const nextQueue = recipientQueue.filter((item) => {
      const phone = String(item.phone || '').trim();
      const id = item.id ? String(item.id).trim() : null;
      const prefixedPhone = phone ? `q_${phone}` : null;

      const isMatch = selectedQueueIds.some((sel) => {
        const s = String(sel).trim();
        return s === phone || s === id || s === prefixedPhone || (id && s === `q_${id}`);
      });

      return !isMatch;
    });

    persistQueue(nextQueue);
    setSelectedQueueIds([]);
    setIsBulkDeleteQueueOpen(false);
  };

  const pagePhones = useMemo(
    () => pagedQueue.map((item) => item.phone).filter(Boolean),
    [pagedQueue],
  );

  const pagePhonesKey = useMemo(() => pagePhones.join(','), [pagePhones]);

  // Rata-rata jeda jitter riil yang dicatat backend saat status `pacing`.
  const avgPacingSec = useMemo(() => {
    const withDelay = queueMessages.filter((m) => Number(m.jitterDelayMs) > 0);
    if (withDelay.length === 0) return 0;
    const total = withDelay.reduce((acc, m) => acc + Number(m.jitterDelayMs), 0);
    return total / withDelay.length / 1000;
  }, [queueMessages]);

  // Hitung mundur jeda pacing per detik. Jam acuan = jam server (selisihnya
  // dari `serverNow` daftar pesan), supaya jam browser yang meleset tidak
  // membuat hitungan salah. Detak hanya berjalan bila ada pesan yang pacing.
  const serverOffsetRef = useRef(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const adaPacing = queueMessages.some((m) => m.status === 'pacing' && m.pacingSince);
  useEffect(() => {
    if (subView !== 'queue' || !adaPacing) return undefined;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [subView, adaPacing]);
  const sekarangServer = nowTick + serverOffsetRef.current;

  // ---------------- Live queue dari wa-api (batch yang sudah dikirim) ----------------
  // Guard ref agar tidak terjadi request ganda / loop rate limit
  const inFlightRef = useRef(false);
  const backoffUntilRef = useRef(0);

  const loadLiveQueue = useCallback(async () => {
    if (inFlightRef.current) return;
    if (Date.now() < backoffUntilRef.current) return;

    const campBatchId = resolveBatchId(selectedCampaign);
    const isCampActiveOrStarted = selectedCampaign && (
      selectedCampaign.status === 'in_progress' ||
      selectedCampaign.status === 'paused' ||
      selectedCampaign.status === 'completed' ||
      Number(selectedCampaign.sentCount) > 0 ||
      Number(selectedCampaign.failedCount) > 0
    );

    // Proteksi isolasi: broadcast baru / idle yang belum pernah di-start tidak boleh query wa-api
    // agar riwayat pesan nomor telepon dari broadcast terdahulu tidak bocor ke broadcast baru!
    if (!campBatchId || !isCampActiveOrStarted) {
      setQueueMessages([]);
      setQueueTotal(0);
      setBatchSummary(null);
      setLoadingQueue(false);
      return;
    }

    inFlightRef.current = true;
    setLoadingQueue(true);
    try {
      // Dua permintaan per siklus, berapa pun jumlah penerimanya:
      // - summary: status seluruh penerima + status jeda batch (dari SQL);
      // - daftar lite: detail baris di halaman tabel (jeda pacing, waktu status).
      const [summary, msgRes] = await Promise.all([
        fetchBatchSummary(campBatchId),
        pagePhones.length > 0
          ? fetchMessages('all', {
              limit: QUEUE_PAGE_SIZE,
              batchId: campBatchId,
              phones: pagePhones,
              lite: true,
            })
          : Promise.resolve([]),
      ]);

      const messages = Array.isArray(msgRes) ? msgRes : (msgRes?.messages || []);
      setQueueMessages(messages);
      if (typeof msgRes?.serverNow === 'number') {
        serverOffsetRef.current = msgRes.serverNow - Date.now();
      }
      setQueueTotal(typeof summary?.total === 'number' ? summary.total : messages.length);
      setBatchSummary(summary || null);
      setQueueError(
        summary?.truncated
          ? `Broadcast ini punya ${summary.total} pesan; status per nomor hanya dibaca untuk ${summary.recipients?.length || 0} pertama.`
          : ''
      );

      // Sinkronkan status riil SELURUH penerima (bukan hanya halaman tabel) ke data broadcast.
      // Aturannya sama dengan halaman list (lib/sinkronBroadcast.js).
      if (selectedCampaign && summary) {
        const { patch } = hitungSinkron(selectedCampaign, summary, { sending });
        if (patch) {
          setSelectedCampaign((prev) => (prev ? { ...prev, ...patch } : prev));
          void onCampaignUpdate?.(selectedCampaign.id, patch);
        }
      }

      const batchStatus = summary;
      if (batchStatus && typeof batchStatus.isPaused === 'boolean') {
        setQueuePaused(batchStatus.isPaused);
        if (batchStatus.isPaused && selectedCampaign && selectedCampaign.status !== 'paused') {
          setSelectedCampaign((prev) => (prev ? { ...prev, status: 'paused' } : prev));
          void onCampaignUpdate?.(selectedCampaign.id, { status: 'paused' });
        }
      }
    } catch (err) {
      const msg = String(err?.message || '');
      if (msg.includes('429') || msg.includes('rate limit') || msg.includes('melebihi batas')) {
        backoffUntilRef.current = Date.now() + 15000;
        setQueueError('Menyesuaikan ritme monitoring gateway (rate limit backoff 15 detik)...');
      } else {
        setQueueError(msg || 'Gagal mengambil antrean dari wa-api.');
      }
    } finally {
      inFlightRef.current = false;
      setLoadingQueue(false);
    }
  }, [
    pagePhonesKey,
    sending,
    selectedCampaign?.batchId,
    selectedCampaign?.id,
    selectedCampaign?.status,
    selectedCampaign?.sentCount,
    selectedCampaign?.failedCount,
  ]);

  const loadLiveQueueRef = useRef(loadLiveQueue);
  loadLiveQueueRef.current = loadLiveQueue;

  // Polling dipercepat selama ada pesan di halaman ini yang sedang jeda atau
  // dikirim, supaya pergantian status terlihat tak lama setelah hitung mundur habis.
  const adaBerjalan = queueMessages.some((m) => m.status === 'pacing' || m.status === 'sending');

  // Broadcast selesai: wa-api melaporkan tidak ada lagi pesan queued/pending/
  // pacing/sending di batch ini (summary milik batch yang sedang dibuka, bukan
  // sisa broadcast sebelumnya). Polling berhenti; status dikirim/dibaca yang
  // masih bisa berubah diambil lewat tombol Refresh Status. Retry, Start, atau
  // Kirim Sisa Target membuat `done` kembali false sehingga polling hidup lagi.
  const antreanSelesai = Boolean(
    selectedCampaign?.status === 'completed' &&
      !sending &&
      batchSummary?.done === true &&
      batchSummary?.batchId === resolveBatchId(selectedCampaign)
  );
  // Selama dijeda status hampir tidak berubah, jadi cukup tiap 15 detik.
  const antreanDijeda = Boolean(queuePaused || selectedCampaign?.status === 'paused');
  const jedaPollingMs = antreanSelesai ? null : adaBerjalan ? 2500 : antreanDijeda ? 15000 : 5000;

  // Muat sekali saat antrean dibuka, broadcast berganti, atau halaman tabel berganti,
  // termasuk untuk broadcast yang sudah selesai.
  useEffect(() => {
    if (subView !== 'queue') return;
    void loadLiveQueueRef.current();
  }, [subView, selectedCampaign?.id, pagePhonesKey]);

  useEffect(() => {
    if (subView !== 'queue' || jedaPollingMs === null) return undefined;
    const timer = setInterval(() => {
      void loadLiveQueueRef.current();
    }, jedaPollingMs);
    return () => clearInterval(timer);
  }, [subView, selectedCampaign?.id, pagePhonesKey, jedaPollingMs]);

  // Jeda/Lanjutkan antrean berbasis batchId broadcast agar tidak membekukan sesi secara global
  const handleTogglePause = async () => {
    const isCurrentlyPaused = Boolean(queuePaused || selectedCampaign?.status === 'paused');
    const next = !isCurrentlyPaused;
    isPausedRef.current = next;
    setQueuePaused(next);
    setQueueError('');

    if (selectedCampaign) {
      const nextStatus = next ? 'paused' : 'in_progress';
      setSelectedCampaign((prev) => (prev ? { ...prev, status: nextStatus } : prev));
      void onCampaignUpdate?.(selectedCampaign.id, { status: nextStatus });
    }

    try {
      const campBatchId = resolveBatchId(selectedCampaign);
      if (campBatchId) {
        if (next) await pauseBatch(campBatchId, `Broadcast "${selectedCampaign.name}" dijeda`);
        else await resumeBatch(campBatchId);
      } else {
        // Fallback per sesi hanya jika batchId belum terbentuk
        const fromQueue = queueMessages.map((m) => m.sessionId).filter(Boolean);
        const fromSessions = (sessions || [])
          .filter((s) => s.status === 'connected' || s.status === 'open')
          .map((s) => s.id);
        const sessionIds = Array.from(new Set(fromQueue.length > 0 ? fromQueue : fromSessions));
        for (const sid of sessionIds) {
          if (next) await pauseQueue(sid);
          else await resumeQueue(sid);
        }
      }
      await loadLiveQueue();

      // Jika dilanjutkan (resume), gateway wa-api sudah memegang antrean batch dan worker akan
      // otomatis melanjutkan pengiriman pesan pending yang ada tanpa perlu re-dispatch gelombang baru.
      // Hanya dispatch jika broadcast belum pernah memiliki batch di gateway sama sekali.
      // Sengaja baca kolom MENTAH: broadcast tanpa batchId = belum pernah masuk gateway.
      if (!next && selectedCampaign && !selectedCampaign.batchId) {
        const remainingTargets = recipientQueue.filter((item) => !item.status || item.status === 'draft');
        if (remainingTargets.length > 0 && !sending) {
          void handleStartBlast();
        }
      }
    } catch (err) {
      isPausedRef.current = !next;
      setQueuePaused(!next);
      setQueueError(err?.message || 'Gagal mengubah status antrean di wa-api.');
    }
  };

  // Handler Hentikan (Stop) Antrean - hanya batalkan batch broadcast terpilih
  const handleStopBlast = async () => {
    if (!selectedCampaign) return;
    isStoppedRef.current = true;
    isPausedRef.current = false;
    setSending(false);
    setQueuePaused(false);

    const campBatchId = resolveBatchId(selectedCampaign);

    try {
      if (campBatchId) {
        const reason = `Broadcast "${selectedCampaign.name}" dihentikan oleh pengguna`;
        // Bersihkan hanya antrean yang berasosiasi dengan batchId broadcast ini!
        try {
          await clearBatch(campBatchId, reason);
        } catch {}
        const leftover = await cancelBatchLeftovers(campBatchId, reason);
        if (leftover.failed > 0) {
          setQueueError(
            `${leftover.failed} pesan tidak bisa dihentikan (kemungkinan sudah sedang dikirim). Periksa status di tabel.`
          );
        }
      } else {
        // Fallback: jika belum ada batchId, bersihkan per sesi pengirim
        const fromQueue = queueMessages.map((m) => m.sessionId).filter(Boolean);
        const fromSessions = (sessions || [])
          .filter((s) => s.status === 'connected' || s.status === 'open')
          .map((s) => s.id);
        const sessionIds = Array.from(new Set(fromQueue.length > 0 ? fromQueue : fromSessions));
        if (sessionIds.length > 0) {
          for (const sid of sessionIds) {
            try {
              await clearQueue(sid, `Broadcast "${selectedCampaign.name}" dihentikan oleh pengguna`);
            } catch {}
          }
        }
      }

      const updated = {
        ...selectedCampaign,
        status: 'completed',
      };
      setSelectedCampaign(updated);
      void onCampaignUpdate?.(selectedCampaign.id, { status: 'completed' });
      await loadLiveQueue();
    } catch (err) {
      setQueueError(err?.message || 'Gagal menghentikan antrean di wa-api.');
    }
  };

  const handleConfirmCancelQueue = async () => {
    setIsCancellingQueue(true);
    try {
      await handleStopBlast();
      setIsCancelConfirmOpen(false);
    } finally {
      setIsCancellingQueue(false);
    }
  };

  const liveQueued = filteredUnifiedQueue.filter((m) => QUEUE_RUNNING_STATUSES.includes(m.status)).length;

  // Status jeda antrean: prioritas tunggal pada batchId broadcast yang aktif (Item #3)
  const campBatchId = resolveBatchId(selectedCampaign);
  const monitorSessionId = activeSessionId !== 'auto'
    ? activeSessionId
    : sessions?.find((s) => s.status === 'connected')?.id;

  const loadQueueStatus = useCallback(async () => {
    // 1. Status batch (kalau broadcast ini punya batchId di gateway).
    //    Dulu blok ini `return` lebih awal, sehingga status per-sesi di langkah
    //    2 tidak pernah dibaca untuk broadcast yang punya batchId — praktis
    //    semua broadcast nyata.
    let resolvedByBatch = false;
    if (campBatchId) {
      try {
        const batchRes = await fetchBatchStatus(campBatchId);
        if (batchRes && typeof batchRes.isPaused === 'boolean') {
          setQueuePaused(batchRes.isPaused);
          resolvedByBatch = true;
          // Sinkronkan status broadcast bila berbeda
          if (batchRes.isPaused && selectedCampaign?.status === 'in_progress') {
            setSelectedCampaign((prev) => (prev ? { ...prev, status: 'paused' } : prev));
          } else if (!batchRes.isPaused && selectedCampaign?.status === 'paused' && batchRes.activeCount > 0) {
            setSelectedCampaign((prev) => (prev ? { ...prev, status: 'in_progress' } : prev));
          }
        }
      } catch {
        // Fallback jika batch belum terdaftar di gateway
      }
    }

    // 2. Status per-sesi. Dijalankan juga saat batch berhasil dibaca, karena
    //    jeda bisa dipasang di level sesi (mis. timelock, rate limit) dan itu
    //    tidak terlihat dari status batch.
    if (!monitorSessionId) {
      if (!resolvedByBatch) setQueuePaused(false);
      setKoneksiTertahan(null);
      return;
    }
    try {
      const res = await fetchQueueStatus(monitorSessionId);
      setKoneksiTertahan(
        res?.tertahanKoneksi && res?.koneksi
          ? { sessionId: monitorSessionId, koneksi: res.koneksi, menunggu: (res.pendingCount ?? 0) + (res.priorityPendingCount ?? 0) }
          : null
      );
      const sessionPaused = Boolean(res?.isPaused);
      if (sessionPaused) {
        // Jeda level sesi ditampilkan lewat banner sendiri. `queuePaused` hanya
        // diisi dari sini bila status batch tidak terbaca: tombol Jeda/Lanjutkan
        // di header bekerja pada batch, jadi menyamakannya dengan jeda sesi
        // membuat "Lanjutkan Antrean" tidak berpengaruh apa pun.
        if (!resolvedByBatch) setQueuePaused(true);
        setSessionPauseInfo({
          reason: res?.pauseReason,
          // true = dijeda dengan "Jeda Semua" di Live Monitor wa-api: balasan
          // chatbot/inbox (antrean prioritas) ikut tertahan.
          pauseAll: Boolean(res?.pauseAll),
          // 'manual' (operator) | 'guard' (anti-ban). Hanya jeda manual yang
          // ditawarkan untuk dilanjutkan dari sini.
          pauseSource: res?.pauseSource ?? null,
          // true = jeda jam kirim: hanya pesan ber-batch (broadcast) yang
          // ditahan; pesan satuan tetap jalan.
          pauseBatchOnly: Boolean(res?.pauseBatchOnly),
          sessionId: monitorSessionId,
          pendingCount: res?.pendingCount ?? 0,
          byStatus: res?.byStatus,
          totalMessages: res?.totalMessages,
        });
      } else if (!resolvedByBatch) {
        setQueuePaused(false);
        setSessionPauseInfo(null);
      } else {
        setSessionPauseInfo(null);
      }
    } catch {
      // status jeda hanya informasi; kegagalan tidak perlu mengganggu UI
    }
  }, [campBatchId, selectedCampaign?.status, monitorSessionId]);

  loadQueueStatusRef.current = loadQueueStatus;

  useEffect(() => {
    void loadQueueStatus();
  }, [loadQueueStatus]);

  const handleReconnectSession = async (sid) => {
    if (!sid || menyambungUlang) return;
    setMenyambungUlang(sid);
    try {
      await reconnectSession(sid);
      setQueueNotice('Menyambung ulang sesi. Antrean broadcast lanjut sendiri setelah tersambung.');
    } catch (err) {
      setQueueError(`Gagal menyambung ulang sesi: ${err?.message || 'Error'}`);
    } finally {
      setMenyambungUlang(null);
    }
  };

  /**
   * Sesi pengirim yang putus dan masih memegang pesan. Untuk broadcast yang
   * sedang dibuka, sumbernya ringkasan batch (`sesiTertahan`): broadcast
   * Auto-Rotate tersebar di beberapa sesi, jadi status satu sesi saja tidak
   * cukup. Status sesi terpilih ditambahkan bila belum ada di daftar.
   */
  const daftarTertahan = useMemo(() => {
    const dariBatch = Array.isArray(batchSummary?.sesiTertahan)
      ? batchSummary.sesiTertahan.map((x) => ({ ...x, batchId: campBatchId || null }))
      : [];
    if (koneksiTertahan && !dariBatch.some((x) => x.sessionId === koneksiTertahan.sessionId)) {
      dariBatch.push({ ...koneksiTertahan, batchId: null });
    }
    return dariBatch;
  }, [batchSummary, koneksiTertahan, campBatchId]);

  const handlePindahkanSekarang = async () => {
    if (!pindahForm?.tujuan || memindah) return;
    setMemindah(true);
    try {
      const res = await moveQueue(pindahForm.sessionId, pindahForm.tujuan, pindahForm.batchId || undefined);
      const tujuan = Object.entries(res?.perTujuan || {})
        .map(([id, n]) => `${resolveSessionName(id) || id} (${n})`)
        .join(', ');
      if ((res?.dipindah ?? 0) > 0) {
        setQueueNotice(
          `${res.dipindah} pesan dipindah ke ${tujuan}.` +
            (res.tetap ? ` ${res.tetap} pesan tetap menunggu: ${res.catatan || 'tidak ada sesi sehat'}.` : '')
        );
      } else {
        setQueueNotice(res?.catatan ? `Tidak ada pesan yang dipindah: ${res.catatan}.` : 'Tidak ada pesan yang bisa dipindah.');
      }
      setPindahForm(null);
      void loadQueueStatusRef.current?.();
    } catch (err) {
      setQueueError(`Gagal memindahkan antrean: ${err?.message || 'Error'}`);
    } finally {
      setMemindah(false);
    }
  };

  /** Tautan ke panel wa-api yang langsung membuka alur scan ulang QR sesi ini. */
  const tautanScanUlang = (sid) => {
    try {
      const url = new URL(resolveWaPanelUrl());
      url.searchParams.set('scanUlang', sid);
      return url.toString();
    } catch {
      return resolveWaPanelUrl();
    }
  };

  /**
   * Lanjutkan jeda level sesi. Hanya ditawarkan untuk jeda manual
   * (`pauseSource === 'manual'`): jeda dari guard anti-ban sengaja tidak bisa
   * dibuka dari dashboard supaya nomor tidak dipaksa mengirim saat berisiko.
   */
  const [resumingSession, setResumingSession] = useState(false);
  const handleResumeSession = async () => {
    const sid = sessionPauseInfo?.sessionId;
    if (!sid || sessionPauseInfo?.pauseSource !== 'manual') return;
    setResumingSession(true);
    try {
      await resumeQueue(sid);
      setSessionPauseInfo(null);
      await loadQueueStatus();
      await loadLiveQueue();
    } catch (err) {
      setQueueError(`Gagal melanjutkan sesi: ${err?.message || 'Error'}`);
    } finally {
      setResumingSession(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-view Tab Selector Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface  p-4 rounded-lg border border-line border-line ">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-base font-bold text-ink dark:text-white">
              {subView === 'campaigns' ? 'Blast Engine & Broadcast' : `Antrean Broadcast: ${selectedCampaign?.name || 'Semua Broadcast'}`}
            </h1>
            <Badge variant="outline" className="text-[10px]">
              {subView === 'campaigns'
                ? `${campaigns.length} Broadcast`
                : `${filteredUnifiedQueue.length} Target · ${
                    selectedCampaign?.status === 'completed'
                      ? 'Selesai'
                      : isRunning
                      ? `${pendingCount + activePacingCount} Berjalan`
                      : selectedCampaign?.status === 'in_progress'
                      ? 'Diproses Gateway'
                      : `${draftCount} Siap Kirim`
                  }`}
            </Badge>
          </div>
          <p className="text-xs text-ink-muted text-ink-muted mt-0.5">
            {subView === 'campaigns'
              ? 'Kelola tugas broadcast WhatsApp dengan opsi nomor spesifik atau auto-rotate pool.'
              : 'Tambah nomor target, jalankan blast, lalu pantau status riil dari antrean wa-api.'}
          </p>
        </div>

        {/* View Toggle Tabs */}
        <div className="flex items-center gap-2">
          {subView === 'queue' ? (
            <>
              <Button
                onClick={() => setSubView('campaigns')}
                variant="outline"
                size="sm"
                className="text-xs"
              >
                <ChevronLeft className="w-3.5 h-3.5 mr-1" />
                <span>Daftar Broadcast</span>
              </Button>
              {selectedCampaign && (
                <Button
                  onClick={() => void handleExportBroadcast(selectedCampaign)}
                  disabled={Boolean(exportState && !exportState.selesai)}
                  variant="outline"
                  size="sm"
                  className="text-xs"
                  title="Unduh laporan lengkap antrean broadcast ini (XLSX)"
                  aria-live="polite"
                >
                  <FileSpreadsheet className={`w-3.5 h-3.5 mr-1 text-leaf ${exportState && !exportState.selesai ? 'animate-pulse' : ''}`} />
                  <span>{exportState?.id === selectedCampaign.id ? exportState.teks : 'Export XLSX'}</span>
                </Button>
              )}
              {selectedCampaign && (liveQueued > 0 || isRunning || draftCount > 0) && (
                <Button
                  onClick={() => setIsCancelConfirmOpen(true)}
                  disabled={isCancellingQueue}
                  variant="outline"
                  size="sm"
                  className="text-xs border-clay-line text-clay text-clay hover:bg-clay-wash dark:hover:bg-rose-950/30"
                >
                  <XCircle className="w-3.5 h-3.5 mr-1" />
                  <span>Batalkan Sisa Antrean</span>
                </Button>
              )}
              {failedItems.length > 0 && (
                <Button
                  onClick={handleRetryAllFailed}
                  disabled={isRetryingAllFailed}
                  variant="outline"
                  size="sm"
                  className="text-xs border-honey-line text-honey text-honey hover:bg-honey-wash dark:hover:bg-amber-950/30"
                >
                  <RotateCcw className={`w-3.5 h-3.5 mr-1 ${isRetryingAllFailed ? 'animate-spin' : ''}`} />
                  <span>Retry Semua Gagal ({failedItems.length})</span>
                </Button>
              )}
              <Button
                onClick={handleOpenAddRecipientModal}
                disabled={sending || selectedCampaign?.status === 'in_progress'}
                variant="default"
                size="sm"
                className="text-xs disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5 mr-1" />
                <span>Tambah Nomor Antrean</span>
              </Button>
            </>
          ) : (
            <>
              {sinkronList.berjalan && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted" role="status" aria-live="polite">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  Menyinkronkan… ({sinkronList.selesai}/{sinkronList.total})
                </span>
              )}
              <Button
                onClick={() => void handleSinkronManual()}
                disabled={sinkronList.berjalan}
                variant="outline"
                size="sm"
                className="text-xs"
                title="Muat ulang daftar dan cocokkan status broadcast berjalan dengan wa-api"
              >
                <RefreshCw className={`w-3.5 h-3.5 mr-1 ${sinkronList.berjalan ? 'animate-spin' : ''}`} />
                <span>Sinkronkan</span>
              </Button>
              <Button
                onClick={() => {
                  setEditingCampaign(null);
                  setCampaignName('');
                  setSelectedGroups([]);
                  setSelectedTemplate(templates[0]?.id || '');
                  setSelectedSessionId('auto_rotate');
                  setCampaignOptIn(false);
                  setWizBypass(null);
                  setFormError('');
                  setWizardStep(1);
                  setIsWizardOpen(true);
                }}
                variant="default"
                size="sm"
                className="text-xs"
              >
                <Plus className="w-3.5 h-3.5 mr-1" />
                <span>Buat Broadcast Baru</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* TAMPILAN 1: DAFTAR BROADCAST (SUBVIEW = 'campaigns') */}
      {subView === 'campaigns' && interruptedCampaigns.length > 0 && (
        <div className="mb-4 p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <div>
              <span className="font-semibold text-ink">
                Ada {interruptedCampaigns.length} broadcast terhenti sebelum tuntas:
              </span>{' '}
              <span className="text-ink-muted">
                {interruptedCampaigns.map((c) => `"${c.name}"`).join(', ')} memiliki target yang belum diserahkan ke gateway.
              </span>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => handleOpenQueueView(interruptedCampaigns[0])}
            className="text-xs h-7 bg-amber-600 hover:bg-amber-700 text-white shrink-0 self-start sm:self-auto"
          >
            <span>Buka Antrean & Lanjutkan</span>
          </Button>
        </div>
      )}

      {subView === 'campaigns' && (
        <div className="bg-surface  rounded-lg border border-line border-line overflow-hidden ">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-ink-soft text-ink-soft min-w-[750px]">
              <thead className="bg-shell bg-surface text-ink-soft text-ink-muted uppercase text-[10px] tracking-wider font-semibold border-b border-line border-line">
                <tr>
                  <th className="py-2.5 px-4">Nama Broadcast</th>
                  <th className="py-2.5 px-4">Segmen Audiens</th>
                  <th className="py-2.5 px-4">Template Pesan</th>
                  <th className="py-2.5 px-4">Sesi WhatsApp</th>
                  <th className="py-2.5 px-4">Status & Progres</th>
                  <th className="py-2.5 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pagedCampaigns.map((camp) => (
                  <tr key={camp.id} className="hover:bg-surface-alt/60 transition-colors">
                    <td className="py-3 px-4 font-semibold text-ink text-ink">
                      <div className="flex items-center gap-1.5">
                        <span>{camp.name}</span>
                        {camp.optIn && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold bg-brand-wash text-brand-deep border border-brand-line" title="Ditandai: penerima sudah mengenal nomor pengirim (kuota penerima baru dilonggarkan sesuai setelan sesi)">
                            Penerima mengenal
                          </span>
                        )}
                        {sinkronList.hasil[camp.id]?.status === 'perlu_dicek' && (
                          <span
                            className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold bg-honey-wash text-honey-deep border border-honey-line"
                            title={`${sinkronList.hasil[camp.id].alasan}. Status tidak diubah otomatis; buka detail untuk memeriksa.`}
                          >
                            Perlu dicek
                          </span>
                        )}
                        {sinkronList.hasil[camp.id]?.status === 'gagal' && (
                          <span
                            className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold bg-surface-sunken text-ink-muted border border-line"
                            title={`Gagal sinkron: ${sinkronList.hasil[camp.id].alasan}`}
                          >
                            Gagal sinkron
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-ink-faint font-mono mt-0.5">{camp.createdAt}</div>
                    </td>
                    <td className="py-3 px-4">
                      <Badge variant="secondary" className="text-[10px]">
                        {camp.groupName}
                      </Badge>
                    </td>
                    <td className="py-3 px-4 text-ink font-medium">
                      {camp.messageSource === 'manual' || camp.templateTitle === 'Teks Manual' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-brand font-semibold">
                          <Type className="w-3.5 h-3.5" />
                          <span>Teks Manual</span>
                        </span>
                      ) : (
                        <span>{camp.templateTitle || '-'}</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-leaf-deep text-brand-soft font-medium">
                        <Smartphone className="w-3 h-3 text-ink-faint" />
                        <span>{resolveSessionName(camp.sessionUsed)}</span>
                      </span>
                    </td>
                    <td className="py-3 px-4 w-56">
                      {(() => {
                        const stats = getCampaignStats(camp);
                        return (
                          <div className="space-y-1.5">
                            {/* Baris Atas: Badge Status & Rasio Ringkas */}
                            <div className="flex items-center justify-between gap-2 text-[10px]">
                              {stats.derivedStatus === 'in_progress' ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-brand-deep">
                                  <span className="w-1.5 h-1.5 rounded-full bg-brand animate-pulse" />
                                  <span>Berjalan</span>
                                </span>
                              ) : stats.derivedStatus === 'paused' ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-honey text-honey">
                                  <span className="w-1.5 h-1.5 rounded-full bg-honey" />
                                  <span>Dijeda</span>
                                </span>
                              ) : stats.derivedStatus === 'completed' ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-brand-deep">
                                  <CheckCircle2 className="w-3 h-3 text-brand" />
                                  <span>Selesai</span>
                                </span>
                              ) : stats.derivedStatus === 'failed' ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-clay text-clay">
                                  <AlertCircle className="w-3 h-3 text-rose-500" />
                                  <span>Gagal</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 font-semibold text-ink-muted text-ink-muted">
                                  <span className="w-1.5 h-1.5 rounded-full bg-line-strong" />
                                  <span>Siap Mulai</span>
                                </span>
                              )}

                              <span className="font-mono text-ink-muted text-ink-muted">
                                {stats.successCount + stats.failedCount} / {stats.total}
                              </span>
                            </div>

                            {/* Baris Tengah: Multi-Segment Stacked Progress Bar */}
                            <div className="h-2.5 w-full rounded-full bg-surface-sunken border border-line-strong/40 overflow-hidden flex">
                              {stats.successPct > 0 && (
                                <div
                                  style={{ width: `${stats.successPct}%` }}
                                  className="h-full bg-leaf transition-all duration-300"
                                  title={`${stats.successCount} Berhasil`}
                                />
                              )}
                              {stats.failedPct > 0 && (
                                <div
                                  style={{ width: `${stats.failedPct}%` }}
                                  className="h-full bg-clay transition-all duration-300"
                                  title={`${stats.failedCount} Gagal`}
                                />
                              )}
                              {stats.inFlightPct > 0 && (
                                <div
                                  style={{ width: `${stats.inFlightPct}%` }}
                                  className="h-full bg-honey animate-pulse transition-all duration-300"
                                  title={`${stats.inFlightCount} Sedang Diproses`}
                                />
                              )}
                            </div>

                            {/* Baris Bawah: Breakdown Angka Berhasil & Gagal */}
                            <div className="flex items-center gap-2 text-[10px] flex-wrap font-medium">
                              <span className="text-leaf-deep inline-flex items-center gap-1 font-semibold">
                                <Check className="w-3 h-3 text-leaf" />
                                <span>{stats.successCount} berhasil</span>
                              </span>
                              {stats.failedCount > 0 && (
                                <span className="text-clay inline-flex items-center gap-1">
                                  <X className="w-3 h-3 text-clay" />
                                  <span>{stats.failedCount} gagal</span>
                                </span>
                              )}
                              {stats.inFlightCount > 0 && (
                                <span className="text-honey inline-flex items-center gap-1">
                                  <Clock className="w-3 h-3 text-honey animate-spin" />
                                  <span>{stats.inFlightCount} proses</span>
                                </span>
                              )}
                              {stats.draftCount > 0 && stats.derivedStatus === 'idle' && (
                                <span className="text-ink-faint text-ink-faint">
                                  {stats.draftCount} siap
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {camp.status !== 'completed' && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={(e) => handleOpenEditCampaign(camp, e)}
                            className="text-xs h-7 text-ink-muted hover:text-ink dark:hover:text-white"
                            title="Edit informasi broadcast"
                          >
                            <Edit2 className="w-3 h-3 mr-1 text-ink-faint" />
                            <span>Edit</span>
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleExportBroadcast(camp)}
                          disabled={Boolean(exportState && !exportState.selesai)}
                          className="text-xs h-7 text-ink-muted hover:text-ink"
                          title="Unduh laporan lengkap antrean broadcast ini (XLSX)"
                          aria-label={`Export XLSX ${camp.name}`}
                        >
                          <FileSpreadsheet className={`w-3 h-3 mr-1 text-leaf ${exportState?.id === camp.id && !exportState.selesai ? 'animate-pulse' : ''}`} />
                          <span>{exportState?.id === camp.id ? exportState.teks : 'Export'}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleOpenQueueView(camp)}
                          className="text-xs h-7"
                        >
                          <ListOrdered className="w-3 h-3 mr-1 text-brand-deep" />
                          <span>Buka Antrean</span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {campaigns.length > 0 && (
            <div className="px-4 py-3 bg-surface-sunken border-t border-line flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-ink-muted">
              <div className="flex items-center gap-3">
                <span>
                  Menampilkan{' '}
                  <strong className="text-ink font-mono font-semibold">{(safeCampaignPage - 1) * campaignPerPage + 1}</strong>
                  {' '}-{' '}
                  <strong className="text-ink font-mono font-semibold">
                    {Math.min(safeCampaignPage * campaignPerPage, campaigns.length)}
                  </strong>{' '}
                  dari <strong className="text-ink font-mono font-semibold">{campaigns.length}</strong> broadcast
                </span>
                <select
                  value={campaignPerPage}
                  onChange={(e) => {
                    setCampaignPerPage(Number(e.target.value));
                    setCampaignPage(1);
                  }}
                  className="h-7 px-2 text-[11px] font-mono rounded bg-surface border border-line text-ink cursor-pointer focus:outline-none focus:border-brand"
                  aria-label="Jumlah broadcast per halaman"
                >
                  <option value={10}>10 / hal</option>
                  <option value={20}>20 / hal</option>
                  <option value={50}>50 / hal</option>
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeCampaignPage <= 1}
                  onClick={() => setCampaignPage(Math.max(1, safeCampaignPage - 1))}
                  className="h-7 px-2.5 rounded bg-surface border border-line text-ink hover:bg-surface-alt transition disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 font-medium text-xs cursor-pointer select-none"
                  aria-label="Halaman sebelumnya"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <span className="px-2 font-mono text-ink-soft text-xs font-semibold">
                  {safeCampaignPage} / {totalCampaignPages}
                </span>
                <button
                  type="button"
                  disabled={safeCampaignPage >= totalCampaignPages}
                  onClick={() => setCampaignPage(Math.min(totalCampaignPages, safeCampaignPage + 1))}
                  className="h-7 px-2.5 rounded bg-surface border border-line text-ink hover:bg-surface-alt transition disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 font-medium text-xs cursor-pointer select-none"
                  aria-label="Halaman berikutnya"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAMPILAN 2: SUB-HALAMAN ANTREAN PESAN (SUBVIEW = 'queue') */}
      {subView === 'queue' && (
        <div className="space-y-3">
          {/* Card Kontrol Terpadu Broadcast & Anti-Ban (UI/UX Clean) */}
          {selectedCampaign && (
            <div className="bg-surface rounded-xl border border-line p-3.5 sm:p-4 space-y-3 shadow-xs">
              {/* Baris 1: Header Broadcast, Status & Aksi Utama */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      sending
                        ? 'bg-amber-500 animate-pulse'
                        : queuePaused || selectedCampaign.status === 'paused'
                        ? 'bg-amber-500'
                        : selectedCampaign.status === 'in_progress'
                        ? 'bg-brand animate-pulse'
                        : selectedCampaign.status === 'completed'
                        ? 'bg-emerald-500'
                        : 'bg-slate-400'
                    }`}
                  />
                  <span className="font-semibold text-sm text-ink">{selectedCampaign.name}</span>
                  {/* Sengaja mentah: 'draft lokal' hanya benar bila batchId belum pernah ada. */}
                  {selectedCampaign.batchId ? (
                    <span className="font-mono text-[11px] text-ink-muted bg-surface-alt px-2 py-0.5 rounded border border-line/60">
                      {selectedCampaign.batchId}
                    </span>
                  ) : (
                    <span className="text-[11px] text-ink-muted bg-surface-alt px-2 py-0.5 rounded border border-line/60">
                      draft lokal
                    </span>
                  )}
                  <Badge
                    variant={
                      selectedCampaign.status === 'in_progress'
                        ? 'default'
                        : selectedCampaign.status === 'completed'
                        ? 'outline'
                        : 'secondary'
                    }
                    className={`text-[10px] font-medium ${
                      selectedCampaign.status === 'completed'
                        ? 'border-emerald-500/30 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                        : ''
                    }`}
                  >
                    {sending
                      ? `Menyerahkan (${blastProgress.current}/${blastProgress.total})...`
                      : selectedCampaign.status === 'in_progress' && sessionPauseInfo?.pauseBatchOnly
                      ? 'Menunggu jam kirim'
                      : selectedCampaign.status === 'in_progress' && sessionPauseInfo
                      ? 'Sesi dijeda'
                      : selectedCampaign.status === 'in_progress'
                      ? 'Berjalan di Gateway'
                      : selectedCampaign.status === 'paused' || queuePaused
                      ? 'Dijeda'
                      : selectedCampaign.status === 'completed'
                      ? 'Selesai'
                      : 'Siap Mulai'}
                  </Badge>
                  {avgPacingSec > 0 && (
                    <Badge variant="outline" className="text-[10px] border-line font-mono text-ink-muted inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 opacity-70" />
                      <span>Jeda {avgPacingSec.toFixed(1)}s</span>
                    </Badge>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={sending || selectedCampaign?.status === 'in_progress' || selectedCampaign?.status === 'paused'}
                    onClick={handleLoadSegmentContacts}
                    className="h-8 text-xs border-line hover:bg-surface-alt disabled:opacity-50"
                  >
                    <Users className="w-3.5 h-3.5 mr-1.5 text-ink-muted" />
                    <span>Muat Kontak Segmen</span>
                  </Button>

                  {/* Kontrol Antrean: Jeda / Lanjutkan / Stop / Mulai Blast */}
                  {(sending || selectedCampaign.status === 'in_progress' || selectedCampaign.status === 'paused' || queuePaused || activePacingCount > 0) ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleTogglePause}
                        className="h-8 text-xs border-line hover:bg-surface-alt"
                      >
                        {queuePaused || selectedCampaign.status === 'paused' ? (
                          <>
                            <Play className="w-3.5 h-3.5 mr-1.5 text-brand-deep" />
                            <span>
                              Lanjutkan Antrean
                              {sessionPauseInfo?.pendingCount > 0
                                ? ` (${sessionPauseInfo.pendingCount} tertahan)`
                                : ''}
                            </span>
                          </>
                        ) : (
                          <>
                            <Pause className="w-3.5 h-3.5 mr-1.5 text-amber-500" />
                            <span>Jeda Antrean</span>
                          </>
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleStopBlast}
                        className="h-8 text-xs border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                        title="Hentikan dan batalkan sisa antrean blast di gateway"
                      >
                        <Square className="w-3.5 h-3.5 mr-1.5" />
                        <span>Stop</span>
                      </Button>
                    </div>
                  ) : selectedCampaign.status === 'completed' ? (
                    <div className="flex items-center gap-1.5">
                      <div className="h-8 px-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-medium inline-flex items-center">
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
                        <span>Selesai Terkirim</span>
                      </div>
                      {recipientQueue.some((i) => !i.status || i.status === 'draft' || QUEUE_FAILURE_STATUSES.includes(i.status)) && (
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          onClick={handleStartBlast}
                          className="h-8 text-xs bg-brand hover:bg-brand text-white"
                        >
                          <Play className="w-3.5 h-3.5 mr-1.5" />
                          <span>Kirim Sisa Target</span>
                        </Button>
                      )}
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      disabled={sending}
                      onClick={handleStartBlast}
                      className="h-8 text-xs bg-brand hover:bg-brand text-white font-medium"
                    >
                      <Play className="w-3.5 h-3.5 mr-1.5" />
                      <span>{sending ? 'Menyerahkan ke Gateway...' : 'Mulai Blast'}</span>
                    </Button>
                  )}

                </div>
              </div>

              {/* Baris 2: Sub-toolbar Integrasi Sesi Pengirim & Pengaturan Anti-Ban */}
              <div className="pt-2.5 border-t border-line/60 flex flex-col md:flex-row md:items-center justify-between gap-2.5 text-xs">
                {/* Kiri: Info Sesi Pengirim */}
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="p-1 rounded bg-surface-alt text-ink-muted">
                    {targetAntibanSession ? (
                      <Smartphone className="w-3.5 h-3.5" />
                    ) : (
                      <Radio className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <span className="text-ink-muted">Sesi Pengirim:</span>
                  <span className="font-semibold text-ink">
                    {targetAntibanSession ? targetAntibanSession.name : 'Auto-Rotate Pool'}
                  </span>
                  {(() => {
                    const nTerhubung = (sessions || []).filter((x) => x.status === 'connected').length;
                    const ok = targetAntibanSession ? targetAntibanSession.status === 'connected' : nTerhubung > 0;
                    const teks = targetAntibanSession
                      ? (ok ? 'Terhubung' : 'Tidak terhubung')
                      : `${nTerhubung} sesi terhubung`;
                    return (
                      <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-clay'}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-clay'}`} />
                        <span>{teks}</span>
                      </span>
                    );
                  })()}
                </div>

                {/* Kanan: Pengaturan Preset Anti-Ban */}
                <div className="flex items-center gap-2 flex-wrap">
                  {activeAntibanPreset === 'broadcast' ? (
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : activeAntibanPreset === 'strict' ? (
                    <ShieldAlert className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  ) : (
                    <Shield className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  )}
                  <label htmlFor="preset-antiban" className="text-ink-muted">Preset anti-ban</label>
                  <select
                    id="preset-antiban"
                    disabled={updatingAntiban || loadingAntiban}
                    value={activeAntibanPreset}
                    onChange={(e) => handleChangeAntibanPreset(e.target.value)}
                    className="h-7 px-2 text-xs rounded-md bg-surface-alt border border-line text-ink font-medium focus:outline-none focus:ring-1 focus:ring-brand cursor-pointer"
                  >
                    <option value="broadcast">Broadcast (blast & notifikasi)</option>
                    <option value="balanced">Balanced (chat interaktif)</option>
                    <option value="strict">Strict (paling hati-hati)</option>
                    {activeAntibanPreset === 'custom' && (
                      <option value="custom" disabled>Custom (diatur admin di panel wa-api)</option>
                    )}
                  </select>
                  {(() => {
                    const pr = antibanInfo?.presets?.find((x) => x.id === activeAntibanPreset);
                    if (!pr?.minDelayMs) return null;
                    return (
                      <span className="text-[10px] text-ink-muted hidden lg:inline">
                        jeda {Math.round(pr.minDelayMs / 1000)}-{Math.round(pr.maxDelayMs / 1000)} dtk
                        {pr.maxPerDay ? ` · ${pr.maxPerDay} pesan/hari` : ''}
                      </span>
                    );
                  })()}
                  {activeAntibanPreset !== 'broadcast' && activeAntibanPreset !== 'custom' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={updatingAntiban}
                      onClick={() => handleChangeAntibanPreset('broadcast')}
                      className="h-7 text-[11px] border-emerald-500/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 font-medium px-2.5"
                      title="Preset Broadcast: tanpa jeda distraksi dan kuota harian terbesar"
                    >
                      <Zap className="w-3 h-3 mr-1 text-emerald-500" />
                      <span>Setel ke Broadcast</span>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Aturan anti-ban yang bisa menahan antrean (bukan menggagalkan). */}
          {subView === 'queue' && antibanInfo && (() => {
            const jk = antibanInfo.jamKirim || {};
            const kb = antibanInfo.kontakBaru || {};
            const bk = antibanInfo.batasKirim || {};
            const wu = antibanInfo.warmup || {};
            const bolehUbahJam = antibanInfo.izin?.ubahJamKirim !== false;
            const namaSesi = targetAntibanSession
              ? targetAntibanSession.name
              : resolveSessionName(antibanSessionId) || 'Auto-Rotate';

            const jamTutup = Boolean(jk.jendela) && !jk.buka && !jk.bypass;
            const bukaLagi = jamTutup && Number(jk.msSampaiBuka) > 0
              ? new Date(Date.now() + Number(jk.msSampaiBuka)).toLocaleString('id-ID', { weekday: 'short', hour: '2-digit', minute: '2-digit' })
              : null;
            const kbHabis = kb.enabled && kb.kuotaHari > 0 && kb.terpakaiHari >= kb.kuotaHari;
            const kbStop = kb.dihentikanSampai && Number(kb.dihentikanSampai) > Date.now()
              ? new Date(kb.dihentikanSampai).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
              : null;
            const hariHabis = bk.maxPerDay > 0 && bk.terpakai?.hari >= bk.maxPerDay;
            const jamHabis = bk.maxPerHour > 0 && bk.terpakai?.jam >= bk.maxPerHour;
            const warmupAktif = wu.phase === 'warming' && wu.todayLimit > 0;
            const warmupHabis = warmupAktif && wu.todaySent >= wu.todayLimit;
            const tertahan = jamTutup || kbHabis || kbStop || hariHabis || jamHabis || warmupHabis;
            const kd = antibanInfo.kontakDitandai || null;

            return (
              <section className="bg-surface-alt/40 rounded-xl border border-line p-3 space-y-2.5" aria-label="Aturan anti-ban">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-ink flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-brand-deep" /> Aturan anti-ban
                    <span className="font-normal text-ink-muted">· {namaSesi}</span>
                  </span>
                  <span className={`text-[11px] ${tertahan ? 'text-honey font-medium' : 'text-ink-muted'}`}>
                    {tertahan
                      ? 'Sebagian pesan tertahan; tetap berstatus antre dan dikirim otomatis saat batas terbuka.'
                      : 'Tidak ada batas yang sedang menahan pengiriman.'}
                  </span>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                  {/* Jam kirim */}
                  <KartuAturan
                    judul={`Jam kirim broadcast${jk.sumberJendela === 'sesi' ? ' (khusus sesi)' : ''}`}
                    nilai={jk.jendela ? `${jamLabel(jk.jendela.mulai)}–${jamLabel(jk.jendela.selesai)}` : 'Tanpa batas'}
                    peringatan={jamTutup}
                    catatan={
                      jk.bypass
                        ? 'Sedang diabaikan: broadcast dikirim di luar jam.'
                        : jamTutup
                        ? `Di luar jam kirim${bukaLagi ? `, dibuka lagi ±${bukaLagi}` : ''}.`
                        : jk.jendela
                        ? `Sedang buka${jk.zona ? ` (${jk.zona})` : ''}.`
                        : null
                    }
                  >
                    {bolehUbahJam && (
                      <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-line/70">
                        <label className="flex items-center gap-1.5 text-[10px] text-ink-soft cursor-pointer">
                          <Switch
                            checked={Boolean(jk.bypass)}
                            disabled={savingJamKirim}
                            onCheckedChange={handleToggleJamKirimBypass}
                            aria-label="Abaikan jam kirim"
                          />
                          Abaikan jam kirim
                        </label>
                        <button
                          type="button"
                          onClick={handleOpenJamKirimForm}
                          disabled={savingJamKirim}
                          className="text-[10px] font-medium text-brand-deep hover:underline cursor-pointer disabled:opacity-50"
                        >
                          Atur jam
                        </button>
                      </div>
                    )}
                  </KartuAturan>

                  {/* Batas kirim */}
                  <KartuAturan
                    judul="Pesan terkirim hari ini"
                    nilai={`${bk.terpakai?.hari ?? 0}${bk.maxPerDay ? ` / ${bk.maxPerDay}` : ''}`}
                    peringatan={hariHabis || jamHabis}
                    catatan={
                      hariHabis
                        ? 'Batas harian habis, lanjut besok.'
                        : bk.maxPerHour
                        ? `Jam ini ${bk.terpakai?.jam ?? 0} / ${bk.maxPerHour}${jamHabis ? ' (habis)' : ''}`
                        : null
                    }
                  />

                  {/* Kuota kontak baru */}
                  {kb.enabled ? (
                    <KartuAturan
                      judul="Penerima baru hari ini"
                      nilai={`${kb.terpakaiHari ?? 0} / ${kb.kuotaHari ?? 0}`}
                      peringatan={kbHabis || Boolean(kbStop) || Boolean(kb.bypass?.aktif)}
                      catatan={
                        kb.bypass?.aktif
                          ? teksBypassAktif(kb.bypass, resolveBatchId(selectedCampaign))
                          : kbStop
                          ? `Dihentikan sampai ${kbStop} karena banyak penerima memblokir.`
                          : selectedCampaign?.optIn && kd
                          ? !kd.kelonggaranAktif
                            ? `Broadcast ini bertanda, tetapi kelonggaran dicabut: ${kd.alasanDicabut || 'sanksi WhatsApp'}.`
                            : kd.mode === 'batasUmum'
                            ? 'Broadcast ini bertanda: tidak memakai kuota penerima baru, hanya batas kirim.'
                            : `Broadcast ini bertanda: kuota penerima baru ${kd.kali}× (${kd.kuotaHari ?? '-'}/hari).`
                          : 'Nomor yang belum pernah chat dan tidak punya token kontak tepercaya WhatsApp. Balasan mengembalikan kuota.'
                      }
                    >
                      {!kb.bypass?.aktif && bacaRencanaBypass(resolveBatchId(selectedCampaign)) && (
                        <div className="mt-1 text-[10px] text-honey">
                          Bypass darurat {bacaRencanaBypass(resolveBatchId(selectedCampaign)).jam} jam dinyalakan saat Mulai Blast.
                        </div>
                      )}
                      {!kb.bypass?.aktif && antibanInfo.izin?.bypassKontakBaru && (
                        <button
                          type="button"
                          disabled={savingBypassKb}
                          onClick={() => setBypassKbForm({ jam: 1, alasan: '' })}
                          className="mt-1 block text-[10px] font-medium text-brand-deep underline underline-offset-2 disabled:opacity-50 cursor-pointer"
                        >
                          Bypass darurat sekarang…
                        </button>
                      )}
                      {kb.bypass?.aktif && (
                        <button
                          type="button"
                          disabled={savingBypassKb}
                          onClick={() => void terapkanBypassKb(false)}
                          className="mt-1 text-[10px] font-medium text-honey underline underline-offset-2 disabled:opacity-50 cursor-pointer"
                        >
                          {savingBypassKb ? 'Mematikan...' : 'Matikan bypass'}
                        </button>
                      )}
                      {kd && antibanInfo.izin?.ubahKontakDitandai !== false && (
                        <label className="mt-1.5 flex items-center gap-1.5 text-[10px] text-ink-muted">
                          <span className="shrink-0">Bertanda:</span>
                          <select
                            value={kd.mode}
                            disabled={savingKontakDitandai}
                            onChange={(e) => void handleChangeKontakDitandai(e.target.value)}
                            className="min-w-0 flex-1 rounded border border-line bg-surface px-1 py-0.5 text-[10px] text-ink"
                            aria-label="Perlakuan broadcast bertanda penerima sudah mengenal"
                          >
                            <option value="longgar">Dilonggarkan {kd.kali}×</option>
                            <option value="batasUmum">Ikut batas umum</option>
                          </select>
                        </label>
                      )}
                    </KartuAturan>
                  ) : (
                    <KartuAturan judul="Penerima baru hari ini" nilai="Tanpa batas" catatan="Kuota kontak baru tidak aktif." />
                  )}

                  {/* Warm-up */}
                  {warmupAktif ? (
                    <KartuAturan
                      judul={`Pemanasan nomor (hari ${wu.day}/${wu.totalDays})`}
                      nilai={`${wu.todaySent} / ${wu.todayLimit}`}
                      peringatan={warmupHabis}
                      catatan={warmupHabis ? 'Kuota pemanasan hari ini habis.' : 'Nomor baru dibatasi bertahap.'}
                    />
                  ) : (
                    <KartuAturan
                      judul="Pemanasan nomor"
                      nilai="Selesai"
                      catatan="Nomor sudah lewat masa pemanasan."
                    />
                  )}
                </div>
              </section>
            );
          })()}

          {/* Alert Notifikasi Perubahan Preset (Berwarna & Elegan, Tanpa Plain Outline Hitam) */}
          {antibanFeedback && (
            <div
              className={`p-3 rounded-xl text-xs flex items-center justify-between gap-3 transition-all ${
                antibanFeedback.type === 'success'
                  ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-800 dark:text-emerald-300'
                  : 'bg-rose-500/10 border border-rose-500/25 text-rose-800 dark:text-rose-300'
              }`}
            >
              <div className="flex items-center gap-2">
                {antibanFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                )}
                <span className="font-medium">{antibanFeedback.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setAntibanFeedback(null)}
                className={`p-1 rounded-md transition hover:bg-black/5 dark:hover:bg-white/10 ${
                  antibanFeedback.type === 'success'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-rose-700 dark:text-rose-300'
                }`}
                aria-label="Tutup notifikasi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Indikator Progres Paralel Penyerahan Antrean ke Gateway */}
          {sending && blastProgress.total > 0 && (
            <div className="p-3 rounded-xl bg-surface border border-brand/30 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium">
                <span className="flex items-center gap-2 text-ink">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-brand" />
                  <span>Menyerahkan antrean ke gateway: {blastProgress.current} dari {blastProgress.total}</span>
                  {blastProgress.fail > 0 && (
                    <span className="text-rose-500 font-normal">({blastProgress.fail} gagal)</span>
                  )}
                </span>
                <span className="font-mono text-ink-muted text-[11px]">
                  {Math.round((blastProgress.current / blastProgress.total) * 100)}%
                </span>
              </div>
              <Progress value={(blastProgress.current / blastProgress.total) * 100} className="h-1.5" />
            </div>
          )}

          {queueError && (
            <div className="p-2.5 rounded-lg bg-clay-wash  border border-clay-line text-[11px] text-clay-deep">
              {queueError}
            </div>
          )}

          {queueNotice && (
            <div className="flex items-start justify-between gap-2 p-2.5 rounded-lg bg-surface-alt border border-line text-[11px] text-ink-soft">
              <span>{queueNotice}</span>
              <button
                type="button"
                onClick={() => setQueueNotice('')}
                className="text-ink-faint hover:text-ink cursor-pointer"
                aria-label="Tutup pemberitahuan"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Sesi pengirim terputus: antrean tidak dijeda, lanjut sendiri saat tersambung.
              Broadcast Auto-Rotate bisa punya lebih dari satu sesi putus. */}
          {daftarTertahan.map((t) => {
            const k = t.koneksi;
            const jam = new Date(k.sejak).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
            const nama = resolveSessionName(t.sessionId);
            const judul = k.status === 'logged_out'
              ? `Sesi pengirim ${nama} keluar dari WhatsApp (logout)`
              : k.butuhTindakan
                ? `Sesi pengirim ${nama} terputus dan berhenti menyambung ulang`
                : `Sesi pengirim ${nama} terputus, sedang menyambung ulang`;
            const saran = k.status === 'logged_out'
              ? 'Pindai ulang QR, atau pindahkan pesannya ke nomor lain.'
              : k.butuhTindakan
                ? 'Sambungkan ulang, pindai ulang QR, atau pindahkan pesannya ke nomor lain.'
                : 'Broadcast lanjut sendiri setelah tersambung; pesan yang terputus saat jeda dikembalikan ke antrean, tidak dianggap gagal.';
            return (
              <div
                key={t.sessionId}
                role="status"
                className={`p-2.5 rounded-lg border text-[11px] flex flex-col gap-2 ${
                  k.butuhTindakan ? 'bg-clay-wash border-clay-line text-clay-deep' : 'bg-honey-wash border-honey-line text-honey'
                }`}
              >
                <div>
                  <span className="font-medium">{judul}</span> sejak pukul {jam}. Ada {t.menunggu} pesan menunggu dan tidak dibuang. {saran}
                </div>
                <div className="flex flex-wrap gap-2">
                  {k.status !== 'logged_out' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={Boolean(menyambungUlang)}
                      onClick={() => void handleReconnectSession(t.sessionId)}
                      className="h-7 text-[11px]"
                    >
                      {menyambungUlang === t.sessionId ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <RefreshCw className="w-3 h-3 mr-1" />}
                      Sambungkan ulang
                    </Button>
                  )}
                  <Button asChild variant="outline" size="sm" className="h-7 text-[11px]">
                    <a href={tautanScanUlang(t.sessionId)} target="_blank" rel="noreferrer">
                      <QrCode className="w-3 h-3 mr-1" />
                      Scan ulang QR
                    </a>
                  </Button>
                  {t.menunggu > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setPindahForm({ sessionId: t.sessionId, menunggu: t.menunggu, batchId: t.batchId, tujuan: 'auto' })}
                      className="h-7 text-[11px]"
                    >
                      <ArrowRightLeft className="w-3 h-3 mr-1" />
                      Pindahkan sekarang
                    </Button>
                  )}
                  {campBatchId && !queuePaused && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleTogglePause()}
                      className="h-7 text-[11px]"
                    >
                      <Pause className="w-3 h-3 mr-1" />
                      Jeda broadcast
                    </Button>
                  )}
                </div>
              </div>
            );
          })}

          {sessionPauseInfo && (
            <div className="p-2.5 rounded-lg bg-honey-wash border border-honey-line text-[11px] text-honey flex flex-col sm:flex-row sm:items-start gap-2">
              {sessionPauseInfo.pauseBatchOnly ? (
                <div className="flex-1">
                  <span className="font-medium">Broadcast ditahan karena di luar jam kirim</span>
                  {sessionPauseInfo.reason ? ` (${sessionPauseInfo.reason.replace(/^\W+/, '')})` : ''}. Pesan dikirim otomatis saat jam
                  kirim dibuka. Pesan satuan (Start, Retry) tetap berjalan. Untuk keadaan mendesak, nyalakan
                  Abaikan jam kirim.
                </div>
              ) : (
                <div className="flex-1">
                  <span className="font-medium">
                    Sesi pengirim dijeda
                    {sessionPauseInfo.pauseSource === 'guard' ? ' oleh guard anti-ban' : sessionPauseInfo.pauseSource === 'manual' ? ' oleh operator' : ''}
                    {sessionPauseInfo.pauseAll ? ' (semua antrean, termasuk balasan chatbot/inbox)' : ''}
                  </span>
                  {sessionPauseInfo.reason ? `: ${sessionPauseInfo.reason}.` : '.'}{' '}
                  {sessionPauseInfo.pauseSource === 'manual'
                    ? 'Tombol Lanjutkan di atas hanya membuka jeda broadcast ini; pakai Lanjutkan Sesi untuk membuka jeda sesi.'
                    : 'Jeda ini melindungi nomor dari blokir dan akan dibuka otomatis oleh wa-api, atau dari Live Monitor panel wa-api setelah risikonya ditinjau.'}{' '}
                  Gunakan Start pada baris untuk mengirim satu pesan lebih dulu.
                </div>
              )}
              {sessionPauseInfo.pauseBatchOnly && antibanInfo?.izin?.ubahJamKirim !== false && !antibanInfo?.jamKirim?.bypass && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingJamKirim}
                  onClick={() => handleToggleJamKirimBypass(true)}
                  className="h-7 text-[11px] shrink-0"
                >
                  <Clock className="w-3 h-3 mr-1" />
                  Abaikan jam kirim
                </Button>
              )}
              {!sessionPauseInfo.pauseBatchOnly
                && sessionPauseInfo.pauseSource === 'guard'
                && /kuota kontak (baru|bertanda|berriwayat)/i.test(sessionPauseInfo.reason || '')
                && antibanInfo?.izin?.bypassKontakBaru
                && !antibanInfo?.kontakBaru?.bypass?.aktif && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={savingBypassKb}
                  onClick={() => setBypassKbForm({ jam: 1, alasan: '' })}
                  className="h-7 text-[11px] shrink-0"
                >
                  <Clock className="w-3 h-3 mr-1" />
                  Bypass darurat
                </Button>
              )}
              {!sessionPauseInfo.pauseBatchOnly && sessionPauseInfo.pauseSource === 'manual' && sessionPauseInfo.sessionId && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={resumingSession}
                  onClick={handleResumeSession}
                  className="h-7 text-[11px] shrink-0"
                >
                  <Play className="w-3 h-3 mr-1" />
                  {resumingSession ? 'Melanjutkan...' : 'Lanjutkan Sesi'}
                </Button>
              )}
            </div>
          )}

          {/* Filter Toolbar Antrean */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 bg-surface  p-3 rounded-lg border border-line border-line text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={queueStatusFilter}
                onChange={(e) => setQueueStatusFilter(e.target.value)}
                className="py-1.5 px-3 rounded-lg bg-shell bg-surface border border-line border-line text-xs text-ink text-ink-soft focus:outline-none focus:border-brand"
              >
                <option value="all">Semua Status</option>
                {QUEUE_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => loadLiveQueue()}
                disabled={loadingQueue}
                className="h-7 text-xs"
              >
                <RefreshCw className={`w-3 h-3 mr-1 ${loadingQueue ? 'animate-spin' : ''}`} />
                <span>Refresh Status</span>
              </Button>
              {subView === 'queue' && antreanSelesai && (
                <span className="text-[10px] text-ink-faint">
                  Pembaruan otomatis berhenti karena broadcast selesai. Tekan Refresh Status untuk status dibaca terbaru.
                </span>
              )}
              {subView === 'queue' && !antreanSelesai && antreanDijeda && !adaBerjalan && (
                <span className="text-[10px] text-ink-faint">Diperbarui tiap 15 detik selama dijeda.</span>
              )}
            </div>

            <div className="relative min-w-[240px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" />
              <input
                type="text"
                placeholder="Cari nama, nomor, pesan, atau custom field..."
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                className={`w-full pl-8 ${queueSearch ? 'pr-8' : 'pr-3'} py-1.5 rounded-lg bg-shell bg-surface border border-line border-line text-xs text-ink text-ink-soft focus:outline-none focus:border-brand`}
              />
              {queueSearch && (
                <button
                  type="button"
                  onClick={() => setQueueSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-ink-faint hover:text-ink transition-colors"
                  title="Hapus pencarian"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Floating / Sticky Bulk Action Bar Antrean */}
          {selectedQueueIds.length > 0 && canBulkDeleteQueue && (
            <div className="bg-brand-wash border border-brand-line p-2.5 px-4 rounded-lg flex flex-col sm:flex-row items-center justify-between gap-2.5 text-xs text-brand-deep shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold font-mono">{selectedQueueIds.length} nomor antrean dipilih</span>
                {queueSearch && (
                  <span className="text-[10px] bg-brand/10 border border-brand/20 px-1.5 py-0.5 rounded text-brand-deep font-medium">
                    Lintas Pencarian
                  </span>
                )}
                {filteredUnifiedQueue.filter((i) => i.canDelete).some((i) => !selectedQueueIds.includes(i.id || i.phone)) && (
                  <button
                    type="button"
                    onClick={handleSelectAllFilteredQueue}
                    className="underline hover:opacity-80 text-[11px] font-medium"
                  >
                    + Tambah {filteredUnifiedQueue.filter((i) => i.canDelete && !selectedQueueIds.includes(i.id || i.phone)).length} nomor hasil filter ini
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedQueueIds([])}
                  className="h-7 text-xs border-line text-ink-muted hover:text-ink"
                >
                  <X className="w-3.5 h-3.5 mr-1" />
                  <span>Batal Seleksi</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsBulkDeleteQueueOpen(true)}
                  className="h-7 text-xs text-clay border-clay-line hover:bg-clay-wash"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1" />
                  <span>Hapus Terpilih ({selectedQueueIds.length})</span>
                </Button>
              </div>
            </div>
          )}

          {/* Tabel Tunggal Terpadu: Target Broadcast & Status Live wa-api */}
          <div className="bg-surface  rounded-lg border border-line border-line overflow-hidden ">
            <div className="p-3.5 border-b border-line border-line flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold text-ink dark:text-white uppercase tracking-wider">
                  Daftar Antrean & Progres Pengiriman
                </h2>
                <p className="text-[11px] text-ink-muted text-ink-muted">
                  {sentCount} terkirim · {activePacingCount > 0 ? `${activePacingCount} jeda pacing · ` : ''}{pendingCount} menunggu{failedCount > 0 ? ` · ${failedCount} gagal` : ''}{cancelledCount > 0 ? ` · ${cancelledCount} dibatalkan` : ''}
                  {selectedCampaign?.batchId ? ` · Batch: ${selectedCampaign.batchId}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {loadingQueue && (
                  <span className="text-[10px] text-ink-faint flex items-center gap-1">
                    <RefreshCw className="w-3 h-3 animate-spin" /> Sinkron wa-api
                  </span>
                )}
                <Badge variant="outline" className="text-[10px]">
                  {filteredUnifiedQueue.length} target
                </Badge>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-ink-soft min-w-[720px]">
                <thead className="bg-shell bg-surface text-ink-soft text-ink-muted uppercase text-[10px] tracking-wider font-semibold border-b border-line border-line">
                  <tr>
                    {canBulkDeleteQueue && (
                      <th className="py-2.5 px-3 w-10 text-center">
                        <button
                          type="button"
                          onClick={handleToggleSelectQueuePage}
                          disabled={selectablePagedKeys.length === 0}
                          className="p-1 rounded text-ink-muted hover:text-ink transition-colors flex items-center justify-center mx-auto disabled:opacity-40 cursor-pointer"
                          title={isAllQueuePageSelected ? 'Batal pilih semua di halaman ini' : 'Pilih semua di halaman ini'}
                        >
                          {isAllQueuePageSelected ? (
                            <CheckSquare className="w-4 h-4 text-brand-deep" />
                          ) : isSomeQueuePageSelected ? (
                            <MinusSquare className="w-4 h-4 text-brand-deep" />
                          ) : (
                            <Square className="w-4 h-4 text-ink-faint" />
                          )}
                        </button>
                      </th>
                    )}
                    <th className="py-2.5 px-3 w-10 text-center">#</th>
                    <th className="py-2.5 px-3">Penerima</th>
                    <th className="py-2.5 px-3">Pesan</th>
                    <th className="py-2.5 px-3">Sesi</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {pagedQueue.length === 0 ? (
                    <tr>
                      <td colSpan={canBulkDeleteQueue ? 7 : 6} className="py-8 text-center text-ink-faint text-ink-faint">
                        {loadingQueue
                          ? 'Memuat antrean...'
                          : 'Belum ada nomor target pada filter ini. Klik "Tambah Nomor Antrean" atau "Muat Kontak Segmen".'}
                      </td>
                    </tr>
                  ) : (
                    pagedQueue.map((item, idx) => {
                      const itemKey = item.phone || item.id;
                      const isSelected = selectedQueueIds.includes(itemKey) || (item.phone && selectedQueueIds.includes(item.phone)) || (item.id && selectedQueueIds.includes(item.id));
                      return (
                        <tr
                          key={item.id}
                          className={`transition-colors ${
                            isSelected ? 'bg-brand-wash/50 dark:bg-brand/10' : 'hover:bg-surface-alt/60'
                          }`}
                        >
                          {canBulkDeleteQueue && (
                            <td className="py-2.5 px-3 text-center">
                              {item.canDelete ? (
                                <button
                                  type="button"
                                  onClick={() => handleToggleSelectQueueRow(itemKey)}
                                  className="p-1 rounded text-ink-muted hover:text-ink transition-colors flex items-center justify-center mx-auto cursor-pointer"
                                >
                                  {isSelected ? (
                                    <CheckSquare className="w-4 h-4 text-brand-deep" />
                                  ) : (
                                    <Square className="w-4 h-4 text-ink-faint" />
                                  )}
                                </button>
                              ) : (
                                <span className="text-[10px] text-ink-faint italic">-</span>
                              )}
                            </td>
                          )}
                          <td className="py-2 px-3 text-center text-[11px] text-ink-faint">
                            {(safeQueuePage - 1) * QUEUE_PAGE_SIZE + idx + 1}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <div className="font-semibold text-ink truncate max-w-[180px]" title={item.name}>{item.name}</div>
                            <div className="text-[11px] text-ink-muted font-mono">+{item.phone}</div>
                          </td>
                          <td className="py-2 px-3">
                            {item.liveData?.text ? (
                              <div className="text-[11px] text-ink-soft truncate max-w-[260px]" title={item.liveData.text}>
                                {item.liveData.text}
                              </div>
                            ) : (
                              <div className="text-[11px] text-ink-faint">-</div>
                            )}
                            {item.custom && Object.keys(item.custom).length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-0.5">
                                {Object.entries(item.custom).map(([k, v]) => (
                                  <span
                                    key={k}
                                    className="text-[10px] px-1.5 rounded bg-surface-alt border border-line text-ink-muted font-mono"
                                  >
                                    {k}: <span className="text-brand-deep">{String(v)}</span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className="inline-flex items-center gap-1 text-[11px] text-ink-soft whitespace-nowrap"
                              title={item.sessionDisplay}
                            >
                              <Smartphone className="w-3 h-3 text-ink-faint shrink-0" aria-hidden="true" />
                              <span className="truncate max-w-[110px]">{item.sessionDisplay}</span>
                            </span>
                          </td>
                          <td className="py-2 px-3">
                            <SelStatus item={item} sekarangServer={sekarangServer} />
                          </td>
                          <td className="py-2 px-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              {item.canStart && (
                                <TombolAksi
                                  label="Kirim sekarang (lewati antrean dan jam kirim; batas anti-ban lain tetap berlaku)"
                                  onClick={() => handleStartRecipient(item)}
                                  disabled={Boolean(rowActionByPhone[item.phone])}
                                  sibuk={rowActionByPhone[item.phone] === 'start'}
                                  ikon={Play}
                                  nada="brand"
                                />
                              )}
                              {item.canCancel && (
                                <TombolAksi
                                  label={
                                    item.status === 'pacing'
                                      ? 'Batalkan pesan ini (sedang jeda, dibuang sebelum dikirim)'
                                      : 'Batalkan pesan ini (bisa di-Retry nanti)'
                                  }
                                  onClick={() => handleCancelRecipient(item)}
                                  disabled={Boolean(rowActionByPhone[item.phone])}
                                  sibuk={rowActionByPhone[item.phone] === 'cancel'}
                                  ikon={Square}
                                  nada="clay"
                                />
                              )}
                              {item.canRetry && (
                                <TombolAksi
                                  label="Kirim ulang pesan ini"
                                  onClick={() => handleRetryRecipient(item)}
                                  disabled={retryingPhones.has(item.phone)}
                                  sibuk={retryingPhones.has(item.phone)}
                                  putar
                                  ikon={RotateCcw}
                                  nada="honey"
                                />
                              )}
                              {item.canDelete && (
                                <TombolAksi
                                  label="Hapus nomor dari antrean"
                                  onClick={() => setDeletingRecipient({ id: item.id, phone: item.phone, name: item.name })}
                                  ikon={Trash2}
                                  nada="netral"
                                />
                              )}
                              {!item.canDelete && !item.canRetry && !item.canStart && !item.canCancel && (
                                <span className="text-[10px] text-ink-faint" title="Tidak ada aksi untuk status ini">—</span>
                              )}
                            </div>
                          </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              </table>
            </div>

            {filteredUnifiedQueue.length > QUEUE_PAGE_SIZE && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-2 px-3 py-2.5 border-t border-line border-line text-[11px] text-ink-muted text-ink-muted">
                <span>
                  Menampilkan {(safeQueuePage - 1) * QUEUE_PAGE_SIZE + 1}
                  {' sampai '}
                  {Math.min(safeQueuePage * QUEUE_PAGE_SIZE, filteredUnifiedQueue.length)}
                  {' dari '}
                  {filteredUnifiedQueue.length} target
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={safeQueuePage <= 1}
                    onClick={() => setQueuePage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="w-3.5 h-3.5 mr-1" />
                    <span>Sebelumnya</span>
                  </Button>
                  <span className="px-2 font-medium text-ink-soft text-ink-soft">
                    {safeQueuePage} / {totalQueuePages}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={safeQueuePage >= totalQueuePages}
                    onClick={() => setQueuePage((p) => Math.min(totalQueuePages, p + 1))}
                  >
                    <span>Berikutnya</span>
                    <ChevronRight className="w-3.5 h-3.5 ml-1" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Buat / Edit Broadcast: Wizard 3 Langkah Interaktif */}
      <Dialog open={isWizardOpen} onOpenChange={(open) => {
        setIsWizardOpen(open);
        if (!open) {
          setEditingCampaign(null);
          setWizardStep(1);
        }
      }}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <div className="flex items-center justify-between pr-6">
              <DialogTitle className="text-base font-bold text-ink">
                {editingCampaign ? 'Edit Informasi Broadcast' : 'Buat Broadcast Baru'}
              </DialogTitle>
              <span className="text-[11px] font-mono font-semibold text-brand">
                Langkah {wizardStep} dari 3
              </span>
            </div>
            {/* Wizard Step Progress Indicator */}
            <div className="grid grid-cols-3 gap-1.5 pt-2">
              <div className={`h-1.5 rounded-full transition-colors ${wizardStep >= 1 ? 'bg-brand' : 'bg-line'}`} />
              <div className={`h-1.5 rounded-full transition-colors ${wizardStep >= 2 ? 'bg-brand' : 'bg-line'}`} />
              <div className={`h-1.5 rounded-full transition-colors ${wizardStep >= 3 ? 'bg-brand' : 'bg-line'}`} />
            </div>
            <div className="grid grid-cols-3 text-[10px] font-medium text-ink-muted pt-0.5">
              <span className={wizardStep === 1 ? 'text-brand-deep font-bold' : ''}>1. Target Audiens</span>
              <span className={`text-center ${wizardStep === 2 ? 'text-brand-deep font-bold' : ''}`}>2. Pesan & Template</span>
              <span className={`text-right ${wizardStep === 3 ? 'text-brand-deep font-bold' : ''}`}>3. Sesi & Pacing</span>
            </div>
          </DialogHeader>

          <form onSubmit={handleCreateCampaign} className="space-y-4 text-xs py-2">
            {/* STEP 1: NAMA BROADCAST & TARGET AUDIENS (GRUP ATAU TAG) */}
            {wizardStep === 1 && (
              <div className="space-y-4 blast-page-transition">
                <div>
                  <label className="block text-[11px] font-medium text-ink mb-1">
                    Nama Broadcast *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Misal: Promo Akhir Pekan September"
                    value={campaignName}
                    onChange={(e) => setCampaignName(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg bg-surface border border-line text-xs text-ink focus:outline-none focus:border-brand"
                  />
                  <p className="text-[10px] text-ink-faint mt-1">
                    Beri nama yang mudah dikenali dalam riwayat pengiriman.
                  </p>
                </div>

                {/* Target Type Selector: Tab Segmen Grup vs Multi-Tag */}
                <div>
                  <label className="block text-[11px] font-medium text-ink mb-1.5">
                    Target Audiens Berdasarkan *
                  </label>
                  <div className="grid grid-cols-2 gap-2 mb-3">
                    <button
                      type="button"
                      disabled={Boolean(editingCampaign)}
                      onClick={() => setTargetType('group')}
                      className={`p-2.5 rounded-lg border text-left transition-all ${
                        targetType === 'group'
                          ? 'border-brand bg-brand-wash text-brand-deep font-semibold'
                          : 'border-line bg-surface-alt text-ink-muted hover:text-ink'
                      }`}
                    >
                      <div className="text-xs font-semibold">Segmen Grup</div>
                      <div className="text-[10px] opacity-80">Kirim ke semua kontak dalam segmen</div>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(editingCampaign)}
                      onClick={() => setTargetType('tag')}
                      className={`p-2.5 rounded-lg border text-left transition-all ${
                        targetType === 'tag'
                          ? 'border-brand bg-brand-wash text-brand-deep font-semibold'
                          : 'border-line bg-surface-alt text-ink-muted hover:text-ink'
                      }`}
                    >
                      <div className="text-xs font-semibold">Tag / Label (Multi-Tag)</div>
                      <div className="text-[10px] opacity-80">Filter fleksibel berdasarkan tag kontak</div>
                    </button>
                  </div>

                  {/* Mode Pilihan Grup */}
                  {targetType === 'group' ? (
                    <div className="space-y-2">
                      {groups?.length > 0 && (
                        <>
                          <div className="flex items-center justify-between text-[10px] text-ink-muted">
                            <span>
                              {selectedGroups.length === 0
                                ? 'Pilih satu atau beberapa segmen.'
                                : `${selectedGroups.length} segmen dipilih · ${resolvedTargetMembers.length} kontak unik`}
                            </span>
                            {!editingCampaign && (
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedGroups(
                                    selectedGroups.length === groups.length ? [] : groups.map((g) => g.name),
                                  )
                                }
                                className="text-brand-deep hover:underline cursor-pointer"
                              >
                                {selectedGroups.length === groups.length ? 'Kosongkan' : 'Pilih semua'}
                              </button>
                            )}
                          </div>
                          <div
                            role="group"
                            aria-label="Segmen audiens"
                            className="max-h-48 overflow-y-auto rounded-lg border border-line bg-surface divide-y divide-line"
                          >
                            {groups.map((g) => {
                              const dipilih = selectedGroups.includes(g.name);
                              return (
                                <label
                                  key={g.id}
                                  className={`flex items-center gap-2.5 px-3 py-2 text-xs ${
                                    editingCampaign ? 'opacity-60' : 'cursor-pointer hover:bg-surface-alt'
                                  } ${dipilih ? 'bg-brand-wash/60' : ''}`}
                                >
                                  <input
                                    type="checkbox"
                                    className="accent-brand"
                                    checked={dipilih}
                                    disabled={Boolean(editingCampaign)}
                                    onChange={() =>
                                      setSelectedGroups((prev) =>
                                        prev.includes(g.name) ? prev.filter((n) => n !== g.name) : [...prev, g.name],
                                      )
                                    }
                                  />
                                  <span className="flex-1 min-w-0 truncate text-ink">{g.name}</span>
                                  <span className="shrink-0 text-[10px] text-ink-faint">{g.count} kontak</span>
                                </label>
                              );
                            })}
                          </div>
                        </>
                      )}

                      {groups?.length === 0 && (
                        <p className="text-[10px] text-honey mt-1">
                          Belum ada segmen. Buat segmen dan tambahkan kontak terlebih dahulu di halaman Kontak.
                        </p>
                      )}
                    </div>
                  ) : (
                    /* Mode Pilihan Tag Target */
                    <div className="space-y-3 p-3 rounded-lg border border-line bg-surface-alt/40">
                      {/* Pilihan: Tag Tunggal (Salah Satu) vs Kombinasi Tag */}
                      <div className="flex items-center gap-1 bg-surface p-0.5 rounded-lg border border-line text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setTagSelectionType('single');
                            if (selectedTags.length > 1) {
                              setSelectedTags([selectedTags[0]]);
                            }
                          }}
                          className={`flex-1 py-1 px-2.5 rounded-md text-center transition-all ${
                            tagSelectionType === 'single'
                              ? 'bg-brand text-white font-semibold shadow-xs'
                              : 'text-ink-muted hover:text-ink'
                          }`}
                        >
                          Salah Satu Tag (Tunggal)
                        </button>
                        <button
                          type="button"
                          onClick={() => setTagSelectionType('multiple')}
                          className={`flex-1 py-1 px-2.5 rounded-md text-center transition-all ${
                            tagSelectionType === 'multiple'
                              ? 'bg-brand text-white font-semibold shadow-xs'
                              : 'text-ink-muted hover:text-ink'
                          }`}
                        >
                          Kombinasi Beberapa Tag
                        </button>
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-ink">
                          {tagSelectionType === 'single' ? 'Pilih 1 Tag Target:' : 'Pilih Beberapa Tag:'}
                        </span>

                        {/* Match Mode Switch: Hanya muncul pada mode Kombinasi Beberapa Tag */}
                        {tagSelectionType === 'multiple' && (
                          <div className="flex items-center gap-1 bg-surface p-0.5 rounded border border-line text-[10px]">
                            <button
                              type="button"
                              onClick={() => setTagMatchMode('or')}
                              className={`px-2 py-0.5 rounded font-mono transition-colors ${
                                tagMatchMode === 'or'
                                  ? 'bg-brand text-white font-semibold'
                                  : 'text-ink-muted hover:text-ink'
                              }`}
                              title="Kontak yang memiliki salah satu tag terpilih akan menerima pesan"
                            >
                              Minimal Salah Satu (OR)
                            </button>
                            <button
                              type="button"
                              onClick={() => setTagMatchMode('and')}
                              className={`px-2 py-0.5 rounded font-mono transition-colors ${
                                tagMatchMode === 'and'
                                  ? 'bg-brand text-white font-semibold'
                                  : 'text-ink-muted hover:text-ink'
                              }`}
                              title="Hanya kontak yang memiliki semua tag terpilih yang akan menerima pesan"
                            >
                              Wajib Semua (AND)
                            </button>
                          </div>
                        )}
                      </div>

                      {availableTags.length === 0 ? (
                        <p className="text-[10px] text-honey italic">
                          Belum ada tag yang terdaftar pada kontak. Berikan tag pada kontak di halaman Kontak terlebih dahulu.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                          {availableTags.map((t) => {
                            const isSelected = selectedTags.includes(t);
                            return (
                              <button
                                key={t}
                                type="button"
                                onClick={() => {
                                  if (tagSelectionType === 'single') {
                                    setSelectedTags(isSelected ? [] : [t]);
                                  } else {
                                    setSelectedTags((prev) =>
                                      isSelected ? prev.filter((item) => item !== t) : [...prev, t]
                                    );
                                  }
                                }}
                                className={`px-2 py-1 rounded text-xs font-mono border transition-all ${
                                  isSelected
                                    ? 'bg-brand text-white border-brand shadow-sm font-semibold'
                                    : 'bg-surface text-ink-muted border-line hover:border-brand/40 hover:text-ink'
                                }`}
                              >
                                {t}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <p className="text-[10px] text-ink-muted leading-relaxed">
                        {tagSelectionType === 'single'
                          ? 'Klik satu tag di atas. Hanya satu tag yang dapat aktif.'
                          : tagMatchMode === 'and'
                          ? 'Mode Wajib Semua: hanya kontak yang memiliki seluruh tag terpilih yang akan menerima pesan.'
                          : 'Mode Salah Satu: kontak yang memiliki minimal salah satu tag terpilih akan menerima pesan.'}
                      </p>
                    </div>
                  )}

                  {/* Ringkasan Estimasi Jumlah Penerima */}
                  {resolvedTargetMembers.length > 0 && (
                    <div className="mt-2.5 p-2.5 rounded-lg bg-brand-wash border border-brand-line text-[11px] text-brand-deep flex items-center justify-between">
                      <span>Estimasi target penerima:</span>
                      <span className="font-mono font-bold text-xs">{resolvedTargetMembers.length} kontak</span>
                    </div>
                  )}

                  {editingCampaign && (
                    <p className="text-[10px] text-ink-faint mt-1">
                      Target audiens awal tidak dapat diubah pada mode edit. Tambah atau kurangi nomor langsung di daftar antrean.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* STEP 2: TEMPLATE PESAN ATAU TEKS MANUAL & LIVE PREVIEW BUBBLE WA */}
            {wizardStep === 2 && (
              <div className="space-y-3 blast-page-transition">
                {/* Switcher Mode: Template vs Manual */}
                <div className="flex items-center gap-1 bg-surface-alt p-1 rounded-lg border border-line">
                  <button
                    type="button"
                    onClick={() => setMessageSource('template')}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md text-xs font-medium transition-all ${
                      messageSource === 'template'
                        ? 'bg-surface text-ink font-semibold shadow-xs border border-line'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Template Tersimpan</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMessageSource('manual')}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md text-xs font-medium transition-all ${
                      messageSource === 'manual'
                        ? 'bg-surface text-ink font-semibold shadow-xs border border-line'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <Type className="w-3.5 h-3.5" />
                    <span>Teks Manual Langsung</span>
                  </button>
                </div>

                {messageSource === 'template' ? (
                  /* Mode Template Tersimpan */
                  <div>
                    <label className="block text-[11px] font-medium text-ink mb-1">
                      Pilih Template Pesan *
                    </label>
                    <select
                      value={selectedTemplate}
                      onChange={(e) => setSelectedTemplate(e.target.value)}
                      className="w-full h-9 px-3 rounded-lg bg-surface border border-line text-xs text-ink focus:outline-none focus:border-brand"
                    >
                      <option value="">Pilih template pesan...</option>
                      {templates?.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title} ({t.messageType || 'text'})
                        </option>
                      ))}
                    </select>
                    {templates?.length === 0 && (
                      <p className="text-[10px] text-honey mt-1">
                        Belum ada template. Buat template pesan terlebih dahulu di halaman Template.
                      </p>
                    )}
                  </div>
                ) : (
                  /* Mode Teks Manual Langsung (Editor Mirip Playground) */
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] font-medium text-ink">
                        Isi Pesan Teks Broadcast *
                      </label>
                      <span className="text-[10px] font-mono text-ink-muted">
                        {manualMessage.length} karakter
                      </span>
                    </div>

                    {/* Toolbar Format WhatsApp, Emoji, Variabel, dan Spintax */}
                    <WhatsAppFormattingToolbar
                      value={manualMessage}
                      onChange={setManualMessage}
                      textareaRef={manualTextareaRef}
                      contacts={contacts}
                      activeContact={resolvedTargetMembers[0] || contacts[0] || null}
                    />

                    <textarea
                      ref={manualTextareaRef}
                      rows={5}
                      value={manualMessage}
                      onChange={(e) => setManualMessage(e.target.value)}
                      placeholder="Tulis pesan dengan format WhatsApp (*tebal*, _miring_, emoji 👋, spintax {Halo|Hai}, atau variabel {{nama}})..."
                      className="w-full p-2.5 rounded-b-lg bg-surface border border-t-0 border-line text-xs text-ink font-sans focus:outline-none focus:border-brand leading-relaxed resize-y"
                    />

                    <p className="text-[10px] text-ink-muted pt-0.5">
                      Gunakan tombol toolbar di atas untuk format teks cepat, emoji, atau menyisipkan variabel kontak.
                    </p>
                  </div>
                )}

                {/* Pratinjau Pesan Khas WhatsApp dengan Doodle */}
                {(() => {
                  if (messageSource === 'template') {
                    const tpl = templates?.find((t) => String(t.id) === String(selectedTemplate));
                    if (!tpl) {
                      return (
                        <div className="p-4 rounded-xl bg-surface-sunken border border-dashed border-line text-center text-xs text-ink-muted">
                          Pilih template pesan di atas untuk melihat pratinjau bubble WhatsApp.
                        </div>
                      );
                    }
                    return (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
                          <span>Pratinjau Pesan Keluar:</span>
                          <span className="font-mono text-[10px] text-brand">{tpl.messageType || 'text'}</span>
                        </div>
                        <div className="max-w-[340px] mx-auto">
                          <WhatsAppBubblePreview
                            content={tpl.content || tpl.body || ''}
                            mediaUrl={tpl.mediaUrl || null}
                            mediaType={tpl.mediaType || 'image'}
                            location={tpl.location || null}
                            contact={resolvedTargetMembers[0] || contacts[0] || { name: 'Nama Pelanggan', phone: '628123456789' }}
                          />
                        </div>
                      </div>
                    );
                  }

                  // Pratinjau untuk Teks Manual
                  if (!manualMessage.trim()) {
                    return (
                      <div className="p-4 rounded-xl bg-surface-sunken border border-dashed border-line text-center text-xs text-ink-muted">
                        Ketik pesan teks di atas untuk melihat live pratinjau bubble WhatsApp.
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
                        <span>Live Pratinjau Pesan Manual:</span>
                        <span className="font-mono text-[10px] text-brand">text (manual)</span>
                      </div>
                      <div className="max-w-[340px] mx-auto">
                        <WhatsAppBubblePreview
                          content={manualMessage}
                          contact={resolvedTargetMembers[0] || contacts[0] || { name: 'Nama Pelanggan', phone: '628123456789' }}
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* STEP 3: SESI PENGIRIM, PACING ANTI-BAN & PRIORITAS */}
            {wizardStep === 3 && (
              <div className="space-y-3 blast-page-transition">
                <div>
                  <label className="block text-[11px] font-medium text-ink mb-1">
                    Sesi WhatsApp Pengirim
                  </label>
                  <select
                    value={selectedSessionId}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg bg-surface border border-line text-xs text-ink focus:outline-none focus:border-brand"
                  >
                    <option value="auto_rotate">Auto Rotate (Rotasi Otomatis Semua Nomor Online)</option>
                    {sessions?.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.numberProfile === 'fresh' ? '[Fresh] ' : ''}
                        {s.name} (+{s.phone}) - {s.status}
                      </option>
                    ))}
                  </select>

                  {/* Indikator Beban & Profil Sesi */}
                  {(() => {
                    if (selectedSessionId === 'auto_rotate') {
                      const connected = (sessions || []).filter((s) => s.status === 'connected' || s.status === 'open');
                      const totalPending = connected.reduce((acc, s) => acc + (s.queue?.pendingCount || 0), 0);
                      const totalWaitSec = Math.round((totalPending * 3.5) / Math.max(connected.length, 1));

                      if (totalPending > 0) {
                        return (
                          <div className="mt-2 p-2 rounded-lg bg-honey-wash border border-honey-line text-[11px] text-honey-deep">
                            <div className="flex items-center gap-1.5 font-medium">
                              <AlertCircle className="w-3.5 h-3.5 text-honey shrink-0" />
                              <span>Pool memiliki {totalPending} antrean aktif (est. {totalWaitSec > 60 ? `~${Math.ceil(totalWaitSec / 60)} menit` : `${totalWaitSec} detik`})</span>
                            </div>
                            <p className="text-[10px] text-honey-deep/90 mt-0.5 ml-5 leading-relaxed">
                              Pesan broadcast baru akan didistribusikan merata ke {connected.length} nomor aktif.
                            </p>
                          </div>
                        );
                      }
                      return (
                        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-leaf-deep font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5 text-leaf shrink-0" />
                          <span>Pool siap: {connected.length} nomor online tanpa antrean menumpuk.</span>
                        </div>
                      );
                    }

                    const sess = sessions?.find((s) => s.id === selectedSessionId);
                    if (!sess) return null;
                    const qPending = sess.queue?.pendingCount || 0;
                    const qSec = sess.queue?.estimatedWaitSeconds || Math.round(qPending * 3.5);
                    const isFresh = sess.numberProfile === 'fresh';

                    return (
                      <div className="space-y-1.5 mt-2">
                        {isFresh && (
                          <div className="p-2 rounded-lg bg-honey-wash/70 border border-honey-line text-[11px] text-honey-deep">
                            <div className="flex items-center gap-1.5 font-semibold">
                              <AlertTriangle className="w-3.5 h-3.5 text-honey shrink-0" />
                              <span>Profil Fresh Warm-Up (Hari ke-{sess.warmupDay || 1}/7)</span>
                            </div>
                            <p className="text-[10px] text-honey-deep/90 mt-0.5 ml-5 leading-relaxed">
                              Nomor baru dengan batas kuota bertahap. Disarankan blast volume besar menggunakan Auto Rotate atau nomor matang.
                            </p>
                          </div>
                        )}

                        {qPending > 0 ? (
                          <div className="p-2 rounded-lg bg-honey-wash border border-honey-line text-[11px] text-honey-deep">
                            <div className="flex items-center gap-1.5 font-medium">
                              <AlertCircle className="w-3.5 h-3.5 text-honey shrink-0" />
                              <span>Nomor ini sedang memproses {qPending} antrean (est. {qSec > 60 ? `~${Math.ceil(qSec / 60)} menit` : `${qSec} detik`})</span>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 text-[11px] text-leaf-deep font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 text-leaf shrink-0" />
                            <span>Nomor siap ({sess.numberProfile === 'fresh' ? 'Fresh Warmup' : 'Mature Uncapped'}), antrean kosong.</span>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Selector Preset Anti-Ban Sesi di Wizard (Item #4) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-[11px] font-medium text-ink">
                      Preset Anti-Ban untuk Pengiriman Ini
                    </label>
                    <span className="text-[10px] text-ink-muted">
                      {selectedSessionId === 'auto_rotate' ? 'Diterapkan ke seluruh pool online' : 'Diterapkan ke sesi terpilih'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {[
                      {
                        id: 'broadcast',
                        label: 'Broadcast',
                        desc: 'Optimal blast, tanpa jeda distraksi',
                        badge: 'Rekomendasi',
                        icon: ShieldCheck,
                        activeClasses: 'bg-emerald-500/10 border-emerald-500 text-emerald-800 dark:text-emerald-200 ring-1 ring-emerald-500/30',
                        activeBadgeClasses: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300',
                        activeIconColor: 'text-emerald-600 dark:text-emerald-400',
                        idleIconColor: 'text-emerald-500/70',
                      },
                      {
                        id: 'balanced',
                        label: 'Balanced',
                        desc: 'Standar chat, jeda distraksi 5-20m',
                        badge: 'Chat 2-Arah',
                        icon: Shield,
                        activeClasses: 'bg-amber-500/10 border-amber-500 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/30',
                        activeBadgeClasses: 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
                        activeIconColor: 'text-amber-600 dark:text-amber-400',
                        idleIconColor: 'text-amber-500/70',
                      },
                      {
                        id: 'strict',
                        label: 'Strict',
                        desc: 'Delay panjang 3-8s, kuota ketat',
                        badge: 'Nomor Baru',
                        icon: ShieldAlert,
                        activeClasses: 'bg-sky-500/10 border-sky-500 text-sky-800 dark:text-sky-200 ring-1 ring-sky-500/30',
                        activeBadgeClasses: 'bg-sky-500/20 text-sky-700 dark:text-sky-300',
                        activeIconColor: 'text-sky-600 dark:text-sky-400',
                        idleIconColor: 'text-sky-500/70',
                      },
                    ].map((p) => {
                      const Icon = p.icon;
                      const isSelected = activeAntibanPreset === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleChangeAntibanPreset(p.id)}
                          className={`flex flex-col justify-between p-2.5 rounded-xl border text-left transition-all ${
                            isSelected
                              ? p.activeClasses
                              : 'bg-surface border-line text-ink-muted hover:border-line-strong hover:bg-surface-alt/50'
                          }`}
                        >
                          <div className="flex items-center justify-between w-full mb-1.5">
                            <Icon className={`w-4 h-4 ${isSelected ? p.activeIconColor : p.idleIconColor}`} />
                            <span
                              className={`text-[9px] font-semibold px-1.5 py-0.2 rounded-md ${
                                isSelected ? p.activeBadgeClasses : 'bg-surface-alt text-ink-muted'
                              }`}
                            >
                              {p.badge}
                            </span>
                          </div>
                          <div>
                            <div className={`text-[11px] font-bold ${isSelected ? '' : 'text-ink'}`}>{p.label}</div>
                            <div className="text-[9px] opacity-80 leading-tight mt-0.5">{p.desc}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Tanda "penerima sudah mengenal" (optIn). Prioritas antrean sengaja
                    tidak ada: wa-api selalu memasukkan broadcast ke antrean normal
                    supaya tidak melewati guard anti-ban. */}
                <div className="rounded-lg border border-line bg-surface p-2.5 space-y-2">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={campaignOptIn}
                      onChange={(e) => setCampaignOptIn(e.target.checked)}
                      className="mt-0.5 accent-brand"
                    />
                    <span className="text-[11px] text-ink">
                      <span className="font-semibold block">Penerima sudah mengenal nomor pengirim ini</span>
                      <span className="text-[10px] text-ink-muted leading-snug block mt-0.5">
                        Contoh: mahasiswa, pegawai, atau pelanggan yang menunggu pesan ini. Jangan dicentang untuk nomor dari
                        daftar beli, hasil scrape, atau sumber yang tidak jelas. Penerima yang pernah chat atau dikenal WhatsApp
                        (token kontak tepercaya) tidak memakai kuota penerima baru, dicentang atau tidak.
                      </span>
                    </span>
                  </label>
                  {campaignOptIn && (() => {
                    const kd = (selectedSessionId !== 'auto_rotate' ? kenalPreview.antiban?.kontakDitandai : null) || antibanInfo?.kontakDitandai;
                    const mode = kd?.mode || 'longgar';
                    const kali = kd?.kali || 3;
                    const opsi = [
                      {
                        id: 'longgar',
                        label: `Dilonggarkan ${kali}×`,
                        ket: `Penerima yang belum dikenal boleh dikirimi ${kali}× kuota penerima baru. Kalau tanda keliru, kerusakan tetap terbatas.`,
                      },
                      {
                        id: 'batasUmum',
                        label: 'Ikut batas umum sesi',
                        ket: 'Tanpa kuota penerima baru, hanya batas kirim per jam/hari. Paling cepat; risiko pembatasan atau blokir ditanggung yang mencentang.',
                      },
                    ];
                    return (
                      <fieldset className="pl-6 space-y-1.5" disabled={savingKontakDitandai}>
                        <legend className="text-[10px] font-medium text-ink-muted mb-1">
                          Perlakuan untuk penerima yang belum dikenal{' '}
                          ({selectedSessionId === 'auto_rotate' ? 'diterapkan ke seluruh pool online' : 'diterapkan ke sesi terpilih'}):
                        </legend>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {opsi.map((o) => (
                            <label
                              key={o.id}
                              className={`flex items-start gap-2 rounded-md border p-2 cursor-pointer text-[10px] leading-snug ${
                                mode === o.id ? 'border-brand bg-brand-wash/60' : 'border-line hover:border-line-strong'
                              }`}
                            >
                              <input
                                type="radio"
                                name="wizard-kontak-ditandai"
                                checked={mode === o.id}
                                onChange={() => void handleChangeKontakDitandai(o.id, selectedSessionId !== 'auto_rotate' ? selectedSessionId : undefined)}
                                className="mt-0.5 accent-brand"
                              />
                              <span>
                                <span className="font-semibold text-ink block text-[11px]">{o.label}</span>
                                <span className="text-ink-muted">{o.ket}</span>
                              </span>
                            </label>
                          ))}
                        </div>
                        {kd && kd.kelonggaranAktif === false && (
                          <p className="text-[10px] text-honey flex items-start gap-1">
                            <AlertCircle className="w-3 h-3 shrink-0 mt-px" />
                            <span>
                              Kelonggaran sedang dicabut: {kd.alasanDicabut}. Sementara ini penerima yang belum dikenal memakai
                              kuota penerima baru biasa.
                            </span>
                          </p>
                        )}
                      </fieldset>
                    );
                  })()}
                </div>

                {/* Bypass darurat kuota penerima baru: direncanakan di sini, dinyalakan
                    saat Mulai Blast supaya batas waktunya dihitung dari mulai kirim. */}
                {antibanInfo?.izin?.bypassKontakBaru !== false && (
                  <div className={`rounded-lg border p-2.5 space-y-2 ${wizBypass ? 'border-honey-line bg-honey-wash' : 'border-line bg-surface'}`}>
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(wizBypass)}
                        onChange={(e) => setWizBypass(e.target.checked ? { jam: 1, alasan: '' } : null)}
                        className="mt-0.5 accent-brand"
                      />
                      <span className="text-[11px] text-ink">
                        <span className="font-semibold block">Bypass darurat kuota penerima baru</span>
                        <span className="text-[10px] text-ink-muted leading-snug block mt-0.5">
                          Untuk pengumuman mendesak. Dinyalakan saat broadcast mulai dikirim, hanya untuk broadcast ini, lalu mati
                          sendiri. Tetap berhenti bila banyak penerima memblokir, di 2 hari pertama pemanasan, atau saat WhatsApp
                          membatasi (463/475). Jam kirim dan batas pesan per hari tetap berlaku.
                        </span>
                      </span>
                    </label>
                    {wizBypass && (
                      <div className="pl-6 grid gap-2 sm:grid-cols-[auto_1fr] sm:items-end">
                        <fieldset>
                          <legend className="text-[10px] font-medium text-ink-muted mb-1">Lama</legend>
                          <div className="flex gap-1.5">
                            {[1, 4, 24].map((j) => (
                              <label key={j} className={`flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] cursor-pointer ${wizBypass.jam === j ? 'border-honey-line bg-surface text-ink font-semibold' : 'border-line'}`}>
                                <input type="radio" name="wizard-bypass-jam" checked={wizBypass.jam === j} onChange={() => setWizBypass((b) => ({ ...b, jam: j }))} />
                                {j} jam
                              </label>
                            ))}
                          </div>
                        </fieldset>
                        <label className="block min-w-0">
                          <span className="text-[10px] font-medium text-ink-muted">Alasan (opsional, tercatat)</span>
                          <input
                            value={wizBypass.alasan}
                            maxLength={200}
                            onChange={(e) => setWizBypass((b) => ({ ...b, alasan: e.target.value }))}
                            placeholder="mis. Pengumuman perubahan jadwal"
                            className="mt-0.5 h-10 sm:h-8 w-full rounded-md border border-line bg-surface px-2 text-sm sm:text-[11px]"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {/* Ringkasan Konfirmasi Pre-Flight & Estimasi Selesai */}
                {(() => {
                  const targetCount = resolvedTargetMembers.length;
                  const connected = (sessions || []).filter((s) => s.status === 'connected' || s.status === 'open');
                  const activeSessionsCount = selectedSessionId === 'auto_rotate' 
                    ? Math.max(connected.length, 1) 
                    : 1;
                  // Estimasi kasar: preset Broadcast wa-api menjeda 15-45 detik per pesan per nomor.
                  // Kuota harian, anggaran penerima baru, dan jam kirim bisa menahan lebih lama.
                  const avgDelaySec = 30;
                  const estTotalSeconds = Math.round((targetCount * avgDelaySec) / activeSessionsCount);
                  const estMinutes = Math.ceil(estTotalSeconds / 60);

                  const tpl = templates?.find((t) => t.id === selectedTemplate);
                  const targetLabel = targetType === 'group'
                    ? (selectedGroups.join(', ') || '-')
                    : `Tag: ${selectedTags.join(', ') || '-'}`;

                  return (
                    <div className="rounded-xl bg-surface-sunken border border-line p-3 space-y-2">
                      <div className="text-[11px] font-bold text-ink flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-brand shrink-0" />
                        <span>Ringkasan & Konfirmasi Pre-Flight:</span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div className="p-2 rounded-lg bg-surface border border-line">
                          <span className="text-ink-muted block text-[10px]">Target Audiens</span>
                          <span className="font-semibold text-ink truncate block" title={targetLabel}>
                            {targetLabel}
                          </span>
                          <span className="text-brand font-mono font-bold block text-xs mt-0.5">
                            {targetCount} kontak
                          </span>
                        </div>

                        <div className="p-2 rounded-lg bg-surface border border-line">
                          <span className="text-ink-muted block text-[10px]">Estimasi Durasi</span>
                          <span className="font-semibold text-ink">
                            {targetCount === 0 ? '0 menit' : estMinutes > 60 ? `~${(estMinutes / 60).toFixed(1)} jam` : `~${estMinutes} menit`}
                          </span>
                          <span className="text-ink-faint text-[10px] block mt-0.5">
                            ({activeSessionsCount} sesi pengirim; bisa lebih lama karena kuota harian dan jam kirim)
                          </span>
                        </div>
                      </div>

                      <RingkasanPenerimaDikenal
                        pratinjau={kenalPreview}
                        autoRotate={selectedSessionId === 'auto_rotate'}
                        optIn={campaignOptIn}
                        targetCount={targetCount}
                        batchId={editingCampaign ? resolveBatchId(editingCampaign) : null}
                        rencanaBypass={wizBypass}
                      />

                      <div className="text-[10px] text-ink-muted flex items-start gap-1.5 pt-1">
                        <Info className="w-3.5 h-3.5 text-brand shrink-0 mt-px" />
                        <span>
                          {messageSource === 'manual' ? (
                            <>
                              Pesan <strong>"Teks Manual Langsung"</strong> ({manualMessage.length} karakter) akan dimuat ke antrean dalam status <strong>Draft</strong>.
                            </>
                          ) : (
                            <>
                              Template <strong>"{tpl?.title || '-'}"</strong> akan dimuat ke antrean dalam status <strong>Draft</strong>.
                            </>
                          )}{' '}
                          Pesan baru akan dikirim bertahap setelah tombol Mulai Blast ditekan.
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {formError && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-clay-wash border border-clay-line text-[11px] text-clay-deep">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" />
                <span>{formError}</span>
              </div>
            )}

            {/* Navigasi Wizard Footer */}
            <DialogFooter className="flex items-center justify-between sm:justify-between w-full pt-2 border-t border-line">
              <div>
                {wizardStep > 1 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setFormError('');
                      setWizardStep((s) => Math.max(1, s - 1));
                    }}
                    disabled={creating}
                  >
                    Kembali
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsWizardOpen(false)}
                    disabled={creating}
                  >
                    Batal
                  </Button>
                )}
              </div>

              <div>
                {wizardStep < 3 ? (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setFormError('');
                      if (wizardStep === 1) {
                        if (!campaignName.trim()) {
                          setFormError('Nama broadcast wajib diisi.');
                          return;
                        }
                        if (targetType === 'group' && selectedGroups.length === 0) {
                          setFormError('Pilih minimal satu segmen audiens terlebih dahulu.');
                          return;
                        }
                        if (targetType === 'tag' && selectedTags.length === 0) {
                          setFormError('Pilih minimal satu tag target audiens.');
                          return;
                        }
                      } else if (wizardStep === 2) {
                        if (messageSource === 'template' && !selectedTemplate) {
                          setFormError('Pilih template pesan terlebih dahulu.');
                          return;
                        }
                        if (messageSource === 'manual' && !manualMessage.trim()) {
                          setFormError('Tulis isi pesan teks broadcast terlebih dahulu.');
                          return;
                        }
                      }
                      setWizardStep((s) => Math.min(3, s + 1));
                    }}
                  >
                    Lanjut ke Langkah {wizardStep + 1}
                  </Button>
                ) : (
                  <Button type="submit" variant="default" size="sm" disabled={creating}>
                    {creating ? 'Menyimpan...' : editingCampaign ? 'Simpan Perubahan' : 'Buat & Buka Antrean'}
                  </Button>
                )}
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal Tambah Nomor Langsung ke Antrean */}
      <Dialog open={isAddRecipientModalOpen} onOpenChange={setIsAddRecipientModalOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Tambah Nomor ke Antrean</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleAddRecipient} className="space-y-3 text-xs py-1">
            <div>
              <label className="block text-[11px] font-medium text-ink-soft text-ink-soft mb-1">
                Target Broadcast *
              </label>
              <select
                value={targetCampaignId || selectedCampaign?.id || (campaigns.length > 0 ? campaigns[0].id : '')}
                onChange={(e) => setTargetCampaignId(e.target.value)}
                className="w-full h-8 px-2.5 rounded-lg bg-shell bg-surface border border-line border-line text-xs text-ink text-ink-soft focus:outline-none focus:border-brand"
              >
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.status === 'idle' ? 'Belum Mulai' : c.status})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-soft text-ink-soft mb-1">
                Nomor WhatsApp *
              </label>
              <ContactSearchInput
                contacts={contacts}
                value={newRecipientPhone}
                onChange={(val) => {
                  setNewRecipientPhone(val);
                }}
                onSelectContact={(c) => {
                  setNewRecipientPhone(c.phone);
                  setNewRecipientName(c.name || '');
                  setNewRecipientCustom(c.custom || {});
                }}
                placeholder="Ketik 628xxx atau cari nama kontak..."
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-soft text-ink-soft mb-1">
                Nama Penerima
              </label>
              <input
                type="text"
                placeholder="Misal: Hendra Pratama"
                value={newRecipientName}
                onChange={(e) => setNewRecipientName(e.target.value)}
                className="w-full h-8 px-2.5 rounded-lg bg-shell bg-surface border border-line border-line text-xs text-ink text-ink-soft focus:outline-none focus:border-brand"
              />
            </div>

            {/* Preview Variabel Custom yang Melekat pada Penerima Ini */}
            {newRecipientCustom && Object.keys(newRecipientCustom).length > 0 && (
              <div className="p-2 rounded-lg bg-shell bg-surface border border-line border-line text-[11px]">
                <span className="text-ink-muted text-ink-muted font-medium">Variabel kontak terhubung:</span>
                <div className="flex flex-wrap gap-1 mt-1">
                  {Object.entries(newRecipientCustom).map(([k, v]) => (
                    <span key={k} className="px-1.5 py-0.5 rounded bg-brand-wash  border border-brand-line  text-[10px] font-mono text-leaf-deep">
                      {`{{${k}}}`}: <strong className="font-semibold">{String(v)}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {formError && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-clay-wash dark:bg-rose-950/30 border border-clay-line dark:border-rose-900/60 text-[11px] text-clay-deep">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" />
                <span>{formError}</span>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setIsAddRecipientModalOpen(false)}>
                Batal
              </Button>
              <Button type="submit" variant="default" size="sm">
                Tambahkan ke Antrean
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Bypass darurat kuota kontak baru (hanya broadcast ini) */}
      <Dialog open={Boolean(bypassKbForm)} onOpenChange={(open) => !savingBypassKb && !open && setBypassKbForm(null)}>
        <DialogContent className="sm:max-w-md w-[calc(100%-1.5rem)] sm:w-full max-h-[calc(100dvh-1.5rem)] flex flex-col gap-0 p-0 overflow-hidden">
          <DialogHeader className="shrink-0 px-5 pt-5 pb-3 pr-12 border-b border-line">
            <DialogTitle>Bypass darurat kuota penerima baru?</DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 text-xs text-ink-soft space-y-3">
            <p>
              Broadcast <strong className="text-ink">{selectedCampaign?.name || 'ini'}</strong> tetap dikirim ke penerima baru walau
              kuota hariannya habis, di{' '}
              <strong className="text-ink">
                {targetAntibanSession ? targetAntibanSession.name : `${sesiSasaranAntiban().length} sesi Auto-Rotate`}
              </strong>. Broadcast lain tetap ikut kuota.
            </p>
            <ul className="list-disc pl-4 space-y-0.5 text-ink-muted">
              <li>Tetap berhenti bila banyak penerima memblokir, di 2 hari pertama pemanasan, atau saat WhatsApp membatasi (463/475).</li>
              <li>Jam kirim dan batas pesan per hari tetap berlaku.</li>
              <li>Mati sendiri setelah waktu yang dipilih.</li>
            </ul>
            <fieldset>
              <legend className="mb-1.5 font-semibold text-ink">Lama</legend>
              <div className="grid grid-cols-3 gap-2">
                {[1, 4, 24].map((j) => (
                  <label key={j} className={`flex items-center justify-center gap-1.5 rounded-md border px-2 py-2 cursor-pointer ${bypassKbForm?.jam === j ? 'border-honey-line bg-honey-wash text-ink' : 'border-line'}`}>
                    <input type="radio" name="bypass-kb-jam" checked={bypassKbForm?.jam === j} onChange={() => setBypassKbForm((f) => ({ ...f, jam: j }))} />
                    {j} jam
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="block space-y-1">
              <span className="font-semibold text-ink">Alasan <span className="font-normal text-ink-faint">(opsional, tercatat)</span></span>
              <input
                value={bypassKbForm?.alasan ?? ''}
                maxLength={200}
                onChange={(e) => setBypassKbForm((f) => ({ ...f, alasan: e.target.value }))}
                placeholder="mis. Pengumuman perubahan jadwal"
                className="h-10 sm:h-9 w-full rounded-md border border-line bg-surface px-3 text-sm sm:text-xs"
              />
            </label>
          </div>
          <DialogFooter className="shrink-0 px-5 py-3 pt-3 flex-row justify-end gap-2">
            <Button type="button" variant="outline" size="sm" disabled={savingBypassKb} onClick={() => setBypassKbForm(null)} className="text-xs">
              Batal
            </Button>
            <Button type="button" size="sm" disabled={savingBypassKb} onClick={() => void terapkanBypassKb(true)} className="text-xs">
              {savingBypassKb ? 'Menyimpan...' : `Nyalakan ${bypassKbForm?.jam ?? 1} jam`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Tindakan darurat: pindahkan pesan broadcast dari sesi yang putus ke nomor lain. */}
      <Dialog open={Boolean(pindahForm)} onOpenChange={(open) => !memindah && !open && setPindahForm(null)}>
        <DialogContent className="sm:max-w-md w-[calc(100%-1.5rem)] sm:w-full max-h-[calc(100dvh-1.5rem)] flex flex-col gap-0 p-0 overflow-hidden">
          <DialogHeader className="shrink-0 px-5 pt-5 pb-3 pr-12 border-b border-line">
            <DialogTitle>Pindahkan pesan ke nomor lain?</DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 text-xs text-ink-soft space-y-3">
            <p>
              {pindahForm?.menunggu ?? 0} pesan{pindahForm?.batchId ? <> broadcast <strong className="text-ink">{selectedCampaign?.name || 'ini'}</strong></> : ''} yang
              menunggu di <strong className="text-ink">{resolveSessionName(pindahForm?.sessionId)}</strong> dipindah sekarang,
              tanpa menunggu sesi tersambung. Penerima akan menerima pesan dari nomor tujuan.
            </p>
            <ul className="list-disc pl-4 space-y-0.5 text-ink-muted">
              <li>Balasan chatbot dan operator tidak ikut dipindah.</li>
              <li>Batas pengiriman nomor tujuan tetap berlaku (kuota penerima baru, jam kirim, jeda), jadi pesan bisa tertahan di sana.</li>
            </ul>
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 font-semibold text-ink">Nomor tujuan</legend>
              {[
                { id: 'auto', name: 'Auto-Rotate', ket: 'Disebar ke nomor sehat di pool wa-api.', ok: true },
                ...(sessions || [])
                  .filter((x) => x.id !== pindahForm?.sessionId)
                  .map((x) => ({
                    id: x.id,
                    name: x.name || x.id,
                    ket: x.status === 'connected' ? (x.phone ? `+${x.phone}` : 'Tersambung') : 'Sedang tidak tersambung',
                    ok: x.status === 'connected',
                  })),
              ].map((o) => (
                <label
                  key={o.id}
                  className={`flex items-start gap-2 rounded-md border px-3 py-2 ${o.ok ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'} ${pindahForm?.tujuan === o.id ? 'border-sea-line bg-sea-wash text-ink' : 'border-line'}`}
                >
                  <input
                    type="radio"
                    name="pindah-tujuan"
                    className="mt-0.5"
                    checked={pindahForm?.tujuan === o.id}
                    disabled={!o.ok || memindah}
                    onChange={() => setPindahForm((f) => ({ ...f, tujuan: o.id }))}
                  />
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink">{o.name}</span>
                    <span className="block text-[11px] text-ink-muted">{o.ket}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          </div>
          <DialogFooter className="shrink-0 px-5 py-3 pt-3 flex-row justify-end gap-2">
            <Button type="button" variant="outline" size="sm" disabled={memindah} onClick={() => setPindahForm(null)} className="text-xs">
              Batal
            </Button>
            <Button type="button" size="sm" disabled={memindah || !pindahForm?.tujuan} onClick={() => void handlePindahkanSekarang()} className="text-xs">
              {memindah ? 'Memindahkan...' : `Pindahkan ${pindahForm?.menunggu ?? 0} pesan`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Konfirmasi Hapus Nomor dari Antrean */}
      {/* Konfirmasi Abaikan Jam Kirim */}
      <Dialog open={isBypassConfirmOpen} onOpenChange={(open) => !savingJamKirim && setIsBypassConfirmOpen(open)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Abaikan jam kirim?</DialogTitle>
          </DialogHeader>
          <div className="py-2 text-xs text-ink-soft space-y-2">
            <p>
              Broadcast akan langsung dikirim walau di luar jam kirim
              {antibanInfo?.jamKirim?.jendela
                ? ` (${jamLabel(antibanInfo.jamKirim.jendela.mulai)}–${jamLabel(antibanInfo.jamKirim.jendela.selesai)})`
                : ''}
              , untuk{' '}
              <strong className="text-ink">
                {targetAntibanSession ? targetAntibanSession.name : `semua ${sesiSasaranAntiban().length} sesi Auto-Rotate`}
              </strong>.
            </p>
            <p>
              Pakai hanya untuk keadaan mendesak. Pesan massal larut malam paling sering dilaporkan sebagai spam.
              Batas lain (pesan per hari, penerima baru, pemanasan nomor) tetap berlaku.
            </p>
            <p className="text-ink-muted">Matikan lagi setelah selesai. Setelan ini berlaku untuk semua broadcast di sesi tersebut.</p>
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingJamKirim}
              onClick={() => setIsBypassConfirmOpen(false)}
              className="text-xs"
            >
              Batal
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={savingJamKirim}
              onClick={handleConfirmBypass}
              className="text-xs"
            >
              {savingJamKirim ? 'Menyimpan...' : 'Ya, abaikan jam kirim'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Atur Jam Kirim Sesi */}
      <Dialog open={Boolean(jamKirimForm)} onOpenChange={(open) => !open && !savingJamKirim && setJamKirimForm(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Atur jam kirim broadcast</DialogTitle>
          </DialogHeader>
          {jamKirimForm && (
            <div className="py-2 text-xs text-ink-soft space-y-3">
              <p>
                Broadcast hanya dikirim di antara jam ini ({antibanInfo?.jamKirim?.zona || 'WIB'}). Di luar jam,
                pesan ditahan dan dikirim otomatis saat jam dibuka.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="block text-[11px] font-medium text-ink mb-1">Mulai</span>
                  <select
                    value={jamKirimForm.mulai}
                    onChange={(e) => setJamKirimForm((f) => ({ ...f, mulai: Number(e.target.value) }))}
                    className="w-full h-8 px-2 rounded-lg bg-surface border border-line text-xs text-ink"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>{jamLabel(h)}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="block text-[11px] font-medium text-ink mb-1">Selesai</span>
                  <select
                    value={jamKirimForm.selesai}
                    onChange={(e) => setJamKirimForm((f) => ({ ...f, selesai: Number(e.target.value) }))}
                    className="w-full h-8 px-2 rounded-lg bg-surface border border-line text-xs text-ink"
                  >
                    {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => (
                      <option key={h} value={h}>{jamLabel(h)}</option>
                    ))}
                  </select>
                </label>
              </div>
              {antibanInfo?.jamKirim?.jendelaPreset && (
                <p className="text-[11px] text-ink-muted">
                  Bawaan preset: {jamLabel(antibanInfo.jamKirim.jendelaPreset.mulai)}–
                  {jamLabel(antibanInfo.jamKirim.jendelaPreset.selesai)}.
                  {antibanInfo.jamKirim.sumberJendela === 'sesi' ? ' Sesi ini sedang memakai jam khusus.' : ''}
                </p>
              )}
              <p className="text-[11px] text-ink-muted">
                Berlaku untuk{' '}
                {targetAntibanSession ? targetAntibanSession.name : `semua ${sesiSasaranAntiban().length} sesi Auto-Rotate`}.
              </p>
            </div>
          )}
          <DialogFooter className="gap-2 sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={savingJamKirim || antibanInfo?.jamKirim?.sumberJendela !== 'sesi'}
              onClick={() => handleSaveJamKirimForm(true)}
              className="text-xs"
              title="Hapus jam khusus sesi dan kembali ke jam bawaan preset"
            >
              Ikuti preset
            </Button>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={savingJamKirim}
                onClick={() => setJamKirimForm(null)}
                className="text-xs"
              >
                Batal
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={savingJamKirim}
                onClick={() => handleSaveJamKirimForm(false)}
                className="text-xs"
              >
                {savingJamKirim ? 'Menyimpan...' : 'Simpan'}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deletingRecipient)} onOpenChange={(open) => !open && setDeletingRecipient(null)}>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader>
            <DialogTitle>Hapus Nomor dari Antrean?</DialogTitle>
          </DialogHeader>
          <div className="py-2 text-xs text-ink-soft text-ink-muted">
            Apakah Anda yakin ingin menghapus{' '}
            <strong className="text-ink text-ink">{deletingRecipient?.name || 'nomor ini'}</strong>{' '}
            (<span className="font-mono text-brand-deep">+{deletingRecipient?.phone}</span>) dari antrean broadcast ini?
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDeletingRecipient(null)}
              className="text-xs"
            >
              Batal
            </Button>
            <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => deletingRecipient && handleRemoveRecipient(deletingRecipient)}
            className="text-xs bg-clay hover:bg-rose-700 text-white"
            >
            Hapus Nomor
            </Button>
            </DialogFooter>
            </DialogContent>
            </Dialog>

            {/* Modal Konfirmasi Hapus Massal (Bulk Delete) Nomor dari Antrean */}
            <Dialog open={isBulkDeleteQueueOpen} onOpenChange={setIsBulkDeleteQueueOpen}>
            <DialogContent className="sm:max-w-md">
            <DialogHeader>
            <DialogTitle>Hapus {selectedQueueIds.length} Nomor dari Antrean?</DialogTitle>
            </DialogHeader>
            <div className="py-3 space-y-3 text-xs text-ink-soft">
            <p>
            Apakah Anda yakin ingin menghapus <strong>{selectedQueueIds.length} nomor</strong> terpilih dari antrean broadcast ini?
            </p>
            <div className="max-h-36 overflow-y-auto p-2.5 rounded bg-surface-alt border border-line space-y-1">
            {recipientQueue
              .filter((item) => {
                const phone = String(item.phone || '').trim();
                const id = item.id ? String(item.id).trim() : null;
                const prefixedPhone = phone ? `q_${phone}` : null;
                return selectedQueueIds.some((sel) => {
                  const s = String(sel).trim();
                  return s === phone || s === id || s === prefixedPhone;
                });
              })
              .slice(0, 6)
              .map((item) => (
                <div key={item.id || item.phone} className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-ink truncate max-w-[180px]">{item.name || 'Kontak'}</span>
                  <span className="font-mono text-brand-deep">+{item.phone}</span>
                </div>
              ))}
            {selectedQueueIds.length > 6 && (
              <div className="text-[10px] text-ink-faint pt-1 text-center italic">
                ...dan {selectedQueueIds.length - 6} nomor lainnya
              </div>
            )}
            </div>
            <p className="text-[11px] text-ink-muted">
            Nomor yang dihapus tidak akan menerima pesan blast saat broadcast dimulai. Tindakan ini hanya dapat dilakukan sebelum blast dimulai.
            </p>
            </div>
            <DialogFooter className="gap-2">
            <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setIsBulkDeleteQueueOpen(false)}
            className="text-xs"
            >
            Batal
            </Button>
            <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={handleExecuteBulkDeleteQueue}
            className="text-xs bg-clay hover:bg-rose-700 text-white"
            >
            <Trash2 className="w-3.5 h-3.5 mr-1" />
            <span>Hapus {selectedQueueIds.length} Nomor</span>
            </Button>
            </DialogFooter>
            </DialogContent>
            </Dialog>

      {/* Modal Konfirmasi Pembatalan Sisa Antrean */}
      <Dialog open={isCancelConfirmOpen} onOpenChange={setIsCancelConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm text-clay text-clay">
              <AlertCircle className="w-4 h-4" />
              <span>Batalkan Sisa Antrean Broadcast</span>
            </DialogTitle>
          </DialogHeader>
          <div className="py-2 text-xs text-ink-soft text-ink-soft space-y-2">
            <p>
              Apakah Anda yakin ingin membatalkan sisa antrean untuk broadcast{' '}
              <strong className="text-ink text-ink">{selectedCampaign?.name}</strong>?
            </p>
            <p className="text-[11px] text-ink-muted text-ink-muted">
              Pesan yang belum terkirim di wa-api akan dibatalkan, dan kuota nomor pengirim akan langsung dibebaskan untuk broadcast lainnya.
            </p>
          </div>
          <DialogFooter className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsCancelConfirmOpen(false)}
              disabled={isCancellingQueue}
              className="text-xs"
            >
              Tutup
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleConfirmCancelQueue}
              disabled={isCancellingQueue}
              className="text-xs bg-clay hover:bg-rose-700 text-white"
            >
              {isCancellingQueue ? 'Membatalkan...' : 'Ya, Batalkan Sekarang'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Konfirmasi Lanjutkan Broadcast Terhenti */}
      <Dialog open={Boolean(pendingResumeCampaign)} onOpenChange={(open) => !open && setPendingResumeCampaign(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm text-amber-600 dark:text-amber-400">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Lanjutkan Broadcast yang Terhenti?</span>
            </DialogTitle>
          </DialogHeader>
          <div className="py-2 text-xs text-ink-soft space-y-2">
            <p>
              Ditemukan broadcast{' '}
              <strong className="text-ink">{pendingResumeCampaign?.name}</strong>{' '}
              yang belum selesai diserahkan ke gateway karena sesi atau tab browser sebelumnya tertutup.
            </p>
            <p className="text-[11px] text-ink-muted">
              Nomor yang sudah diserahkan tetap diproses aman oleh gateway. Anda dapat membuka antrean sekarang untuk meninjau dan melanjutkan pengiriman sisa target.
            </p>
          </div>
          <DialogFooter className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPendingResumeCampaign(null)}
              className="text-xs"
            >
              Nanti Saja
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                const targetCamp = pendingResumeCampaign;
                setPendingResumeCampaign(null);
                if (targetCamp) {
                  handleOpenQueueView(targetCamp);
                }
              }}
              className="text-xs bg-brand hover:bg-brand text-white font-medium"
            >
              Buka Antrean & Lanjutkan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
