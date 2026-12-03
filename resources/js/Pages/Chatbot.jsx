import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  RefreshCw,
  Plus,
  Edit2,
  Trash2,
  FileText,
  Image,
  MapPin,
  Layers,
  AlertTriangle,
  Send,
  Search,
  Info,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Switch } from '../components/ui/Switch';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../components/ui/Dialog';
import { WhatsAppBubblePreview } from '../components/WhatsAppBubblePreview';
import {
  createChatbotFlow,
  deleteChatbotFlow,
  fetchChatbotFlows,
  testChatbot,
  updateChatbotFlow,
} from '../lib/api';
import { JENIS_COCOK, balasanAturan, balasanDariTemplate, labelCocok } from '../lib/chatbot';

/**
 * Aturan balas otomatis (chatbot) milik akun ini di wa-api.
 *
 * Aturan disimpan di wa-api, bukan di MySQL dashboard: bot berjalan di gateway
 * dan harus tetap membalas walau dashboard mati. Balasan bisa diambil dari
 * template; isi template disalin ke aturan, dan salinan itu diperbarui oleh
 * CrmController setiap kali template diubah.
 *
 * Alur bertingkat (menu bernomor) hanya ditampilkan; mengubahnya dilakukan di
 * panel wa-api yang punya editor langkah.
 */

const FORM_KOSONG = {
  name: '',
  matchType: 'keyword',
  matchValue: '',
  sessionId: '',
  priority: '100',
  cooldownSeconds: '0',
  sumber: 'template', // 'template' | 'teks' | 'tetap' (balasan lama dibiarkan)
  templateId: '',
  replyText: '',
};

const IKON_JENIS = { text: FileText, media: Image, location: MapPin };
const LABEL_JENIS = { text: 'Teks', media: 'Media', location: 'Lokasi' };

function ringkasBalasan(b) {
  if (!b) return '';
  if (b.type === 'location') {
    return [b.location?.name, b.location?.address].filter(Boolean).join(' · ') || `${b.location?.latitude}, ${b.location?.longitude}`;
  }
  return b.text || b.fileName || b.mediaUrl || '';
}

function urutkan(flows) {
  // Urutan sama dengan gateway: aturan khusus nomor dulu, lalu prioritas kecil.
  return [...flows].sort((a, b) =>
    (a.sessionId ? 0 : 1) - (b.sessionId ? 0 : 1) || a.priority - b.priority || a.name.localeCompare(b.name));
}

