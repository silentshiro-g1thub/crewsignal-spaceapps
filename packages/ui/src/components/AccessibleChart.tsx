import { useId, useMemo, useState } from 'react';
import { LineChart, Table2 } from 'lucide-react';

export interface AccessibleChartPoint {
  id: string;
  label: string;
  value: number;
  formattedValue?: string;
  displayValue?: string | { primaryText: string };
  note?: string;
}

export interface AccessibleChartProps {
  title: string;
  summary?: string;
  unitLabel?: string;
  unit?: string;
  points: readonly AccessibleChartPoint[];
  referenceValue?: number | null;
  referenceLabel?: string;
  height?: number;
}

type ChartViewMode = 'chart' | 'table';

const SVG_WIDTH = 640;
const PAD_LEFT = 54;
const PAD_RIGHT = 20;
const PAD_TOP = 20;
const PAD_BOTTOM = 42;

function formatTick(val: number): string {
  if (Math.abs(val) >= 100 || Number.isInteger(val)) {
    return val.toFixed(0);
  }
  return val.toFixed(1);
}

function getPointText(pt: AccessibleChartPoint): string {
  if (pt.formattedValue) return pt.formattedValue;
  if (typeof pt.displayValue === 'string') return pt.displayValue;
  if (pt.displayValue && typeof pt.displayValue.primaryText === 'string') {
    return pt.displayValue.primaryText;
  }
  return String(pt.value);
}

