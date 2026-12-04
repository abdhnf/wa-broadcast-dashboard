import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Users,
  User,
  Globe,
  Send,
  Plus,
  CheckCircle2,
  ArrowRight,
  Smartphone,
  RefreshCw,
  AlertTriangle,
  Radio,
  CircleSlash,
  CheckCheck,
  Eye,
  TrendingUp,
  TrendingDown,
  Info,
  Megaphone,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Progress } from '../components/ui/Progress';
import { Switch } from '../components/ui/Switch';
import { BarList, StackedColumns } from '../components/charts';
import {
  ApiError,
  fetchAutoRotateSettings,
  fetchMessages,
  fetchMessageStats,
  fetchSessions,
  fetchUsage,
  formatNumber,
  updateAutoRotateSettings,
  STORAGE_USER
} from '../lib/api';
import {
  FAILURE_STATUSES,
  QUEUED_STATUSES,
  SUCCESS_STATUSES,
  statusClass,
  statusLabel,
} from '../lib/messageStatus';


const POLL_INTERVAL_MS = 15000;
// Rentang statistik yang bisa dipilih. Data diambil per JAM (wa-api membatasi
// groupBy=hour maksimal 31 hari) lalu dijumlah per hari lokal di browser,
// karena bucket groupBy=day wa-api memakai hari UTC (07.00 WIB).
const PILIHAN_RENTANG = [7, 14, 30];
const STORAGE_RENTANG = 'wa_blast_dashboard_rentang';
const DAY_MS = 86_400_000;

const SERI_KIRIM = [
  { key: 'ok', label: 'Berhasil', color: 'var(--color-chart-ok)' },
  { key: 'fail', label: 'Gagal', color: 'var(--color-chart-fail)' },
];

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const kunciHari = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const awalHari = (t) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d;
};
const persen = (a, b) => (b > 0 ? (a / b) * 100 : null);
const fmtPersen = (v) => (v === null ? '-' : `${v.toFixed(v >= 99.95 || v === 0 ? 0 : 1)}%`);

const sumStatuses = (byStatus, keys) => keys.reduce((acc, k) => acc + (Number(byStatus?.[k]) || 0), 0);

function formatClock(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '-';
  }
}


/** Perubahan relatif jumlah (%). null bila pembanding 0. */
function deltaPersen(kini, lalu) {
  if (lalu === null || lalu === undefined || lalu === 0) return null;
  const v = ((kini - lalu) / lalu) * 100;
  return { nilai: v, teks: `${v > 0 ? '+' : ''}${v.toFixed(Math.abs(v) < 10 ? 1 : 0)}%` };
}

/** Selisih dua persentase dalam poin. */
function selisihPoin(kini, lalu) {
  if (kini === null || lalu === null) return null;
  const v = kini - lalu;
  return { nilai: v, teks: `${v > 0 ? '+' : ''}${v.toFixed(1)} poin` };
}

function KpiTile({ icon: Icon, label, value, delta, naikBaik = true, catatan }) {
  const datar = !delta || Math.abs(delta.nilai) < 0.05;
  const baik = !datar && (delta.nilai > 0) === naikBaik;
  const Panah = !datar && delta.nilai > 0 ? TrendingUp : TrendingDown;
  return (
    <div className="p-3 rounded-lg border border-line bg-surface-sunken">
      <span className="text-[11px] font-medium text-ink-muted flex items-center gap-1.5">
        <Icon className="w-3 h-3" /> {label}
      </span>
      <div className="flex items-baseline gap-2 mt-1 flex-wrap">
        <span className="text-xl font-bold text-ink">{value}</span>
        {delta && !datar && (
          <span className={`inline-flex items-center gap-0.5 text-[10px] font-semibold ${baik ? 'text-leaf-deep' : 'text-clay-deep'}`}>
            <Panah className="w-3 h-3" aria-hidden="true" />
            {delta.teks}
            <span className="sr-only">{baik ? '(membaik)' : '(memburuk)'} dibanding periode lalu</span>
          </span>
        )}
      </div>
      <div className="text-[10px] text-ink-faint mt-0.5">{catatan}</div>
    </div>
  );
}

