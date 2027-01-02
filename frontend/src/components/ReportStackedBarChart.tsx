import { useState } from 'react';
import { formatIDR } from '../utils/formatters';
import { CHART_SEGMENT_ORDER, CHART_SEGMENT_COLORS, CHART_SEGMENT_LABELS } from '../utils/reportChartSegments';
import type { ChartSegmentKey } from '../utils/reportChartSegments';

// Grafik batang bertumpuk 5 warna (brief 2 Jan 2027) -- SATU komponen
// dipakai Laporan Per Bulan (12 batang) dan Per Hari (satu batang per
// hari dalam bulan terpilih). Tanpa library grafik baru -- grafik yang
// sudah ada sebelumnya juga buatan sendiri (div/flexbox), bukan SVG/
// canvas library.

export type ChartBar = {
  key: string;
  axisLabel: string; // label pendek di bawah batang (mis. "Jan" atau "18")
  tooltipTitle: string; // label lengkap untuk tooltip/aria (mis. "Januari 2027" atau "Senin, 18 Januari 2027")
  values: Record<ChartSegmentKey, number>;
  total: number;
  // HP 360px: label sumbu dijarangkan untuk grafik harian (poin 3 brief)
  // -- batang tetap ada sebagai slot, cuma TEKS labelnya yang
  // disembunyikan di layar sempit lewat kelas responsive (bukan
  // dihilangkan dari DOM). Default true (grafik bulanan: label SELALU
  // tampil, tidak dijarangkan).
  alwaysShowAxisLabel?: boolean;
};

export function ReportStackedBarChart({
  bars,
  visibleSegments,
  selectedKey,
  onSelectKey,
  maxTotalOverride,
}: {
  bars: ChartBar[];
  visibleSegments: ChartSegmentKey[];
  selectedKey: string | null;
  onSelectKey: (key: string) => void;
  // Opsional -- default dihitung dari max(total) batang yang ditampilkan
  // (pola sama grafik lama, minimal 1 supaya tidak pernah dibagi nol).
  maxTotalOverride?: number;
}) {
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const maxTotal = maxTotalOverride ?? Math.max(1, ...bars.map((b) => b.total));
  // Tooltip (poin 3+4 brief): arahkan (hover) ATAU fokus keyboard (Tab)
  // menampilkan pratinjau tanpa mengubah pilihan permanen; ketuk/Enter
  // (onClick, juga terpicu oleh keyboard lewat elemen <button> native)
  // memilih batang itu secara permanen lewat onSelectKey.
  const activeKey = hoverKey ?? selectedKey;
  const activeBar = bars.find((b) => b.key === activeKey) ?? null;

  return (
    <div>
      {visibleSegments.length > 0 && (
        <div className="flex flex-wrap gap-3 mb-3" role="list" aria-label="Legenda warna grafik">
          {visibleSegments.map((seg) => (
            <span key={seg} role="listitem" className="flex items-center gap-1.5 text-[10px] text-[#6E6853] font-semibold">
              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: CHART_SEGMENT_COLORS[seg] }} aria-hidden="true" />
              {CHART_SEGMENT_LABELS[seg]}
            </span>
          ))}
        </div>
      )}

      <div className="flex items-end gap-1.5 h-36">
        {bars.map((bar) => {
          const isActive = bar.key === activeKey;
          const showLabel = bar.alwaysShowAxisLabel ?? true;
          return (
            <button
              key={bar.key}
              type="button"
              onClick={() => onSelectKey(bar.key)}
              onMouseEnter={() => setHoverKey(bar.key)}
              onMouseLeave={() => setHoverKey((k) => (k === bar.key ? null : k))}
              onFocus={() => setHoverKey(bar.key)}
              onBlur={() => setHoverKey((k) => (k === bar.key ? null : k))}
              title={`${bar.tooltipTitle}: ${formatIDR(bar.total)}`}
              aria-label={`${bar.tooltipTitle}: Total ${formatIDR(bar.total)}`}
              className="flex-1 flex flex-col items-center gap-1 group min-w-0"
            >
              <div className="w-full flex flex-col-reverse h-28 rounded-t bg-[#F1EEE2] overflow-hidden">
                {CHART_SEGMENT_ORDER.filter((seg) => visibleSegments.includes(seg)).map((seg) => {
                  const value = bar.values[seg] ?? 0;
                  const heightPct = (value / maxTotal) * 100;
                  if (heightPct <= 0) return null;
                  return (
                    <div
                      key={seg}
                      style={{ height: `${heightPct}%`, backgroundColor: CHART_SEGMENT_COLORS[seg] }}
                      className={`w-full transition ${isActive ? '' : 'opacity-90 group-hover:opacity-100'}`}
                    />
                  );
                })}
              </div>
              <span
                className={`text-[9px] font-bold ${isActive ? 'text-[#2B4739]' : 'text-[#6E6853]'} ${showLabel ? '' : 'hidden sm:inline'}`}
              >
                {bar.axisLabel}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tooltip (poin 3+4 brief) -- aria-live supaya pembaca layar ikut
          mengumumkan saat batang di-fokus/diarahkan, tanpa perlu hover
          mouse. Tinggi diminimum-kan supaya tidak melompat saat kosong. */}
      <div className="min-h-[18px] mt-2 text-[10px] text-[#26302B]" aria-live="polite">
        {activeBar && (
          <span className="font-semibold">
            {activeBar.tooltipTitle}:{' '}
            {visibleSegments
              .map((seg) => `${CHART_SEGMENT_LABELS[seg]} ${formatIDR(activeBar.values[seg] ?? 0)}`)
              .join(' · ')}
            {visibleSegments.length > 0 ? ' · ' : ''}
            Total {formatIDR(activeBar.total)}
          </span>
        )}
      </div>
    </div>
  );
}
