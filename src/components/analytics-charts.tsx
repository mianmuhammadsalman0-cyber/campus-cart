import type { ReactNode } from "react";

/**
 * Dependency-free SVG charts for the admin analytics console. These are plain
 * functions (not client components) so they render on the server without
 * shipping a charting library to the browser.
 */

export type ChartPoint = { label: string; value: number };

const palette = ["#7d9460", "#c8a26a", "#8b9bb0", "#c07a5f", "#9c8bb0", "#8aa3a0"];

export function LineChart({
  data,
  height = 190,
  ariaLabel,
  color = "#6d814b",
}: {
  data: ChartPoint[];
  height?: number;
  ariaLabel: string;
  color?: string;
}) {
  if (!data.length) return <p className="chart-empty">No data in this period.</p>;
  const width = 560;
  const max = Math.max(1, ...data.map((point) => point.value));
  const step = data.length > 1 ? (width - 24) / (data.length - 1) : 0;
  const points = data.map((point, index) => {
    const x = 12 + index * step;
    const y = height - 20 - (point.value / max) * (height - 40);
    return { ...point, x, y };
  });
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
  const area = `${path} L${points[points.length - 1].x.toFixed(1)},${height - 20} L${points[0].x.toFixed(1)},${height - 20} Z`;

  return (
    <svg className="chart-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
      {[0, 0.5, 1].map((ratio) => (
        <line
          key={ratio}
          x1="12"
          x2={width - 12}
          y1={height - 20 - ratio * (height - 40)}
          y2={height - 20 - ratio * (height - 40)}
          stroke="#ecebe3"
        />
      ))}
      <path d={area} fill={color} opacity="0.12" />
      <path d={path} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((point) => (
        <g key={`${point.label}-${point.x}`}>
          <circle cx={point.x} cy={point.y} r="3" fill={color} />
          <text x={point.x} y={height - 6} textAnchor="middle" fontSize="8" fill="#8a8b80">{point.label}</text>
          {point.value > 0 && (
            <text x={point.x} y={point.y - 7} textAnchor="middle" fontSize="8" fill="#6d6f63">{point.value}</text>
          )}
        </g>
      ))}
    </svg>
  );
}

export function BarChart({
  data,
  height = 190,
  ariaLabel,
  color = "#7d9460",
}: {
  data: ChartPoint[];
  height?: number;
  ariaLabel: string;
  color?: string;
}) {
  if (!data.length) return <p className="chart-empty">No data in this period.</p>;
  const width = 560;
  const max = Math.max(1, ...data.map((point) => point.value));
  const gap = 10;
  const barWidth = (width - 24 - gap * Math.max(0, data.length - 1)) / data.length;

  return (
    <svg className="chart-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
      <line x1="12" x2={width - 12} y1={height - 20} y2={height - 20} stroke="#ecebe3" />
      {data.map((point, index) => {
        const barHeight = max ? (point.value / max) * (height - 44) : 0;
        const x = 12 + index * (barWidth + gap);
        const y = height - 20 - barHeight;
        return (
          <g key={`${point.label}-${index}`}>
            <rect x={x} y={y} width={barWidth} height={barHeight} rx="3" fill={color} />
            {point.value > 0 && (
              <text x={x + barWidth / 2} y={y - 5} textAnchor="middle" fontSize="8" fill="#6d6f63">{point.value}</text>
            )}
            <text x={x + barWidth / 2} y={height - 6} textAnchor="middle" fontSize="7.5" fill="#8a8b80">{point.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function DonutChart({
  data,
  ariaLabel,
  centerLabel = "TOTAL",
}: {
  data: ChartPoint[];
  ariaLabel: string;
  centerLabel?: string;
}) {
  const total = data.reduce((sum, point) => sum + point.value, 0);
  if (!total) return <p className="chart-empty">Nothing to show yet.</p>;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const lengths = data.map((point) => (point.value / total) * circumference);
  const segments = data.map((point, index) => {
    const length = lengths[index];
    const offset = lengths.slice(0, index).reduce((sum, value) => sum + value, 0);
    return (
      <circle
        key={`${point.label}-${index}`}
        cx="70"
        cy="70"
        r={radius}
        fill="none"
        stroke={palette[index % palette.length]}
        strokeWidth="18"
        strokeDasharray={`${length} ${circumference - length}`}
        strokeDashoffset={-offset}
        transform="rotate(-90 70 70)"
      />
    );
  });

  return (
    <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap" }}>
      <svg viewBox="0 0 140 140" width="140" height="140" role="img" aria-label={ariaLabel}>
        <circle cx="70" cy="70" r={radius} fill="none" stroke="#eeede6" strokeWidth="18" />
        {segments}
        <text x="70" y="68" textAnchor="middle" fontSize="22" fill="#22221e" fontFamily="Georgia, serif">{total}</text>
        <text x="70" y="83" textAnchor="middle" fontSize="7" letterSpacing="1" fill="#77786e">{centerLabel}</text>
      </svg>
      <div className="chart-legend">
        {data.map((point, index) => (
          <div className="legend-row" key={`${point.label}-${index}`}>
            <span><span className="legend-dot" style={{ background: palette[index % palette.length] }} />{point.label}</span>
            <b>{point.value}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

export function BreakdownChart({ data, ariaLabel }: { data: ChartPoint[]; ariaLabel: string }): ReactNode {
  if (!data.length) return <p className="chart-empty">No data in this period.</p>;
  const max = Math.max(1, ...data.map((point) => point.value));
  return (
    <div className="chart-legend" aria-label={ariaLabel} role="group">
      {data.map((point, index) => (
        <div key={`${point.label}-${index}`} style={{ display: "grid", gap: 4 }}>
          <div className="legend-row">
            <span>{point.label}</span>
            <b>{point.value}</b>
          </div>
          <div style={{ background: "#eeede6", height: 7, borderRadius: 6 }}>
            <div
              style={{
                background: palette[index % palette.length],
                width: `${Math.round((point.value / max) * 100)}%`,
                height: "100%",
                borderRadius: 6,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