export function DashboardPage({ onNavigate, campaigns = [] }) {
  const [sessions, setSessions] = useState([]);
  const [messages, setMessages] = useState([]);
  // Statistik dari `GET /messages/stats` (dihitung di SQL wa-api atas seluruh
  // pesan), bukan dari 50 pesan terakhir seperti sebelumnya.
  const [stats, setStats] = useState(null);
  // Total periode sebelumnya (panjang sama) untuk perbandingan.
  const [prevStats, setPrevStats] = useState(null);
  const [rentang, setRentang] = useState(() => {
    const v = typeof window !== 'undefined' ? Number(localStorage.getItem(STORAGE_RENTANG)) : 0;
    return PILIHAN_RENTANG.includes(v) ? v : 7;
  });
  const [usage, setUsage] = useState(null);
  const [autoRotateEnabled, setAutoRotateEnabled] = useState(false);
  /** Switch wa-api `pindahSaatPutus` (default mati): antrean sesi yang putus lama dipindah ke nomor lain. */
  const [pindahSaatPutus, setPindahSaatPutus] = useState(false);
  const [rotateSaving, setRotateSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastSync, setLastSync] = useState(null);

  const currentUser = useMemo(() => {
    if (typeof window === 'undefined') return null;
    try {
      return JSON.parse(window.localStorage.getItem(STORAGE_USER) || 'null');
    } catch {
      return null;
    }
  }, []);
  const isAdmin = currentUser?.role === 'admin';

  const [adminScope, setAdminScope] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('wa_blast_admin_scope') || 'me';
    }
    return 'me';
  });

  const handleScopeChange = (nextScope) => {
    setAdminScope(nextScope);
    if (typeof window !== 'undefined') {
      localStorage.setItem('wa_blast_admin_scope', nextScope);
    }
  };

  // Sesi berakhir (401 / akun di-suspend) ditangani app.jsx lewat event dari
  // lib/api.js: pengguna langsung dibawa ke form PIN. Di sini cukup jangan
  // menampilkan error yang sama di kartu halaman.
  const handleAuthFailure = useCallback((err) => Boolean(err instanceof ApiError && err.isUnauthorized), []);

  const loadAll = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const until = new Date();
      // Mulai dari tengah malam lokal supaya hari pertama utuh.
      const since = awalHari(until.getTime() - (rentang - 1) * DAY_MS);
      const prevSince = new Date(since.getTime() - rentang * DAY_MS);
      const scope = isAdmin && adminScope === 'all' ? 'all' : undefined;
      const [sessionsRes, messagesRes, statsRes, prevRes, usageRes, rotateRes] = await Promise.all([
        fetchSessions(),
        // Hanya untuk log terbaru dan rata-rata jeda; field ringkas saja.
        fetchMessages('all', { limit: 50, lite: true }),
        fetchMessageStats({ since: since.toISOString(), until: until.toISOString(), groupBy: 'hour', scope }),
        // Perbandingan cukup totalnya; kegagalan di sini tidak menggagalkan halaman.
        fetchMessageStats({ since: prevSince.toISOString(), until: since.toISOString(), groupBy: 'day', scope }).catch(() => null),
        fetchUsage(),
        fetchAutoRotateSettings(),
      ]);
      setSessions(sessionsRes);
      setMessages(Array.isArray(messagesRes) ? messagesRes : (messagesRes?.messages || []));
      setStats(statsRes || null);
      setPrevStats(prevRes || null);
      setUsage(usageRes);
      if (rotateRes) {
        setAutoRotateEnabled(Boolean(rotateRes.enabled));
        setPindahSaatPutus(rotateRes.pindahSaatPutus === true);
      }
      setLastSync(new Date());
    } catch (err) {
      if (!handleAuthFailure(err)) {
        setError(err?.message || 'Gagal memuat data dari wa-api gateway.');
      }
    } finally {
      setLoading(false);
    }
  }, [handleAuthFailure, isAdmin, adminScope, rentang]);

  useEffect(() => {
    void loadAll();
    const timer = setInterval(() => void loadAll({ silent: true }), POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [loadAll]);

  const handleToggleAutoRotate = async (next) => {
    const previous = autoRotateEnabled;
    setAutoRotateEnabled(next);
    setRotateSaving(true);
    try {
      await updateAutoRotateSettings({ enabled: next });
    } catch (err) {
      setAutoRotateEnabled(previous);
      if (!handleAuthFailure(err)) setError(err?.message || 'Gagal menyimpan pengaturan auto-rotate.');
    } finally {
      setRotateSaving(false);
    }
  };

  const handleTogglePindahSaatPutus = async (next) => {
    const previous = pindahSaatPutus;
    setPindahSaatPutus(next);
    setRotateSaving(true);
    try {
      await updateAutoRotateSettings({ pindahSaatPutus: next });
    } catch (err) {
      setPindahSaatPutus(previous);
      if (!handleAuthFailure(err)) setError(err?.message || 'Gagal menyimpan pengaturan pindah antrean.');
    } finally {
      setRotateSaving(false);
    }
  };

  // ---------- Filter scope data (Personal vs Global untuk Admin) ----------
  const filteredSessions = useMemo(() => {
    if (!isAdmin || adminScope === 'all') return sessions;
    return sessions.filter((s) => s.userId === currentUser?.id);
  }, [sessions, isAdmin, adminScope, currentUser]);

  const filteredMessages = useMemo(() => {
    if (!isAdmin || adminScope === 'all') return messages;
    const mySessionIds = new Set(filteredSessions.map((s) => s.id));
    return messages.filter(
      (m) => m.userId === currentUser?.id || (m.sessionId && mySessionIds.has(m.sessionId))
    );
  }, [messages, filteredSessions, isAdmin, adminScope, currentUser]);

  // ---------- Metrik dari statistik wa-api ----------
  const campaignNameByBatch = useMemo(() => {
    const map = new Map();
    (campaigns || []).forEach((c) => {
      if (c?.batchId) map.set(c.batchId, c.name);
      if (c?.id != null) map.set(`camp_${c.id}`, c.name);
    });
    return map;
  }, [campaigns]);

  const derived = useMemo(() => {
    const buckets = Array.isArray(stats?.buckets) ? stats.buckets : [];
    const byStatus = stats?.byStatus || {};
    const startOfToday = awalHari(Date.now()).getTime();
    const todayBuckets = buckets.filter((b) => Date.parse(b.at) >= startOfToday);

    // Bucket memakai waktu masuk antrean dan status pesan saat ini.
    const sentToday = todayBuckets.reduce((acc, b) => acc + sumStatuses(b, SUCCESS_STATUSES), 0);
    const failedToday = todayBuckets.reduce((acc, b) => acc + sumStatuses(b, FAILURE_STATUSES), 0);
    const queued = sumStatuses(byStatus, QUEUED_STATUSES);

    // Ringkasan periode terpilih.
    const ok = sumStatuses(byStatus, SUCCESS_STATUSES);
    const fail = sumStatuses(byStatus, FAILURE_STATUSES);
    const delivered = (Number(byStatus.delivered) || 0) + (Number(byStatus.read) || 0);
    const read = Number(byStatus.read) || 0;
    const prevBy = prevStats?.byStatus || null;
    const prevOk = prevBy ? sumStatuses(prevBy, SUCCESS_STATUSES) : null;
    const prevFail = prevBy ? sumStatuses(prevBy, FAILURE_STATUSES) : null;
    const prevDelivered = prevBy ? (Number(prevBy.delivered) || 0) + (Number(prevBy.read) || 0) : null;
    const prevRead = prevBy ? Number(prevBy.read) || 0 : null;

    const periode = {
      ok,
      fail,
      cancelled: Number(byStatus.cancelled) || 0,
      failRate: persen(fail, ok + fail),
      deliveredRate: persen(delivered, ok),
      readRate: persen(read, ok),
      prev: prevBy
        ? {
            ok: prevOk,
            failRate: persen(prevFail, prevOk + prevFail),
            deliveredRate: persen(prevDelivered, prevOk),
            readRate: persen(prevRead, prevOk),
          }
        : null,
    };

    // Per hari lokal: bucket per jam dijumlah ke hari tempat jam itu jatuh.
    const perHariMap = new Map();
    for (const b of buckets) {
      const k = kunciHari(new Date(b.at));
      const cur = perHariMap.get(k) || { ok: 0, fail: 0 };
      cur.ok += sumStatuses(b, SUCCESS_STATUSES);
      cur.fail += sumStatuses(b, FAILURE_STATUSES);
      perHariMap.set(k, cur);
    }
    const daily = [];
    const tiapLabel = rentang <= 7 ? 1 : rentang <= 14 ? 2 : 5;
    for (let i = rentang - 1; i >= 0; i -= 1) {
      const d = awalHari(Date.now() - i * DAY_MS);
      const k = kunciHari(d);
      const v = perHariMap.get(k) || { ok: 0, fail: 0 };
      const idx = rentang - 1 - i;
      const tanggal = `${d.getDate()} ${BULAN[d.getMonth()]}`;
      daily.push({
        key: k,
        label: i === 0 ? 'Hari ini' : (idx % tiapLabel === (rentang - 1) % tiapLabel ? tanggal : ''),
        title: d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' }),
        values: v,
      });
    }

    // 24 jam terakhir per jam (jam lokal).
    const hourly = buckets.slice(-24).map((b, i, arr) => {
      const d = new Date(b.at);
      const jam = `${String(d.getHours()).padStart(2, '0')}.00`;
      return {
        key: b.at,
        label: i === arr.length - 1 ? 'Kini' : d.getHours() % 3 === 0 ? jam : '',
        title: `${d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}, ${jam}`,
        values: { ok: sumStatuses(b, SUCCESS_STATUSES), fail: sumStatuses(b, FAILURE_STATUSES) },
      };
    });
    const sibuk = hourly.reduce((m, h) => (h.values.ok + h.values.fail > (m ? m.values.ok + m.values.fail : 0) ? h : m), null);

    // Rincian status periode.
    const rincian = [
      { key: 'read', label: 'Dibaca', value: Number(byStatus.read) || 0, hint: 'Penerima membuka pesan (centang biru)' },
      { key: 'delivered', label: 'Diterima, belum dibaca', value: Number(byStatus.delivered) || 0, hint: 'Sampai di HP penerima' },
      { key: 'sent', label: 'Terkirim ke server WhatsApp', value: Number(byStatus.sent) || 0, hint: 'Belum ada konfirmasi sampai' },
      { key: 'failed', label: 'Gagal', value: Number(byStatus.failed) || 0, color: 'var(--color-chart-fail)' },
      { key: 'invalid', label: 'Nomor tidak valid / tidak terdaftar', value: (Number(byStatus.invalid_number) || 0) + (Number(byStatus.not_registered) || 0), color: 'var(--color-chart-fail)' },
      { key: 'queued', label: 'Masih antre', value: sumStatuses(byStatus, QUEUED_STATUSES), color: 'var(--color-ink-faint)' },
      { key: 'cancelled', label: 'Dibatalkan', value: Number(byStatus.cancelled) || 0, color: 'var(--color-ink-faint)' },
    ];

    const batches = (Array.isArray(stats?.batches) ? stats.batches : []).slice(0, 6).map((b) => ({
      id: b.batchId,
      name: campaignNameByBatch.get(b.batchId) || `Broadcast ${b.batchId}`,
      total: b.total,
      done: sumStatuses(b.byStatus, SUCCESS_STATUSES),
      failed: sumStatuses(b.byStatus, FAILURE_STATUSES),
      pending: sumStatuses(b.byStatus, QUEUED_STATUSES),
      createdAt: b.lastAt ? String(b.lastAt).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(b.lastAt) ? '' : 'Z') : null,
    }));

    const recent = filteredMessages.slice(0, 8);

    return {
      connectedCount: filteredSessions.filter((s) => s.status === 'connected').length,
      totalSessionsCount: filteredSessions.length,
      sentToday,
      failedToday,
      queued,
      periode,
      daily,
      hourly,
      sibuk,
      rincian,
      batches,
      recent,
    };
  }, [stats, prevStats, rentang, filteredMessages, filteredSessions, campaignNameByBatch]);

  // Broadcast milik dashboard (tabel wa_campaigns) per status.
  const broadcastStat = useMemo(() => {
    const hitung = { idle: 0, in_progress: 0, paused: 0, completed: 0, failed: 0 };
    (campaigns || []).forEach((c) => {
      if (c?.status in hitung) hitung[c.status] += 1;
    });
    return { total: (campaigns || []).length, ...hitung };
  }, [campaigns]);

  // Nilai kuota dari wa-api sudah efektif: bila periode lewat, usedInPeriod = 0
  // dan quotaResetAt = null (periode baru mulai saat pesan berikutnya dikirim).
  const quotaLimit = usage?.quotaLimit ?? 0;
  const usedInPeriod = usage?.usedInPeriod ?? 0;
  // remainingInPeriod null = tanpa batas (admin). Field yang tidak ada (wa-api
  // lama) tidak dianggap tanpa batas: sisa dihitung dari limit - pemakaian.
  const isUnlimited = usage ? usage.remainingInPeriod === null : false;
  const remainingInPeriod = typeof usage?.remainingInPeriod === 'number'
    ? usage.remainingInPeriod
    : Math.max(0, quotaLimit - usedInPeriod);
  const quotaPercent = quotaLimit > 0 ? Math.min(100, ((quotaLimit - remainingInPeriod) / quotaLimit) * 100) : 0;

  const gantiRentang = (n) => {
    setRentang(n);
    if (typeof window !== 'undefined') localStorage.setItem(STORAGE_RENTANG, String(n));
  };

  /**
   * Hal yang perlu ditindak pengguna, urut dari yang paling menghambat kirim.
   * Kosong = semua normal.
   */
  const perhatian = useMemo(() => {
    const out = [];
    if (!loading && filteredSessions.length === 0) {
      out.push({ tone: 'danger', text: 'Belum ada nomor WhatsApp. Hubungkan nomor lewat panel wa-api sebelum mengirim broadcast.' });
    } else {
      const putus = filteredSessions.filter((s) => s.status !== 'connected');
      if (putus.length > 0 && derived.connectedCount === 0) {
        out.push({ tone: 'danger', text: 'Tidak ada nomor yang terhubung. Broadcast tidak bisa dikirim sampai nomor tersambung lagi.' });
      } else if (putus.length > 0) {
        out.push({ tone: 'warn', text: `${putus.length} nomor terputus: ${putus.map((x) => x.name || x.id).slice(0, 3).join(', ')}${putus.length > 3 ? ', …' : ''}. Pesan untuk nomor ini tertahan.` });
      }
      const berisiko = filteredSessions.filter((s) => (s.riskScore || 0) >= 60);
      if (berisiko.length > 0) {
        out.push({ tone: 'warn', text: `Skor risiko tinggi pada ${berisiko.map((x) => x.name || x.id).join(', ')}. Kurangi volume atau beri jeda lebih panjang.` });
      }
    }
    if (usage && !isUnlimited && quotaLimit > 0) {
      if (remainingInPeriod <= 0) {
        out.push({ tone: 'danger', text: 'Kuota pengiriman habis. Pesan baru ditolak sampai periode kuota berikutnya.' });
      } else if (quotaPercent >= 80) {
        out.push({ tone: 'warn', text: `Kuota tinggal ${formatNumber(remainingInPeriod)} pesan (${Math.round(100 - quotaPercent)}%).` });
      }
    }
    const tutupHariIni = derived.sentToday + derived.failedToday;
    if (tutupHariIni >= 10 && derived.failedToday / tutupHariIni > 0.1) {
      out.push({ tone: 'warn', text: `${fmtPersen(persen(derived.failedToday, tutupHariIni))} pesan hari ini gagal. Periksa nomor tujuan di antrean broadcast.` });
    }
    if (broadcastStat.paused > 0) {
      out.push({ tone: 'info', text: `${broadcastStat.paused} broadcast sedang dijeda.`, aksi: 'broadcast' });
    }
    return out;
  }, [loading, filteredSessions, derived, usage, isUnlimited, quotaLimit, remainingInPeriod, quotaPercent, broadcastStat]);

  const p = derived.periode;
  const labelRentang = `${rentang} hari terakhir`;

  return (
    <div className="space-y-5">
      {/* Header + aksi cepat */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-surface p-4 rounded-lg border border-line">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-base font-bold text-ink dark:text-white">
              Dashboard Broadcast & CRM
            </h1>
            {isAdmin && (
              <Badge
                variant="outline"
                className={`text-[10px] font-semibold tracking-wide ${
                  adminScope === 'me'
                    ? 'text-brand-deep border-brand-line bg-brand-wash'
                    : 'text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40'
                }`}
              >
                {adminScope === 'me' ? 'Scope: Akun Saya (Personal)' : `Scope: Semua Pengguna (${sessions.length} Sesi Total)`}
              </Badge>
            )}
          </div>
          <p className="text-xs text-ink-muted mt-0.5">
            {isAdmin
              ? (adminScope === 'me'
                  ? 'Menampilkan ringkasan metrik, antrean, dan log pesan milik akun admin'
                  : 'Menampilkan data agregat gabungan dari seluruh pengguna sistem di gateway')
              : 'Data live dari WhatsApp API Gateway'}
            {lastSync ? `, sinkron ${formatClock(lastSync.toISOString())} WIB` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isAdmin && (
            <div className="flex items-center p-0.5 bg-surface-alt rounded-lg border border-line">
              <button
                type="button"
                onClick={() => handleScopeChange('me')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                  adminScope === 'me'
                    ? 'bg-surface text-ink font-semibold shadow-xs border border-line/60'
                    : 'text-ink-muted hover:text-ink'
                }`}
                title="Tampilkan hanya data dan sesi kepemilikan admin sendiri"
              >
                <User className="w-3.5 h-3.5 text-brand-deep" />
                <span>Akun Saya</span>
              </button>
              <button
                type="button"
                onClick={() => handleScopeChange('all')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                  adminScope === 'all'
                    ? 'bg-surface text-ink font-semibold shadow-xs border border-line/60'
                    : 'text-ink-muted hover:text-ink'
                }`}
                title="Tampilkan data agregat seluruh pengguna di gateway"
              >
                <Globe className="w-3.5 h-3.5 text-indigo-500" />
                <span>Semua Pengguna</span>
              </button>
            </div>
          )}

          <div className="flex items-center p-0.5 bg-surface-alt rounded-lg border border-line" role="group" aria-label="Rentang statistik">
            {PILIHAN_RENTANG.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => gantiRentang(n)}
                aria-pressed={rentang === n}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all cursor-pointer ${
                  rentang === n ? 'bg-surface text-ink font-semibold shadow-xs border border-line/60' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {n} hari
              </button>
            ))}
          </div>

          <Button
            onClick={() => loadAll()}
            variant="outline"
            size="sm"
            className="text-xs"
            disabled={loading}
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1 text-ink-soft ${loading ? 'animate-spin' : ''}`} />
            <span>Muat Ulang</span>
          </Button>

          <Button onClick={() => onNavigate('broadcast')} variant="default" size="sm" className="text-xs">
            <Plus className="w-3.5 h-3.5 mr-1" />
            <span>Buat Blast Baru</span>
          </Button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-clay-wash  border border-clay-line text-xs text-clay-deep">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
          <span>{error}</span>
        </div>
      )}

      {/* Perlu perhatian */}
      {perhatian.length > 0 && (
        <section className="bg-surface rounded-lg border border-line p-3.5" aria-label="Perlu perhatian">
          <h2 className="text-[11px] font-bold text-ink uppercase tracking-wider mb-2">Perlu perhatian</h2>
          <ul className="space-y-1.5">
            {perhatian.map((it, i) => (
              <li
                key={i}
                className={`flex items-start gap-2 text-xs rounded-md px-2.5 py-1.5 border ${
                  it.tone === 'danger'
                    ? 'bg-clay-wash border-clay-line text-clay-deep'
                    : it.tone === 'warn'
                    ? 'bg-honey-wash border-honey-line text-honey-deep'
                    : 'bg-sea-wash border-sea-line text-sea-deep'
                }`}
              >
                {it.tone === 'info' ? <Info className="w-3.5 h-3.5 shrink-0 mt-px" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />}
                <span className="flex-1">{it.text}</span>
                {it.aksi && (
                  <button type="button" onClick={() => onNavigate(it.aksi)} className="shrink-0 font-semibold underline-offset-2 hover:underline cursor-pointer">
                    Buka
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Kondisi sekarang */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-surface p-3.5 rounded-lg border border-line">
          <span className="text-[11px] font-medium text-ink-muted flex items-center gap-1.5">
            <Send className="w-3 h-3" /> Terkirim hari ini
          </span>
          <div className="text-xl font-bold text-ink mt-1">{formatNumber(derived.sentToday)}</div>
          <div className="text-[10px] text-ink-faint mt-0.5">
            {derived.failedToday > 0 ? `${formatNumber(derived.failedToday)} gagal` : 'Tidak ada yang gagal'}
          </div>
        </div>

        <div className="bg-surface p-3.5 rounded-lg border border-line">
          <span className="text-[11px] font-medium text-ink-muted flex items-center gap-1.5">
            <Radio className="w-3 h-3" /> Antrean aktif
          </span>
          <div className="text-xl font-bold text-ink mt-1">{formatNumber(derived.queued)}</div>
          <div className="text-[10px] text-ink-faint mt-0.5">Menunggu, jeda, atau sedang dikirim</div>
        </div>

        <div className="bg-surface p-3.5 rounded-lg border border-line">
          <span className="text-[11px] font-medium text-ink-muted flex items-center gap-1.5">
            <Megaphone className="w-3 h-3" /> Broadcast
          </span>
          <div className="text-xl font-bold text-ink mt-1">
            {broadcastStat.in_progress}
            <span className="text-xs font-normal text-ink-faint"> berjalan</span>
          </div>
          <div className="text-[10px] text-ink-faint mt-0.5">
            {broadcastStat.paused} dijeda · {broadcastStat.idle} draf · {broadcastStat.completed} selesai
          </div>
        </div>

        <div className="bg-surface p-3.5 rounded-lg border border-line">
          <span className="text-[11px] font-medium text-ink-muted flex items-center gap-1.5">
            <Smartphone className="w-3 h-3" /> Nomor terhubung
          </span>
          <div className="text-xl font-bold text-ink mt-1 flex items-center gap-2">
            <span>
              {derived.connectedCount}
              <span className="text-xs font-normal text-ink-faint"> / {filteredSessions.length}</span>
            </span>
            {derived.connectedCount > 0 && <span className="w-2 h-2 rounded-full bg-leaf" aria-hidden="true" />}
          </div>
          <div className="text-[10px] text-ink-faint mt-0.5">{autoRotateEnabled ? 'Auto-rotate aktif' : 'Pilih nomor manual'}</div>
        </div>
      </div>

      {/* Kinerja periode */}
      <section className="bg-surface rounded-lg border border-line p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-1">
          <div>
            <h2 className="text-xs font-bold text-ink uppercase tracking-wider">Kinerja pengiriman</h2>
            <p className="text-[11px] text-ink-muted">
              {labelRentang}, dibandingkan {rentang} hari sebelumnya. Status pesan dihitung per waktu masuk antrean.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile
            icon={Send}
            label="Pesan berhasil"
            value={formatNumber(p.ok)}
            delta={p.prev ? deltaPersen(p.ok, p.prev.ok) : null}
            naikBaik
            catatan={p.prev ? `${formatNumber(p.prev.ok)} periode lalu` : 'Belum ada pembanding'}
          />
          <KpiTile
            icon={CheckCheck}
            label="Sampai ke penerima"
            value={fmtPersen(p.deliveredRate)}
            delta={p.prev ? selisihPoin(p.deliveredRate, p.prev.deliveredRate) : null}
            naikBaik
            catatan="Diterima atau dibaca, dari pesan berhasil"
          />
          <KpiTile
            icon={Eye}
            label="Dibaca"
            value={fmtPersen(p.readRate)}
            delta={p.prev ? selisihPoin(p.readRate, p.prev.readRate) : null}
            naikBaik
            catatan="Dari pesan berhasil"
          />
          <KpiTile
            icon={CircleSlash}
            label="Gagal"
            value={fmtPersen(p.failRate)}
            delta={p.prev ? selisihPoin(p.failRate, p.prev.failRate) : null}
            naikBaik={false}
            catatan={`${formatNumber(p.fail)} pesan gagal`}
          />
        </div>

        <div className="min-w-0">
          <h3 className="text-[11px] font-semibold text-ink mb-1">Pesan per hari</h3>
          <StackedColumns data={derived.daily} series={SERI_KIRIM} height={170} labelKolom="Tanggal" kosong="Belum ada pesan pada rentang ini." />
        </div>
      </section>

      {/* Status pesan + 24 jam terakhir */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <section className="bg-surface rounded-lg border border-line p-4 min-w-0">
          <h2 className="text-xs font-bold text-ink uppercase tracking-wider">Status pesan</h2>
          <p className="text-[11px] text-ink-muted mb-3">
            {formatNumber(derived.rincian.reduce((a, r) => a + r.value, 0))} pesan, {labelRentang}
          </p>
          <BarList items={derived.rincian} />
        </section>

        <section className="lg:col-span-2 bg-surface rounded-lg border border-line p-4 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-ink uppercase tracking-wider">Aktivitas 24 jam terakhir</h2>
              <p className="text-[11px] text-ink-muted">
                {derived.sibuk
                  ? `Paling sibuk pukul ${derived.sibuk.title.split(', ')[1]} (${formatNumber(derived.sibuk.values.ok + derived.sibuk.values.fail)} pesan).`
                  : 'Belum ada pesan dalam 24 jam terakhir.'}
              </p>
            </div>
          </div>
          <div className="mt-2">
            <StackedColumns data={derived.hourly} series={SERI_KIRIM} height={210} labelKolom="Jam" kosong="Belum ada pesan dalam 24 jam terakhir." />
          </div>
        </section>
      </div>

      {/* Tabel sesi WhatsApp */}
      <div className="bg-surface  rounded-lg border border-line border-line overflow-hidden ">
        <div className="p-3.5 border-b border-line border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-brand-deep" />
              <h2 className="text-xs font-bold text-ink dark:text-white uppercase tracking-wider">
                Daftar Sesi WhatsApp (WA API Gateway)
              </h2>
              <Badge variant="outline" className="text-[10px]">
                {derived.connectedCount} Online
              </Badge>
            </div>
            <p className="text-[11px] text-ink-muted text-ink-muted mt-0.5">
              Sesi yang terhubung ke akun Anda beserta status anti-ban terakhir
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex items-center justify-between gap-3 bg-shell bg-surface px-3 py-1.5 rounded-lg border border-line border-line">
            <div className="flex items-center gap-2">
              <RefreshCw
                className={`w-3.5 h-3.5 ${autoRotateEnabled ? 'text-brand' : 'text-ink-faint'} ${rotateSaving ? 'animate-spin' : ''}`}
                style={{ animationDuration: '6s' }}
              />
              <div>
                <span className="text-[11px] font-semibold text-ink text-ink-soft block leading-tight">
                  Auto-Rotate Sesi
                </span>
                <span className="text-[9px] text-ink-faint block">
                  {autoRotateEnabled ? 'Rotasi nomor otomatis saat blast' : 'Gunakan nomor spesifik yang dipilih'}
                </span>
              </div>
            </div>
            <Switch checked={autoRotateEnabled} onCheckedChange={handleToggleAutoRotate} disabled={rotateSaving} />
          </div>

          <div className="flex items-center justify-between gap-3 bg-surface px-3 py-1.5 rounded-lg border border-line">
            <div>
              <span className="text-[11px] font-semibold text-ink-soft block leading-tight">
                Pindahkan antrean saat sesi putus
              </span>
              <span className="text-[9px] text-ink-faint block max-w-[15rem]">
                {pindahSaatPutus
                  ? 'Pesan Auto-Rotate dipindah ke nomor lain setelah 30 menit putus (langsung bila logout)'
                  : 'Mati: pesan menunggu nomor yang putus'}
              </span>
            </div>
            <Switch
              checked={pindahSaatPutus}
              onCheckedChange={handleTogglePindahSaatPutus}
              disabled={rotateSaving}
              aria-label="Pindahkan antrean saat sesi putus"
            />
          </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-ink-soft text-ink-soft min-w-[760px]">
            <thead className="bg-shell bg-surface text-ink-soft text-ink-muted uppercase text-[10px] tracking-wider font-semibold border-b border-line border-line">
              <tr>
                <th className="py-2.5 px-4">Nama Sesi / Label</th>
                <th className="py-2.5 px-4">Nomor WhatsApp</th>
                <th className="py-2.5 px-4">Status Koneksi</th>
                <th className="py-2.5 px-4">Total Terkirim</th>
                <th className="py-2.5 px-4">Delay Pacing</th>
                <th className="py-2.5 px-4">Profil & Warm-Up</th>
                <th className="py-2.5 px-4">Anti-Ban Risk</th>
                <th className="py-2.5 px-4 text-right">Peran Pengiriman</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filteredSessions.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-6 px-4 text-center text-ink-faint text-[11px]">
                    {loading
                      ? 'Memuat sesi dari wa-api...'
                      : (isAdmin && adminScope === 'me'
                          ? 'Belum ada sesi WhatsApp milik admin sendiri. Buat sesi di panel atau alihkan ke mode "Semua Pengguna" untuk melihat sesi pengguna lain.'
                          : 'Belum ada sesi WhatsApp pada akun ini.')}
                  </td>
                </tr>
              )}
              {filteredSessions.map((s) => {
                const isConn = s.status === 'connected';
                const risk = s.riskScore || 0;
                return (
                  <tr key={s.id} className="hover:bg-surface-alt/60 transition-colors">
                    <td className="py-3 px-4 font-semibold text-ink text-ink">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Smartphone className="w-3.5 h-3.5 text-ink-faint shrink-0" />
                        <span>{s.name}</span>
                        {isAdmin && adminScope === 'all' && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded font-normal text-ink-muted bg-surface-alt border border-line">
                            {s.owner?.name || (s.userId === currentUser?.id ? 'Admin (Saya)' : s.userId || 'Sistem')}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-ink-faint mt-0.5">{s.id}</div>
                    </td>
                    <td className="py-3 px-4 font-medium text-brand-deep">
                      +{s.phone}
                    </td>
                    <td className="py-3 px-4">
                      {isConn ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-deep">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Connected</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-500">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>{s.status}</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-ink text-ink-soft">
                      {formatNumber(s.metrics?.totalSent ?? 0)} pesan
                      <div className="text-[10px] text-ink-faint mt-0.5">
                        {formatNumber(s.metrics?.totalDelivered ?? 0)} delivered
                      </div>
                    </td>
                    <td className="py-3 px-4 text-ink text-ink-soft">
                      {(s.metrics?.avgPacingDelaySec ?? 0).toFixed(1)}s
                    </td>
                    <td className="py-3 px-4">
                      {s.numberProfile === 'fresh' ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-honey-wash text-honey-deep border border-honey-line/60">
                          <span>🟡 Fresh (H-{s.warmupDay || 1})</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-brand-wash text-brand-deep border border-brand-line">
                          <span>🟢 Mature Uncapped</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        risk < 30
                          ? 'bg-brand-wash  text-leaf-deep'
                          : 'bg-honey-wash  text-honey-deep'
                      }`}>
                        {risk} / 100
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {autoRotateEnabled ? (
                        <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-brand-wash  text-brand-deep border border-brand-line ">
                          <RefreshCw className="w-2.5 h-2.5" />
                          <span>Auto-Pool</span>
                        </span>
                      ) : (
                        <span className="text-[10px] text-ink-faint">Manual Pick</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Riwayat batch & log pesan terbaru */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <div className="bg-surface  rounded-lg border border-line border-line overflow-hidden ">
          <div className="p-3.5 border-b border-line border-line flex items-center justify-between">
            <div>
              <h2 className="text-xs font-bold text-ink dark:text-white uppercase tracking-wider">
                Batch Broadcast Terbaru
              </h2>
              <p className="text-[11px] text-ink-muted text-ink-muted">
                Dari statistik wa-api, {labelRentang}
              </p>
            </div>
            <Button onClick={() => onNavigate('broadcast')} variant="outline" size="sm" className="text-xs h-7">
              <span>Buka Blast Engine</span>
              <ArrowRight className="w-3 h-3 ml-1" />
            </Button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-ink-soft text-ink-soft min-w-[560px]">
              <thead className="bg-shell bg-surface text-ink-soft text-ink-muted uppercase text-[10px] tracking-wider font-semibold border-b border-line border-line">
                <tr>
                  <th className="py-2.5 px-4">Broadcast</th>
                  <th className="py-2.5 px-4">Progres</th>
                  <th className="py-2.5 px-4 text-right">Waktu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {derived.batches.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-6 px-4 text-center text-ink-faint text-[11px]">
                      {isAdmin && adminScope === 'me'
                        ? `Belum ada broadcast yang dikirim dari akun admin dalam ${labelRentang}.`
                        : `Belum ada broadcast dalam ${labelRentang}.`}
                    </td>
                  </tr>
                )}
                {derived.batches.map((b) => (
                  <tr key={b.id} className="hover:bg-surface-alt/60 transition-colors">
                    <td className="py-3 px-4 font-semibold text-ink text-ink">
                      <div>{b.name}</div>
                      <div className="text-[10px] text-ink-faint font-mono mt-0.5">
                        {b.id}{b.pending > 0 ? ` · ${b.pending} masih antre` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 w-48">
                      <div className="flex items-center justify-between text-[10px] mb-1">
                        <span className="text-brand-deep font-semibold">
                          {b.done} / {b.total}
                        </span>
                        {b.failed > 0 && <span className="text-rose-500">{b.failed} gagal</span>}
                      </div>
                      <Progress value={(b.done / (b.total || 1)) * 100} className="h-2" />
                    </td>
                    <td className="py-3 px-4 text-right text-[10px] text-ink-muted text-ink-muted">
                      {formatClock(b.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-surface  rounded-lg border border-line border-line overflow-hidden ">
          <div className="p-3.5 border-b border-line border-line">
            <h2 className="text-xs font-bold text-ink dark:text-white uppercase tracking-wider">
              Log Pesan Terbaru
            </h2>
            <p className="text-[11px] text-ink-muted text-ink-muted">
              Status riil dari antrean wa-api, termasuk jeda pacing yang diterapkan
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-ink-soft text-ink-soft min-w-[560px]">
              <thead className="bg-shell bg-surface text-ink-soft text-ink-muted uppercase text-[10px] tracking-wider font-semibold border-b border-line border-line">
                <tr>
                  <th className="py-2.5 px-4">Tujuan</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Jeda</th>
                  <th className="py-2.5 px-4 text-right">Waktu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {derived.recent.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 px-4 text-center text-ink-faint text-[11px]">
                      {loading
                        ? 'Memuat log pesan...'
                        : (isAdmin && adminScope === 'me'
                            ? 'Belum ada riwayat pesan yang dikirim dari akun admin.'
                            : 'Belum ada pesan dikirim dari akun ini.')}
                    </td>
                  </tr>
                )}
                {derived.recent.map((m) => (
                  <tr key={m.id} className="hover:bg-surface-alt/60 transition-colors">
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-1.5 text-ink text-ink flex-wrap">
                        <span>+{m.to}</span>
                        {isAdmin && adminScope === 'all' && m.userId && (
                          <span className="text-[9px] px-1 py-0.2 rounded text-ink-faint bg-surface-alt border border-line">
                            {m.userId === currentUser?.id ? 'Admin (Saya)' : m.userId}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-ink-faint truncate max-w-[220px]">
                        {m.text || m.caption || m.mode}
                      </div>
                    </td>
                    <td className={`py-2.5 px-4 text-[11px] font-medium ${statusClass(m.status)}`}>
                      {statusLabel(m.status)}
                    </td>
                    <td className="py-2.5 px-4 text-ink text-ink-soft">
                      {Number(m.jitterDelayMs) > 0 ? `${(Number(m.jitterDelayMs) / 1000).toFixed(1)}s` : '-'}
                    </td>
                    <td className="py-2.5 px-4 text-right text-[10px] text-ink-muted text-ink-muted">
                      {formatClock(m.timestamp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
