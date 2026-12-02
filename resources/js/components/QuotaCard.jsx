import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { Progress } from './ui/Progress';
import { fetchUsage, formatNumber } from '../lib/api';

const REFRESH_MS = 60_000;
const PERIODE_KUOTA = { daily: 'harian', weekly: 'mingguan', monthly: 'bulanan' };

/**
 * Kuota pengiriman akun (GET /usage wa-api), tampil di sidebar di atas info akun.
 *
 * Nilai dari wa-api sudah efektif: bila periode lewat, usedInPeriod = 0 dan
 * quotaResetAt = null (periode baru mulai saat pesan berikutnya).
 * remainingInPeriod null = tanpa batas (admin). Field yang tidak ada (wa-api
 * lama) tidak dianggap tanpa batas: sisa dihitung dari limit - pemakaian.
 *
 * `refreshKey` berubah (mis. pindah halaman) → kuota dimuat ulang.
 */
export function QuotaCard({ collapsed = false, refreshKey }) {
  const [usage, setUsage] = useState(null);

  const muat = useCallback(async (signal) => {
    try {
      const res = await fetchUsage({ signal });
      setUsage(res || null);
    } catch {
      // Diam: sesi berakhir ditangani app.jsx; gangguan sesaat cukup dicoba lagi.
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    void muat(ctrl.signal);
    const timer = setInterval(() => void muat(), REFRESH_MS);
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
  }, [muat, refreshKey]);

  if (!usage) return null;

  const quotaLimit = usage.quotaLimit ?? 0;
  const used = usage.usedInPeriod ?? 0;
  const unlimited = usage.remainingInPeriod === null;
  const sisa = typeof usage.remainingInPeriod === 'number' ? usage.remainingInPeriod : Math.max(0, quotaLimit - used);
  const persen = quotaLimit > 0 ? Math.min(100, ((quotaLimit - sisa) / quotaLimit) * 100) : 0;
  const periode = usage.quotaPeriod ? PERIODE_KUOTA[usage.quotaPeriod] || usage.quotaPeriod : '';
  const reset = usage.quotaResetAt
    ? new Date(usage.quotaResetAt).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    : null;
  const tone = unlimited ? 'text-ink' : sisa <= 0 ? 'text-clay-deep' : persen >= 80 ? 'text-honey-deep' : 'text-ink';
  const ringkas = unlimited
    ? 'Kuota tanpa batas'
    : `Kuota ${periode}: ${formatNumber(used)} / ${formatNumber(quotaLimit)}, sisa ${formatNumber(sisa)}${reset ? `, reset ${reset}` : ''}`;

  if (collapsed) {
    return (
      <div className="flex flex-col items-center gap-1" title={ringkas} aria-label={ringkas}>
        <BarChart3 className={`w-4 h-4 ${tone === 'text-ink' ? 'text-ink-faint' : tone}`} />
        <span className={`text-[9px] font-mono font-semibold ${tone}`}>
          {unlimited ? '∞' : `${Math.round(persen)}%`}
        </span>
      </div>
    );
  }

  return (
    <div className="p-2.5 rounded-lg border border-line bg-surface-sunken" aria-label={ringkas}>
      <div className="flex items-center justify-between gap-2 text-[10px] text-ink-muted">
        <span className="flex items-center gap-1 truncate">
          <BarChart3 className="w-3 h-3 shrink-0" />
          Kuota{periode ? ` ${periode}` : ''}
        </span>
        <span className={`font-mono font-semibold ${tone}`}>
          {unlimited ? 'Tanpa batas' : `${formatNumber(used)}/${formatNumber(quotaLimit)}`}
        </span>
      </div>
      <Progress value={unlimited ? 6 : persen} className="h-1.5 mt-1.5" />
      {!unlimited && (
        <div className="flex items-center justify-between gap-2 text-[9px] text-ink-faint mt-1">
          <span className={sisa <= 0 ? 'text-clay-deep font-semibold' : ''}>
            {sisa <= 0 ? 'Kuota habis' : `Sisa ${formatNumber(sisa)}`}
          </span>
          <span className="truncate">{reset ? `Reset ${reset}` : 'Periode baru saat kirim'}</span>
        </div>
      )}
    </div>
  );
}
