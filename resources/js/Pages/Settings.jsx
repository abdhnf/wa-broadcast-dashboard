import React, { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Check,
  Eye,
  EyeOff,
  Server,
  AlertCircle,
  ExternalLink,
  Smartphone,
  User,
  Webhook,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { fetchSessions, getApiConfig } from '../lib/api';
import { resolveWaPanelUrl } from '../lib/endpoints';

/**
 * Halaman Info Koneksi.
 *
 * Hanya menampilkan, tidak mengubah apa pun. Pengaturan gateway (login Google,
 * Turnstile, pendaftaran, URL dashboard, mail) milik wa-api dan diubah lewat
 * panelnya; dulu halaman ini menyalin sebagian form itu, dan salinannya keliru
 * (origin/callback Google menunjuk ke dashboard, beberapa field tidak ada).
 * Sekarang halaman ini menjawab tiga pertanyaan saja: dashboard terhubung ke
 * gateway mana, dengan akun dan kunci apa, dan alamat apa yang perlu
 * didaftarkan di wa-api.
 */

const STATUS_SESI = {
  connected: { label: 'Terhubung', tone: 'text-brand-deep border-brand-line bg-brand-wash' },
  connecting: { label: 'Menghubungkan', tone: 'text-honey border-honey-line bg-honey-wash' },
  qr: { label: 'Menunggu QR', tone: 'text-honey border-honey-line bg-honey-wash' },
};

function labelSesi(status) {
  return STATUS_SESI[status] || { label: 'Terputus', tone: 'text-ink-muted border-line bg-surface-alt' };
}

/** Kunci tersamar: cukup untuk mengenali kunci mana yang dipakai. */
function samarkanKunci(kunci) {
  if (!kunci) return '';
  if (kunci.length <= 12) return '•'.repeat(kunci.length);
  return `${kunci.slice(0, 8)}${'•'.repeat(12)}${kunci.slice(-4)}`;
}

function BarisSalin({ label, value, display, mono = true, hint, copied, onCopy, children }) {
  return (
    <div>
      <span className="text-[11px] font-medium text-ink-muted block mb-1">{label}</span>
      <div className="flex items-center gap-1.5">
        <div
          className={`flex-1 min-w-0 h-8 px-3 rounded-lg bg-shell border border-line text-xs text-ink-soft flex items-center ${
            mono ? 'font-mono' : ''
          }`}
        >
          <span className="truncate">{display ?? value ?? '-'}</span>
        </div>
        {children}
        {value && (
          <button
            type="button"
            onClick={onCopy}
            className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-lg border border-line text-ink-faint hover:text-ink cursor-pointer"
            aria-label={`Salin ${label}`}
            title={`Salin ${label}`}
          >
            {copied ? <Check className="w-3.5 h-3.5 text-brand-deep" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>
      {hint && <p className="text-[10px] text-ink-faint mt-1">{hint}</p>}
    </div>
  );
}

export function SettingsPage({ user, sessions = [] }) {
  const [feedback, setFeedback] = useState(null);
  const [testing, setTesting] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [copiedField, setCopiedField] = useState(null);

  const apiConfig = getApiConfig();
  const apiKey = user?.apiKey || apiConfig?.apiKey || '';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const panelUrl = resolveWaPanelUrl();
  const webhookUrl = origin ? `${origin}/api/wa/webhook` : '';

  const salin = (teks, kolom) => {
    navigator.clipboard?.writeText(teks);
    setCopiedField(kolom);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleTestConnection = async () => {
    setFeedback(null);
    setTesting(true);
    const mulai = performance.now();
    try {
      const list = await fetchSessions();
      const ms = Math.round(performance.now() - mulai);
      const terhubung = list.filter((s) => s.status === 'connected').length;
      setFeedback({
        tone: 'success',
        message: `Terhubung ke ${apiConfig?.base || 'wa-api'} dalam ${ms} ms. ${list.length} sesi pada akun ini, ${terhubung} terhubung.`,
      });
    } catch (err) {
      setFeedback({ tone: 'error', message: err?.message || 'Tidak bisa menghubungi wa-api.' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-line">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink dark:text-white">Info Koneksi</h1>
          <p className="text-xs text-ink-muted mt-0.5">
            Gateway, akun, dan alamat integrasi yang dipakai dashboard ini. Pengaturan gateway diubah di panel wa-api.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={handleTestConnection} variant="outline" size="sm" disabled={testing}>
            <Server className="w-3.5 h-3.5 mr-1 text-brand-deep" />
            <span>{testing ? 'Menguji...' : 'Test Koneksi'}</span>
          </Button>
          <Button asChild variant="default" size="sm">
            <a href={`${panelUrl}`} target="_blank" rel="noreferrer">
              <ExternalLink className="w-3.5 h-3.5 mr-1" />
              <span>Buka Panel wa-api</span>
            </a>
          </Button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          className={`p-3 rounded-lg border flex items-start gap-2.5 text-xs ${
            feedback.tone === 'success'
              ? 'bg-brand-wash border-brand-line text-brand-deep'
              : 'bg-clay-wash border-clay-line text-clay-deep'
          }`}
        >
          {feedback.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Gateway */}
        <section className="border border-line rounded-lg p-5 bg-surface space-y-4">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-brand-deep" />
            <h2 className="text-sm font-bold text-ink dark:text-white">Gateway wa-api</h2>
          </div>

          <BarisSalin
            label="URL API"
            value={apiConfig?.base || ''}
            hint="Dihubungi langsung oleh browser. Diatur lewat VITE_WA_API_BASE saat build, atau mengikuti host halaman ini."
            copied={copiedField === 'base'}
            onCopy={() => salin(apiConfig?.base || '', 'base')}
          />

          <BarisSalin
            label="API key"
            value={apiKey}
            display={showApiKey ? apiKey : samarkanKunci(apiKey)}
            hint="Didapat saat masuk lewat link peluncuran + PIN. Bila kunci di-rotate di panel, keluar lalu masuk ulang."
            copied={copiedField === 'key'}
            onCopy={() => salin(apiKey, 'key')}
          >
            {apiKey && (
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-lg border border-line text-ink-faint hover:text-ink cursor-pointer"
                aria-label={showApiKey ? 'Sembunyikan API key' : 'Tampilkan API key'}
              >
                {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            )}
          </BarisSalin>
        </section>

        {/* Akun */}
        <section className="border border-line rounded-lg p-5 bg-surface space-y-4">
          <div className="flex items-center gap-2">
            <User className="w-4 h-4 text-brand-deep" />
            <h2 className="text-sm font-bold text-ink dark:text-white">Akun</h2>
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs">
            <dt className="text-ink-muted">Nama</dt>
            <dd className="text-ink font-medium">{user?.name || '-'}</dd>
            <dt className="text-ink-muted">Email</dt>
            <dd className="text-ink">{user?.email || '-'}</dd>
            <dt className="text-ink-muted">Peran</dt>
            <dd>
              <Badge variant="outline" className="text-[10px] capitalize">{user?.role || 'user'}</Badge>
            </dd>
          </dl>

          <div>
            <span className="text-[11px] font-medium text-ink-muted flex items-center gap-1.5 mb-1.5">
              <Smartphone className="w-3.5 h-3.5" /> Sesi WhatsApp
            </span>
            {sessions.length === 0 ? (
              <p className="text-xs text-ink-faint">Belum ada sesi. Hubungkan nomor lewat panel wa-api.</p>
            ) : (
              <ul className="divide-y divide-line border border-line rounded-lg">
                {sessions.map((s) => {
                  const st = labelSesi(s.status);
                  return (
                    <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <span className="block font-medium text-ink truncate">{s.name || s.id}</span>
                        <span className="block font-mono text-[10px] text-ink-faint truncate">{s.phone || s.id}</span>
                      </div>
                      <span className={`shrink-0 text-[10px] px-2 py-0.5 rounded border ${st.tone}`}>{st.label}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Integrasi */}
        <section className="border border-line rounded-lg p-5 bg-surface space-y-4 lg:col-span-2">
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-brand-deep" />
            <h2 className="text-sm font-bold text-ink dark:text-white">Alamat yang didaftarkan di wa-api</h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <BarisSalin
              label="URL dashboard (link peluncuran)"
              value={origin}
              hint="Isi ke “URL Dashboard Blast” di Pengaturan panel wa-api, supaya tombol Blast App membuka dashboard ini."
              copied={copiedField === 'origin'}
              onCopy={() => salin(origin, 'origin')}
            />
            <BarisSalin
              label="URL webhook"
              value={webhookUrl}
              hint="Daftarkan di menu Webhook panel wa-api dengan event message.received dan message.status, lalu salin secret-nya ke WA_WEBHOOK_SECRET di .env dashboard. Dipakai untuk Reverse OTP dan statistik broadcast."
              copied={copiedField === 'webhook'}
              onCopy={() => salin(webhookUrl, 'webhook')}
            />
          </div>

          <p className="text-[11px] text-ink-muted">
            Media template disimpan di server dashboard dan diunduh wa-api dari alamat dashboard (APP_URL). Pastikan
            server wa-api bisa menjangkau alamat itu.
          </p>
        </section>
      </div>
    </div>
  );
}
