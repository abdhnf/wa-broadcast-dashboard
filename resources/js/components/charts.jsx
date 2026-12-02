import React, { useId, useState } from 'react';
import { formatNumber } from '../lib/api';

/**
 * Grafik ringan tanpa pustaka tambahan (HTML + CSS), dipakai di Dashboard.
 *
 * Aturan tampilan: batang maks 24px dengan ujung membulat 4px dan pangkal rata,
 * celah 2px antar-segmen, garis bantu tipis, legenda untuk ≥2 seri, tooltip saat
 * hover/fokus, dan tabel data sebagai alternatif (tombol "Lihat tabel").
 * Warna seri memakai token --color-chart-* yang sudah diuji buta warna.
 */

/** Langkah sumbu yang "bulat": 1, 2, 5 × 10^n. */
function langkahBulat(maks, jumlahGaris = 4) {
  if (maks <= 0) return 1;
  const kasar = maks / jumlahGaris;
  const pangkat = 10 ** Math.floor(Math.log10(kasar));
  const n = kasar / pangkat;
  const kali = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return Math.max(1, kali * pangkat);
}

function ringkasAngka(n) {
  if (n >= 10_000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '')}K`;
  return formatNumber(n);
}

export function Legend({ series }) {
  return (
    <ul className="flex items-center gap-3 text-[10px] text-ink-muted">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: s.color }} aria-hidden="true" />
          <span>{s.label}</span>
        </li>
      ))}
    </ul>
  );
}

function TabelData({ data, series, labelKolom }) {
  return (
    <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-line">
      <table className="w-full text-[11px] text-ink-soft">
        <thead className="bg-surface-sunken text-ink-muted sticky top-0">
          <tr>
            <th className="text-left font-medium px-3 py-1.5">{labelKolom}</th>
            {series.map((s) => (
              <th key={s.key} className="text-right font-medium px-3 py-1.5">{s.label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {data.map((d) => (
            <tr key={d.key}>
              <td className="px-3 py-1">{d.title || d.label}</td>
              {series.map((s) => (
                <td key={s.key} className="px-3 py-1 text-right font-mono">{formatNumber(d.values[s.key] || 0)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Kolom bertumpuk satu sumbu.
 * data: [{ key, label (sumbu x, boleh kosong), title (tooltip), values: { [seriesKey]: n } }]
 * series: [{ key, label, color }] urut dari pangkal ke atas.
 */
export function StackedColumns({ data, series, height = 160, labelKolom = 'Waktu', kosong = 'Belum ada data.' }) {
  const [aktif, setAktif] = useState(null);
  const [tabel, setTabel] = useState(false);
  const idJudul = useId();

  const totalOf = (d) => series.reduce((a, s) => a + (Number(d.values[s.key]) || 0), 0);
  const maksData = Math.max(0, ...data.map(totalOf));
  const langkah = langkahBulat(maksData);
  const maks = Math.max(langkah, Math.ceil(maksData / langkah) * langkah);
  const garis = [];
  for (let v = 0; v <= maks; v += langkah) garis.push(v);
  const semuaNol = maksData === 0;
  const d = aktif != null ? data[aktif] : null;

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2">
        {series.length > 1 ? <Legend series={series} /> : <span />}
        <button
          type="button"
          onClick={() => setTabel((v) => !v)}
          className="text-[10px] text-ink-muted hover:text-ink underline-offset-2 hover:underline cursor-pointer"
          aria-expanded={tabel}
          aria-controls={idJudul}
        >
          {tabel ? 'Lihat grafik' : 'Lihat tabel'}
        </button>
      </div>

      {tabel ? (
        <div id={idJudul}>
          <TabelData data={data} series={series} labelKolom={labelKolom} />
        </div>
      ) : (
        <div id={idJudul} className="relative flex gap-2 pt-4">
          {/* Sumbu Y */}
          <div className="relative w-8 shrink-0 text-[9px] text-ink-faint font-mono" style={{ height }}>
            {garis.map((v) => (
              <span key={v} className="absolute right-0 -translate-y-1/2" style={{ bottom: `${(v / maks) * 100}%` }}>
                {ringkasAngka(v)}
              </span>
            ))}
          </div>

          <div className="relative flex-1 min-w-0">
            {/* Garis bantu */}
            <div className="absolute inset-x-0 top-0 pointer-events-none" style={{ height }}>
              {garis.map((v) => (
                <div
                  key={v}
                  className={`absolute inset-x-0 h-px ${v === 0 ? 'bg-line-strong' : 'bg-line/70'}`}
                  style={{ bottom: `${(v / maks) * 100}%` }}
                />
              ))}
            </div>

            {semuaNol && (
              <div className="absolute inset-x-0 top-0 flex items-center justify-center text-[11px] text-ink-faint" style={{ height }}>
                {kosong}
              </div>
            )}

            {/* Kolom */}
            <div className="relative flex items-end" style={{ height }} onMouseLeave={() => setAktif(null)}>
              {data.map((item, i) => {
                const total = totalOf(item);
                let sisa = total;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className="relative flex-1 h-full flex items-end justify-center cursor-default focus:outline-none group"
                    onMouseEnter={() => setAktif(i)}
                    onFocus={() => setAktif(i)}
                    onBlur={() => setAktif(null)}
                    aria-label={`${item.title || item.label}: ${series.map((s) => `${s.label} ${item.values[s.key] || 0}`).join(', ')}`}
                  >
                    {aktif === i && <span className="absolute inset-y-0 inset-x-px bg-ink/5 rounded" aria-hidden="true" />}
                    <span className="relative flex flex-col-reverse w-full max-w-[24px] mx-px gap-[2px]" style={{ height: `${(total / maks) * 100}%` }}>
                      {series.map((s) => {
                        const v = Number(item.values[s.key]) || 0;
                        if (v <= 0) return null;
                        sisa -= v;
                        const paling = sisa <= 0; // segmen teratas: ujung membulat
                        return (
                          <span
                            key={s.key}
                            className={`block w-full ${paling ? 'rounded-t' : ''} group-focus-visible:opacity-80`}
                            style={{ background: s.color, flexGrow: v, flexBasis: 0, minHeight: 2 }}
                          />
                        );
                      })}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Label sumbu X */}
            <div className="flex mt-1">
              {data.map((item) => (
                <span key={item.key} className="flex-1 text-center text-[9px] text-ink-faint whitespace-nowrap overflow-visible">
                  {item.label}
                </span>
              ))}
            </div>

            {/* Tooltip */}
            {d && (
              <div
                className="absolute z-10 -top-1 pointer-events-none px-2.5 py-1.5 rounded-lg border border-line bg-surface shadow-md text-[10px] text-ink-soft min-w-[120px]"
                style={{
                  left: `${((aktif + 0.5) / data.length) * 100}%`,
                  transform: `translateX(${aktif / data.length > 0.6 ? '-100%' : aktif / data.length < 0.2 ? '0' : '-50%'})`,
                }}
                role="status"
              >
                <div className="font-semibold text-ink mb-0.5">{d.title || d.label}</div>
                {[...series].reverse().map((s) => (
                  <div key={s.key} className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
                      {s.label}
                    </span>
                    <span className="font-mono text-ink">{formatNumber(d.values[s.key] || 0)}</span>
                  </div>
                ))}
                {series.length > 1 && (
                  <div className="flex justify-between gap-3 border-t border-line mt-1 pt-1">
                    <span>Total</span>
                    <span className="font-mono text-ink">{formatNumber(totalOf(d))}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Batang horizontal satu warna (besaran), nilai di ujung batang.
 * items: [{ key, label, value, hint? }]
 */
export function BarList({ items, color = 'var(--color-chart-ok)', total }) {
  const maks = Math.max(1, ...items.map((i) => i.value));
  const jumlah = total ?? items.reduce((a, i) => a + i.value, 0);
  return (
    <ul className="space-y-2.5">
      {items.map((it) => {
        const persen = jumlah > 0 ? (it.value / jumlah) * 100 : 0;
        return (
          <li key={it.key} title={it.hint}>
            <div className="flex items-baseline justify-between gap-2 text-[11px] mb-1">
              <span className="text-ink-soft">{it.label}</span>
              <span className="text-ink font-mono">
                {formatNumber(it.value)}
                <span className="text-ink-faint ml-1.5">{jumlah > 0 ? `${persen.toFixed(persen < 10 && persen > 0 ? 1 : 0)}%` : ''}</span>
              </span>
            </div>
            <div className="h-2 rounded-full bg-surface-alt overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{ width: `${it.value > 0 ? Math.max(1.5, (it.value / maks) * 100) : 0}%`, background: it.color || color }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