export function ChatbotPage({ templates = [], sessions = [], onTemplatesRefresh }) {
  const [flows, setFlows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [cari, setCari] = useState('');
  const [busyId, setBusyId] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editFlow, setEditFlow] = useState(null);
  const [form, setForm] = useState(FORM_KOSONG);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [hapusTarget, setHapusTarget] = useState(null);

  const [ujiSesi, setUjiSesi] = useState('');
  const [ujiTeks, setUjiTeks] = useState('');
  const [ujiHasil, setUjiHasil] = useState(null);
  const [ujiBusy, setUjiBusy] = useState(false);

  const templateMap = useMemo(() => new Map(templates.map((t) => [String(t.id), t])), [templates]);
  const sesiMap = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  const namaSesi = (id) => sesiMap.get(id)?.name || id;

  const muat = useCallback(async (signal) => {
    setLoading(true);
    setErrorMsg('');
    try {
      setFlows(await fetchChatbotFlows({ signal }));
    } catch (err) {
      if (err?.name !== 'AbortError') setErrorMsg(err?.message || 'Gagal memuat aturan chatbot.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    void muat(ctrl.signal);
    return () => ctrl.abort();
  }, [muat]);

  const sesiUji = ujiSesi || sessions[0]?.id || '';

  const daftar = useMemo(() => {
    const q = cari.trim().toLowerCase();
    const terurut = urutkan(flows);
    if (!q) return terurut;
    return terurut.filter((f) =>
      [f.name, f.matchValue, f.templateTitle, ringkasBalasan(balasanAturan(f))]
        .some((v) => String(v || '').toLowerCase().includes(q)));
  }, [flows, cari]);

  const jumlahAktif = flows.filter((f) => f.enabled).length;
  const jumlahTemplate = flows.filter((f) => f.templateId).length;
  const jumlahYatim = flows.filter((f) => f.templateId && !templateMap.has(String(f.templateId))).length;

  // ---------------------------------------------------------------- Form

  const bukaTambah = () => {
    setEditFlow(null);
    setForm({ ...FORM_KOSONG, templateId: templates[0] ? String(templates[0].id) : '', sumber: templates.length ? 'template' : 'teks' });
    setFormError('');
    setFormOpen(true);
  };

  const bukaUbah = (f) => {
    const b = balasanAturan(f);
    let sumber = 'tetap';
    if (f.templateId) sumber = 'template';
    else if (b.type === 'text') sumber = 'teks';
    setEditFlow(f);
    setForm({
      name: f.name,
      matchType: f.matchType,
      matchValue: f.matchValue,
      sessionId: f.sessionId || '',
      priority: String(f.priority ?? 100),
      cooldownSeconds: String(f.cooldownSeconds ?? 0),
      sumber,
      // Template yang sudah dihapus tetap terpilih supaya operator melihat
      // bahwa ia harus memilih pengganti, bukan diam-diam berganti template.
      templateId: f.templateId ? String(f.templateId) : (templates[0] ? String(templates[0].id) : ''),
      replyText: b.type === 'text' ? b.text || '' : '',
    });
    setFormError('');
    setFormOpen(true);
  };

  const ubahForm = (k, v) => {
    setForm((s) => ({ ...s, [k]: v }));
    // Galat lama menyesatkan begitu operator mulai memperbaikinya.
    setFormError('');
  };

  const templateDipilih = form.sumber === 'template' ? templateMap.get(form.templateId) : null;

  const validasi = () => {
    if (!form.name.trim()) return 'Nama aturan wajib diisi.';
    if (!form.matchValue.trim()) return 'Pemicu wajib diisi.';
    if (form.matchType === 'regex') {
      try { new RegExp(form.matchValue); } catch { return 'Pola regex tidak valid.'; }
    }
    const p = Number(form.priority);
    if (!Number.isInteger(p) || p < 0 || p > 10000) return 'Prioritas harus bilangan bulat 0–10000.';
    const c = Number(form.cooldownSeconds);
    if (!Number.isInteger(c) || c < 0 || c > 86400) return 'Jeda balas ulang harus 0–86400 detik.';
    if (form.sumber === 'template') {
      if (!templateDipilih) return 'Pilih template yang masih ada.';
      if (templateDipilih.messageType === 'media' && !templateDipilih.mediaUrl) return 'Template media ini belum punya berkas.';
    }
    if (form.sumber === 'teks' && !form.replyText.trim()) return 'Teks balasan wajib diisi.';
    return '';
  };

  const simpan = async () => {
    const galat = validasi();
    if (galat) { setFormError(galat); return; }
    const payload = {
      name: form.name.trim(),
      matchType: form.matchType,
      matchValue: form.matchValue.trim(),
      sessionId: form.sessionId || null,
      priority: Number(form.priority),
      cooldownSeconds: Number(form.cooldownSeconds),
    };
    if (form.sumber === 'template') {
      Object.assign(payload, {
        replyMessage: balasanDariTemplate(templateDipilih),
        templateId: String(templateDipilih.id),
        templateTitle: templateDipilih.title,
      });
    } else if (form.sumber === 'teks') {
      Object.assign(payload, { replyText: form.replyText, replyMessage: null, replyMediaUrl: null, templateId: null });
    }

    setSaving(true);
    setFormError('');
    try {
      if (editFlow) {
        const res = await updateChatbotFlow(editFlow.id, payload);
        if (res?.flow) setFlows((prev) => prev.map((f) => (f.id === editFlow.id ? res.flow : f)));
      } else {
        const baru = await createChatbotFlow({ ...payload, enabled: true });
        if (baru) setFlows((prev) => [...prev, baru]);
      }
      setFormOpen(false);
    } catch (err) {
      setFormError(err?.message || 'Gagal menyimpan aturan.');
    } finally {
      setSaving(false);
    }
  };

  // ---------------------------------------------------------------- Aksi baris

  const ubahStatus = async (f, aktif) => {
    setBusyId(f.id);
    setFlows((prev) => prev.map((x) => (x.id === f.id ? { ...x, enabled: aktif } : x)));
    try {
      await updateChatbotFlow(f.id, { enabled: aktif });
    } catch (err) {
      setFlows((prev) => prev.map((x) => (x.id === f.id ? { ...x, enabled: f.enabled } : x)));
      setErrorMsg(err?.message || 'Gagal mengubah status aturan.');
    } finally {
      setBusyId('');
    }
  };

  const hapus = async () => {
    if (!hapusTarget) return;
    setBusyId(hapusTarget.id);
    try {
      await deleteChatbotFlow(hapusTarget.id);
      setFlows((prev) => prev.filter((f) => f.id !== hapusTarget.id));
      setHapusTarget(null);
    } catch (err) {
      setErrorMsg(err?.message || 'Gagal menghapus aturan.');
    } finally {
      setBusyId('');
    }
  };

  const uji = async (e) => {
    e.preventDefault();
    if (!ujiTeks.trim() || !sesiUji) return;
    setUjiBusy(true);
    try {
      setUjiHasil({ teks: ujiTeks, ...(await testChatbot({ sessionId: sesiUji, text: ujiTeks })) });
    } catch (err) {
      setUjiHasil({ teks: ujiTeks, galat: err?.message || 'Simulasi gagal.' });
    } finally {
      setUjiBusy(false);
    }
  };

  // ---------------------------------------------------------------- Render

  const th = 'py-2.5 px-3 font-semibold';
  const td = 'py-2.5 px-3 align-middle';

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface p-4 rounded-lg border border-line">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-base font-bold text-ink">
            <Bot className="h-5 w-5 text-brand" /> Chatbot
          </h1>
          <p className="mt-1 text-xs text-ink-soft">
            Balas otomatis pesan pribadi yang cocok dengan pemicu. Balasan bisa diambil dari template.
          </p>
        </div>
        <div className="flex items-center gap-2 sm:shrink-0">
          <Button variant="secondary" onClick={() => { void muat(); void onTemplatesRefresh?.(); }} disabled={loading} className="flex-1 sm:flex-none">
            <RefreshCw className={loading ? 'animate-spin' : ''} /> Muat ulang
          </Button>
          <Button onClick={bukaTambah} className="flex-1 sm:flex-none">
            <Plus /> Tambah aturan
          </Button>
        </div>
      </div>

      <dl className="grid grid-cols-3 rounded-lg border border-line bg-surface divide-x divide-line text-center sm:text-left">
        <div className="px-3 sm:px-4 py-2.5">
          <dt className="text-[11px] text-ink-muted">Aturan aktif</dt>
          <dd className="text-sm font-bold text-ink tabular-nums">{jumlahAktif}<span className="text-xs font-normal text-ink-muted"> / {flows.length}</span></dd>
        </div>
        <div className="px-3 sm:px-4 py-2.5">
          <dt className="text-[11px] text-ink-muted">Pakai template</dt>
          <dd className="text-sm font-bold text-ink tabular-nums">{jumlahTemplate}</dd>
        </div>
        <div className="px-3 sm:px-4 py-2.5">
          <dt className="text-[11px] text-ink-muted">Template hilang</dt>
          <dd className={`text-sm font-bold tabular-nums ${jumlahYatim ? 'text-clay-deep' : 'text-ink'}`}>{jumlahYatim}</dd>
        </div>
      </dl>

      {errorMsg && (
        <div role="alert" className="rounded-md border border-clay-line bg-clay-wash px-3 py-2 text-sm text-clay-deep">
          {errorMsg}
        </div>
      )}

      <div className="bg-surface rounded-lg border border-line overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 border-b border-line">
          <label className="relative block w-full sm:max-w-xs">
            <span className="sr-only">Cari aturan</span>
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-faint" />
            <input
              value={cari}
              onChange={(e) => setCari(e.target.value)}
              placeholder="Cari nama, pemicu, atau template…"
              className="h-9 w-full rounded-md border border-line bg-surface pl-8 pr-2 text-xs"
            />
          </label>
          <p className="text-[11px] text-ink-muted">
            Diperiksa dari atas: aturan khusus nomor dulu, lalu prioritas terkecil.
          </p>
        </div>

        <div className="relative overflow-x-auto overscroll-x-contain">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="bg-surface-sunken text-ink-muted text-[11px] whitespace-nowrap border-b border-line">
              <tr>
                <th className={`${th} sticky left-0 z-10 bg-surface-sunken`}>Aturan</th>
                <th className={th}>Pemicu</th>
                <th className={th}>Balasan</th>
                <th className={`${th} text-right`}>Prioritas</th>
                <th className={th}>Status</th>
                <th className={th}><span className="sr-only">Aksi</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading && flows.length === 0 ? (
                <tr><td colSpan={6} className="py-8 text-center text-ink-faint">Memuat aturan…</td></tr>
              ) : daftar.length === 0 ? (
                <tr>
                  {/* Teks dibatasi lebar layar, bukan lebar tabel (820px): di HP
                      kalimatnya tidak terpotong di luar area yang terlihat. */}
                  <td colSpan={6} className="p-0">
                    <p className="sticky left-0 w-[min(100vw-3rem,100%)] px-4 py-8 text-center text-ink-faint">
                    {flows.length === 0 ? 'Belum ada aturan. Tambahkan satu, misalnya kata kunci "harga" yang dijawab template daftar harga.' : 'Tidak ada aturan yang cocok dengan pencarian.'}
                    </p>
                  </td>
                </tr>
              ) : daftar.map((f) => {
                const b = balasanAturan(f);
                const bertingkat = Array.isArray(f.steps) && f.steps.length > 0;
                const Ikon = bertingkat ? Layers : IKON_JENIS[b.type] || FileText;
                const yatim = f.templateId && !templateMap.has(String(f.templateId));
                return (
                  <tr key={f.id} className={`group hover:bg-surface-alt/60 transition-colors ${f.enabled ? '' : 'text-ink-muted'}`}>
                    <td className={`${td} sticky left-0 z-[1] bg-surface group-hover:bg-surface-alt transition-colors shadow-[4px_0_6px_-4px_rgba(0,0,0,0.18)] md:shadow-none`}>
                      <span className={`block max-w-[160px] sm:max-w-[220px] truncate font-semibold ${f.enabled ? 'text-ink' : ''}`} title={f.name}>{f.name}</span>
                      <span className="block text-[10px] text-ink-muted">{f.sessionId ? namaSesi(f.sessionId) : 'Semua nomor'}</span>
                    </td>
                    <td className={td}>
                      <span className="block text-[10px] text-ink-muted">{labelCocok(f.matchType)}</span>
                      <code className="block max-w-[160px] truncate font-mono text-[11px]" title={f.matchValue}>{f.matchValue}</code>
                    </td>
                    <td className={td}>
                      <span className="flex flex-wrap items-center gap-1">
                        <Badge variant={bertingkat ? 'info' : b.type === 'text' ? 'secondary' : b.type === 'media' ? 'warning' : 'success'}>
                          <Ikon className="h-3 w-3" />
                          {bertingkat ? `Alur ${f.steps.length} langkah` : LABEL_JENIS[b.type] || b.type}
                        </Badge>
                        {f.templateId && (
                          yatim ? (
                            <Badge variant="destructive" title="Template asal sudah dihapus. Pilih template pengganti.">
                              <AlertTriangle className="h-3 w-3" /> Template dihapus
                            </Badge>
                          ) : (
                            <Badge variant="brand" title="Isi balasan ikut berubah saat template diubah.">
                              {templateMap.get(String(f.templateId))?.title || f.templateTitle}
                            </Badge>
                          )
                        )}
                      </span>
                      <span className="mt-0.5 block max-w-[280px] truncate text-[11px] text-ink-soft" title={ringkasBalasan(b)}>
                        {bertingkat ? 'Kelola langkah menu di panel wa-api' : ringkasBalasan(b)}
                      </span>
                    </td>
                    <td className={`${td} text-right font-mono tabular-nums`}>{f.priority}</td>
                    <td className={td}>
                      <span className="inline-flex items-center gap-2">
                        <Switch
                          checked={Boolean(f.enabled)}
                          disabled={busyId === f.id}
                          onCheckedChange={(v) => void ubahStatus(f, v)}
                          aria-label={`${f.enabled ? 'Nonaktifkan' : 'Aktifkan'} ${f.name}`}
                        />
                        <span className={`text-[11px] ${f.enabled ? 'text-brand-deep font-medium' : 'text-ink-muted'}`}>{f.enabled ? 'Aktif' : 'Nonaktif'}</span>
                      </span>
                    </td>
                    <td className={`${td} text-right whitespace-nowrap`}>
                      <span className="inline-flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 hover:text-sea"
                          onClick={() => bukaUbah(f)}
                          disabled={bertingkat}
                          title={bertingkat ? 'Alur bertingkat diubah di panel wa-api' : 'Ubah aturan'}
                          aria-label={`Ubah ${f.name}`}
                        >
                          <Edit2 />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 hover:text-clay"
                          onClick={() => setHapusTarget(f)}
                          title="Hapus aturan"
                          aria-label={`Hapus ${f.name}`}
                        >
                          <Trash2 />
                        </Button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Simulasi: aturan mana yang menjawab, tanpa mengirim pesan. */}
      <form onSubmit={uji} className="bg-surface rounded-lg border border-line p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">Coba aturan</h2>
          <p className="text-[11px] text-ink-muted">Ketik seperti pelanggan. Tidak ada pesan yang dikirim.</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <select
            value={sesiUji}
            onChange={(e) => setUjiSesi(e.target.value)}
            className="h-10 sm:h-9 w-full sm:w-auto sm:max-w-[220px] rounded-md border border-line bg-surface px-2 text-sm sm:text-xs"
            aria-label="Nomor untuk simulasi"
          >
            {sessions.length === 0 && <option value="">Belum ada nomor</option>}
            {sessions.map((s) => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
          </select>
          <input
            value={ujiTeks}
            onChange={(e) => setUjiTeks(e.target.value)}
            placeholder="mis. berapa harganya?"
            className="h-10 sm:h-9 w-full min-w-0 sm:flex-1 rounded-md border border-line bg-surface px-3 text-sm sm:text-xs"
            aria-label="Pesan contoh"
          />
          <Button type="submit" disabled={ujiBusy || !ujiTeks.trim() || !sesiUji} className="h-10 sm:h-9">
            <Send /> Coba
          </Button>
        </div>
        {ujiHasil && (
          <div className="rounded-md border border-line bg-surface-sunken px-3 py-2 text-xs" role="status">
            {ujiHasil.galat ? (
              <span className="text-clay-deep">{ujiHasil.galat}</span>
            ) : ujiHasil.optOut ? (
              <span>“{ujiHasil.teks}” adalah kata berhenti: kontak ini tidak akan dibalas bot lagi.</span>
            ) : ujiHasil.matched ? (
              <span className="space-y-1 block">
                <span className="block text-ink-muted">Dijawab aturan <b className="text-ink">{ujiHasil.flowName}</b>:</span>
                <span className="block whitespace-pre-wrap text-ink">
                  {ujiHasil.replyMessage?.type === 'media' && <Badge variant="warning" className="mr-1"><Image className="h-3 w-3" /> {ujiHasil.replyMessage.mediaType}</Badge>}
                  {ujiHasil.replyMessage?.type === 'location' && <Badge variant="success" className="mr-1"><MapPin className="h-3 w-3" /> Lokasi</Badge>}
                  {ringkasBalasan(ujiHasil.replyMessage) || ujiHasil.reply}
                </span>
              </span>
            ) : (
              <span className="text-ink-muted">Tidak dibalas: tidak ada aturan yang cocok ({ujiHasil.totalAturanDiperiksa} aturan aktif diperiksa).</span>
            )}
          </div>
        )}
      </form>

      {/* Form tambah / ubah aturan */}
      <Dialog open={formOpen} onOpenChange={(v) => { if (!saving) setFormOpen(v); }}>
        {/* Kepala & tombol tetap di tempat; hanya isi form yang digulir. Tanpa
            ini Simpan/Batal ikut tergulir keluar layar di HP. */}
        <DialogContent className="max-w-2xl w-[calc(100%-1.5rem)] sm:w-full max-h-[calc(100dvh-1.5rem)] flex flex-col gap-0 p-0 overflow-hidden">
          <DialogHeader className="shrink-0 px-5 sm:px-6 pt-5 pb-3 pr-12 border-b border-line">
            <DialogTitle>{editFlow ? 'Ubah aturan' : 'Tambah aturan'}</DialogTitle>
            <p className="text-xs text-ink-muted">Perubahan berlaku untuk pesan masuk berikutnya.</p>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4">
          <div className="grid gap-3 sm:grid-cols-2 text-xs">
            <label className="sm:col-span-2 block space-y-1">
              <span className="font-semibold text-ink-soft">Nama aturan</span>
              <input value={form.name} onChange={(e) => ubahForm('name', e.target.value)} maxLength={120} className="h-9 w-full rounded-md border border-line bg-surface px-3" placeholder="mis. Info harga" />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-ink-soft">Cara mencocokkan</span>
              <select value={form.matchType} onChange={(e) => ubahForm('matchType', e.target.value)} className="h-9 w-full rounded-md border border-line bg-surface px-2">
                {JENIS_COCOK.map((j) => <option key={j.value} value={j.value}>{j.label}</option>)}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-ink-soft">Pemicu</span>
              <input value={form.matchValue} onChange={(e) => ubahForm('matchValue', e.target.value)} maxLength={500} className="h-9 w-full rounded-md border border-line bg-surface px-3 font-mono" placeholder={form.matchType === 'keyword' ? 'harga,biaya,tarif' : ''} />
              <span className="block text-[11px] text-ink-muted">{JENIS_COCOK.find((j) => j.value === form.matchType)?.hint}</span>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-ink-soft">Berlaku untuk</span>
              <select value={form.sessionId} onChange={(e) => ubahForm('sessionId', e.target.value)} className="h-9 w-full rounded-md border border-line bg-surface px-2">
                <option value="">Semua nomor</option>
                {sessions.map((s) => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
                {form.sessionId && !sesiMap.has(form.sessionId) && <option value={form.sessionId}>{form.sessionId}</option>}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold text-ink-soft">Prioritas</span>
                <input type="number" min={0} max={10000} value={form.priority} onChange={(e) => ubahForm('priority', e.target.value)} className="h-9 w-full rounded-md border border-line bg-surface px-3" />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-ink-soft">Jeda ulang (dtk)</span>
                <input type="number" min={0} max={86400} value={form.cooldownSeconds} onChange={(e) => ubahForm('cooldownSeconds', e.target.value)} className="h-9 w-full rounded-md border border-line bg-surface px-3" />
              </label>
              <span className="col-span-2 -mt-1 text-[11px] text-ink-muted">Prioritas kecil diperiksa dulu. Jeda: kontak yang sama tidak dibalas aturan ini lagi selama itu.</span>
            </div>

            <fieldset className="sm:col-span-2 space-y-2 rounded-md border border-line p-3">
              <legend className="px-1 font-semibold text-ink-soft">Balasan</legend>
              <div className="flex flex-wrap gap-3">
                {[
                  ['template', 'Dari template'],
                  ['teks', 'Teks manual'],
                  ...(form.sumber === 'tetap' ? [['tetap', 'Biarkan seperti sekarang']] : []),
                ].map(([v, l]) => (
                  <label key={v} className="inline-flex items-center gap-1.5">
                    <input type="radio" name="sumber" value={v} checked={form.sumber === v} onChange={() => ubahForm('sumber', v)} />
                    {l}
                  </label>
                ))}
              </div>

              {form.sumber === 'template' && (
                templates.length === 0 ? (
                  <p className="text-[11px] text-ink-muted">Belum ada template. Buat dulu di menu Templates.</p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <select value={form.templateId} onChange={(e) => ubahForm('templateId', e.target.value)} className="h-9 w-full rounded-md border border-line bg-surface px-2" aria-label="Template balasan">
                        {!templateDipilih && <option value={form.templateId}>{editFlow?.templateTitle ? `${editFlow.templateTitle} (dihapus)` : 'Pilih template'}</option>}
                        {templates.map((t) => <option key={t.id} value={String(t.id)}>{t.title} · {LABEL_JENIS[t.messageType] || t.messageType}</option>)}
                      </select>
                      <p className="flex gap-1.5 text-[11px] text-ink-muted">
                        <Info className="h-3.5 w-3.5 shrink-0 mt-px" />
                        <span>Mengubah template nanti ikut mengubah balasan ini. <code>{'{{nama}}'}</code> diisi nama profil WhatsApp pengirim; field kontak lain tidak tersedia untuk bot dan dikosongkan.</span>
                      </p>
                      {templateDipilih?.mediaEphemeral && (
                        <p className="text-[11px] text-clay-deep">Media template ini sudah kedaluwarsa. Unggah ulang di menu Templates.</p>
                      )}
                    </div>
                    {templateDipilih && (
                      <div className="max-h-64 overflow-y-auto rounded-md">
                        <WhatsAppBubblePreview
                          content={templateDipilih.messageType === 'location' ? '' : templateDipilih.content}
                          mediaUrl={templateDipilih.messageType === 'media' ? templateDipilih.mediaUrl : null}
                          mediaType={templateDipilih.mediaType || 'image'}
                          location={templateDipilih.messageType === 'location' ? templateDipilih.location : null}
                          sampleData={{ name: 'Budi', nama: 'Budi' }}
                        />
                      </div>
                    )}
                  </div>
                )
              )}

              {form.sumber === 'teks' && (
                <textarea
                  value={form.replyText}
                  onChange={(e) => ubahForm('replyText', e.target.value)}
                  rows={4}
                  maxLength={4000}
                  className="w-full rounded-md border border-line bg-surface p-2"
                  placeholder="Halo {{nama}}, terima kasih sudah menghubungi kami."
                  aria-label="Teks balasan"
                />
              )}

              {form.sumber === 'tetap' && editFlow && (
                <p className="text-[11px] text-ink-muted">
                  Balasan {LABEL_JENIS[balasanAturan(editFlow).type]?.toLowerCase()} ini dibuat di panel wa-api: “{ringkasBalasan(balasanAturan(editFlow))}”. Pilih template atau teks untuk menggantinya.
                </p>
              )}
            </fieldset>
          </div>

          </div>

          {/* Di luar area gulir supaya galat selalu terlihat di dekat tombol Simpan. */}
          {formError && <p role="alert" className="shrink-0 px-5 sm:px-6 pt-2 text-xs text-clay-deep">{formError}</p>}

          <DialogFooter className="shrink-0 px-5 sm:px-6 py-3 pt-3 flex-row justify-end gap-2">
            <Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>Batal</Button>
            <Button onClick={() => void simpan()} disabled={saving}>{saving ? 'Menyimpan…' : 'Simpan'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(hapusTarget)} onOpenChange={(v) => { if (!v) setHapusTarget(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Hapus aturan?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-ink-soft">
            Aturan <b>{hapusTarget?.name}</b> dihapus dari wa-api dan tidak membalas lagi. Template yang dipakainya tidak ikut terhapus.
          </p>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setHapusTarget(null)}>Batal</Button>
            <Button variant="destructive" onClick={() => void hapus()} disabled={busyId === hapusTarget?.id}>Hapus</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
