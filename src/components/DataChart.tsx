import { useMemo, useState } from 'react';
import { BarChart3, TrendingUp } from 'lucide-react';
import {
  buildChartSeries,
  extractChartableColumns,
  formatCompactNumber,
  parseCsvTableClient,
} from '../utils/chartHelpers';

interface DataChartProps {
  csv: string;
  compact?: boolean;
}

export function DataChart({ csv, compact = false }: DataChartProps) {
  const table = useMemo(() => parseCsvTableClient(csv), [csv]);
  const cols = useMemo(() => extractChartableColumns(table), [table]);

  const [chartType, setChartType] = useState<'bar' | 'line'>('bar');
  const [labelCol, setLabelCol] = useState<string>(() => cols.labelColumns[0] || '');
  const [valueCol, setValueCol] = useState<string>(() => cols.numericColumns[0] || '');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const effectiveLabel = cols.labelColumns.includes(labelCol) ? labelCol : cols.labelColumns[0] || '';
  const effectiveValue = cols.numericColumns.includes(valueCol) ? valueCol : cols.numericColumns[0] || '';

  const series = useMemo(
    () => (effectiveLabel && effectiveValue ? buildChartSeries(table, effectiveLabel, effectiveValue, 24) : null),
    [table, effectiveLabel, effectiveValue]
  );

  if (!series || series.points.length === 0) {
    return (
      <div className="p-4 text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-[#111620] rounded-lg border border-slate-200 dark:border-slate-800">
        No numeric columns found to chart.
      </div>
    );
  }

  const width = 640;
  const height = compact ? 185 : 230;
  const padLeft = 52;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const yMin = chartType === 'bar' ? Math.min(0, series.min) : series.min === series.max ? series.min - 1 : series.min;
  const yMax = series.max === yMin ? yMin + 1 : series.max;
  const ySpan = yMax - yMin;

  const yFor = (val: number) => padTop + plotH - ((val - yMin) / ySpan) * plotH;
  const zeroY = yFor(0);

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => yMin + ySpan * t);
  const stepX = plotW / Math.max(1, series.points.length);
  const barW = Math.max(6, Math.min(34, stepX * 0.62));

  const linePath = series.points
    .map((p, i) => {
      const x = padLeft + (i + 0.5) * stepX;
      const y = yFor(p.value);
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  const hovered = hoveredIdx !== null ? series.points[hoveredIdx] : null;
  const labelStride = Math.max(1, Math.ceil(series.points.length / 8));

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111620] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-[11px]">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => setChartType('bar')}
              aria-label="Bar chart"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded transition-colors ${
                chartType === 'bar'
                  ? 'bg-[#1E40AF] text-white font-medium'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <BarChart3 className="w-3 h-3" />
              <span>Bar</span>
            </button>
            <button
              type="button"
              onClick={() => setChartType('line')}
              aria-label="Line chart"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded transition-colors ${
                chartType === 'line'
                  ? 'bg-[#1E40AF] text-white font-medium'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <TrendingUp className="w-3 h-3" />
              <span>Line</span>
            </button>
          </div>

          {cols.numericColumns.length > 1 && (
            <select
              value={effectiveValue}
              onChange={(e) => setValueCol(e.target.value)}
              aria-label="Metric column"
              className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 text-[11px]"
            >
              {cols.numericColumns.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          )}
          {cols.labelColumns.length > 1 && (
            <select
              value={effectiveLabel}
              onChange={(e) => setLabelCol(e.target.value)}
              aria-label="Label column"
              className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 text-[11px]"
            >
              {cols.labelColumns.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          )}
        </div>

        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {hovered ? (
            <span className="text-slate-900 dark:text-slate-100 font-semibold">
              {hovered.label}: {formatCompactNumber(hovered.value)}
            </span>
          ) : (
            <span>
              avg {formatCompactNumber(series.mean)} · max {formatCompactNumber(series.max)} · sum {formatCompactNumber(series.sum)}
            </span>
          )}
        </div>
      </div>

      <div className="p-2.5 overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${chartType} chart of ${series.valueColumn} by ${series.labelColumn}`}
          className="w-full h-auto min-w-[320px] select-none"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {/* Horizontal grid lines */}
          {ticks.map((tick, idx) => {
            const y = yFor(tick);
            return (
              <g key={idx}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="currentColor"
                  className="text-slate-200 dark:text-slate-800"
                  strokeWidth={1}
                  strokeDasharray={idx === 0 ? undefined : '3 3'}
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                >
                  {formatCompactNumber(tick)}
                </text>
              </g>
            );
          })}

          {/* Series */}
          {chartType === 'bar' ? (
            series.points.map((pt, i) => {
              const cx = padLeft + (i + 0.5) * stepX;
              const y = yFor(pt.value);
              const topY = Math.min(y, zeroY);
              const h = Math.max(2, Math.abs(zeroY - y));
              const active = hoveredIdx === i;
              return (
                <g key={i} onMouseEnter={() => setHoveredIdx(i)}>
                  <rect
                    x={cx - barW / 2}
                    y={topY}
                    width={barW}
                    height={h}
                    rx={3}
                    className={
                      active
                        ? 'fill-[#1E40AF] dark:fill-blue-400'
                        : 'fill-[#2563EB]/85 dark:fill-blue-500/80'
                    }
                  />
                </g>
              );
            })
          ) : (
            <g>
              <path
                d={linePath}
                fill="none"
                stroke="#2563EB"
                strokeWidth={2.25}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {series.points.map((pt, i) => {
                const cx = padLeft + (i + 0.5) * stepX;
                const cy = yFor(pt.value);
                const active = hoveredIdx === i;
                return (
                  <g key={i} onMouseEnter={() => setHoveredIdx(i)}>
                    <circle cx={cx} cy={cy} r={10} fill="transparent" />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={active ? 5 : 3.25}
                      className={active ? 'fill-[#1E40AF] dark:fill-blue-300' : 'fill-[#2563EB] dark:fill-blue-400'}
                    />
                  </g>
                );
              })}
            </g>
          )}

          {/* X-axis labels */}
          {series.points.map((pt, i) => {
            if (i % labelStride !== 0 && i !== series.points.length - 1) return null;
            const cx = padLeft + (i + 0.5) * stepX;
            const clipped = pt.label.length > 10 ? `${pt.label.slice(0, 9)}…` : pt.label;
            return (
              <text
                key={i}
                x={cx}
                y={height - 14}
                textAnchor="middle"
                className="fill-slate-500 dark:fill-slate-400 text-[10px]"
              >
                {clipped}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