export function AccessibleChart({
  title,
  summary,
  unitLabel,
  unit,
  points,
  referenceValue = null,
  referenceLabel,
  height = 220,
}: AccessibleChartProps) {
  const [viewMode, setViewMode] = useState<ChartViewMode>('chart');
  const titleId = useId();
  const captionId = useId();
  const resolvedUnit = unitLabel ?? unit;

  const stats = useMemo(() => {
    if (points.length === 0) return null;
    let min = Infinity;
    let max = -Infinity;
    for (const pt of points) {
      if (pt.value < min) min = pt.value;
      if (pt.value > max) max = pt.value;
    }
    if (referenceValue !== null && Number.isFinite(referenceValue)) {
      if (referenceValue < min) min = referenceValue;
      if (referenceValue > max) max = referenceValue;
    }
    const latest = points[points.length - 1];
    const span = max - min;
    const paddedMin = span === 0 ? min - 1 : min - span * 0.12;
    const paddedMax = span === 0 ? max + 1 : max + span * 0.12;
    return { min, max, paddedMin, paddedMax, latest };
  }, [points, referenceValue]);

  const geometry = useMemo(() => {
    if (!stats || points.length === 0) return null;
    const plotWidth = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;
    const plotHeight = Math.max(80, height - PAD_TOP - PAD_BOTTOM);
    const range = stats.paddedMax - stats.paddedMin || 1;

    const coords = points.map((pt, index) => {
      const x =
        points.length === 1
          ? PAD_LEFT + plotWidth / 2
          : PAD_LEFT + (index / (points.length - 1)) * plotWidth;
      const y = PAD_TOP + plotHeight - ((pt.value - stats.paddedMin) / range) * plotHeight;
      return { x, y, pt };
    });

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(2)} ${c.y.toFixed(2)}`)
      .join(' ');

    const yTicks = [0, 0.5, 1].map((ratio) => {
      const value = stats.paddedMin + ratio * range;
      const y = PAD_TOP + plotHeight - ratio * plotHeight;
      return { value, y };
    });

    const refY =
      referenceValue !== null && Number.isFinite(referenceValue)
        ? PAD_TOP + plotHeight - ((referenceValue - stats.paddedMin) / range) * plotHeight
        : null;

    return { plotWidth, plotHeight, coords, linePath, yTicks, refY };
  }, [stats, points, height, referenceValue]);

  const ariaDescription = stats
    ? `${title}. ${points.length} readings. Range ${formatTick(stats.min)} to ${formatTick(
        stats.max,
      )}${resolvedUnit ? ` ${resolvedUnit}` : ''}. Latest: ${
        stats.latest ? getPointText(stats.latest) : 'N/A'
      }.${
        referenceValue !== null && Number.isFinite(referenceValue)
          ? ` Reference: ${referenceValue}${resolvedUnit ? ` ${resolvedUnit}` : ''}.`
          : ''
      }`
    : `${title}. No readings recorded yet.`;

  const resolvedSummary =
    summary ??
    (stats
      ? `${points.length} recorded ${points.length === 1 ? 'reading' : 'readings'} ranging from ${formatTick(
          stats.min,
        )} to ${formatTick(stats.max)}${resolvedUnit ? ` ${resolvedUnit}` : ''}.`
      : 'No observations recorded yet for this indicator.');

  return (
    <figure className="cs-chart-figure" aria-labelledby={titleId} aria-describedby={captionId}>
      <div className="cs-chart-header">
        <div>
          <h3 id={titleId}>{title}</h3>
          {resolvedUnit ? <p className="cs-muted">Unit: {resolvedUnit}</p> : null}
        </div>

        <div className="cs-row cs-print-hide" role="group" aria-label="Chart display mode">
          <button
            type="button"
            className="cs-tab-btn"
            aria-pressed={viewMode === 'chart'}
            onClick={() => setViewMode('chart')}
          >
            <LineChart size={16} aria-hidden="true" />
            <span>Chart</span>
          </button>
          <button
            type="button"
            className="cs-tab-btn"
            aria-pressed={viewMode === 'table'}
            onClick={() => setViewMode('table')}
          >
            <Table2 size={16} aria-hidden="true" />
            <span>Table</span>
          </button>
        </div>
      </div>

      {points.length === 0 ? (
        <p className="cs-muted">No numeric observations recorded for this indicator yet.</p>
      ) : viewMode === 'chart' && geometry ? (
        <div className="cs-chart-svg-wrap">
          <svg
            className="cs-chart-svg"
            viewBox={`0 0 ${SVG_WIDTH} ${height}`}
            role="img"
            aria-label={ariaDescription}
          >
            {geometry.yTicks.map((tick, idx) => (
              <g key={idx}>
                <line
                  className="cs-chart-gridline"
                  x1={PAD_LEFT}
                  x2={SVG_WIDTH - PAD_RIGHT}
                  y1={tick.y}
                  y2={tick.y}
                />
                <text
                  className="cs-chart-tick"
                  x={PAD_LEFT - 8}
                  y={tick.y + 4}
                  textAnchor="end"
                >
                  {formatTick(tick.value)}
                </text>
              </g>
            ))}

            {geometry.refY !== null ? (
              <g>
                <line
                  x1={PAD_LEFT}
                  x2={SVG_WIDTH - PAD_RIGHT}
                  y1={geometry.refY}
                  y2={geometry.refY}
                  stroke="var(--ok)"
                  strokeWidth="1.5"
                  strokeDasharray="6 4"
                />
                <text
                  className="cs-chart-tick"
                  x={SVG_WIDTH - PAD_RIGHT}
                  y={geometry.refY - 5}
                  textAnchor="end"
                >
                  {referenceLabel ?? `Ref ${formatTick(referenceValue ?? 0)}`}
                </text>
              </g>
            ) : null}

            <line
              className="cs-chart-axis"
              x1={PAD_LEFT}
              x2={SVG_WIDTH - PAD_RIGHT}
              y1={PAD_TOP + geometry.plotHeight}
              y2={PAD_TOP + geometry.plotHeight}
            />

            {geometry.coords.length > 1 ? (
              <path className="cs-chart-line" d={geometry.linePath} />
            ) : null}

            {geometry.coords.map(({ x, y, pt }) => (
              <circle key={pt.id} className="cs-chart-point" cx={x} cy={y} r={5}>
                <title>
                  {pt.label}: {getPointText(pt)}
                  {pt.note ? ` (${pt.note})` : ''}
                </title>
              </circle>
            ))}

            {geometry.coords.length > 0 ? (
              <>
                <text
                  className="cs-chart-tick"
                  x={geometry.coords[0]?.x ?? PAD_LEFT}
                  y={height - 14}
                  textAnchor="start"
                >
                  {geometry.coords[0]?.pt.label ?? ''}
                </text>
                {geometry.coords.length > 1 ? (
                  <text
                    className="cs-chart-tick"
                    x={geometry.coords[geometry.coords.length - 1]?.x ?? SVG_WIDTH - PAD_RIGHT}
                    y={height - 14}
                    textAnchor="end"
                  >
                    {geometry.coords[geometry.coords.length - 1]?.pt.label ?? ''}
                  </text>
                ) : null}
              </>
            ) : null}
          </svg>
        </div>
      ) : (
        <div className="cs-table-wrap">
          <table className="cs-table">
            <caption>
              {title} data table ({points.length} {points.length === 1 ? 'reading' : 'readings'})
            </caption>
            <thead>
              <tr>
                <th scope="col">Date / Label</th>
                <th scope="col">Value{resolvedUnit ? ` (${resolvedUnit})` : ''}</th>
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              {points.map((pt) => (
                <tr key={pt.id}>
                  <td>{pt.label}</td>
                  <td>{getPointText(pt)}</td>
                  <td>{pt.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <figcaption id={captionId} className="cs-chart-caption">
        {resolvedSummary}
      </figcaption>
    </figure>
  );
}
