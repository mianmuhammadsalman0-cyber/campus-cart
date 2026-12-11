/**
 * Pure helpers behind the admin analytics dashboard. Kept separate from the
 * page so the bucketing logic can be unit tested without a database.
 */

export type DailyPoint = {
  date: string;
  label: string;
  value: number;
};

function utcDayStart(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * Bucket ISO timestamps into the last `days` UTC calendar days (oldest first).
 * Timestamps outside the window are ignored.
 */
export function buildDailySeries(
  timestamps: Array<string | null | undefined>,
  days = 7,
  now: Date = new Date(),
): DailyPoint[] {
  const safeDays = Math.max(1, Math.floor(days));
  const start = utcDayStart(now);
  start.setUTCDate(start.getUTCDate() - (safeDays - 1));

  const buckets = new Map<string, number>();
  const keys: string[] = [];
  for (let offset = 0; offset < safeDays; offset += 1) {
    const day = new Date(start);
    day.setUTCDate(start.getUTCDate() + offset);
    const key = day.toISOString().slice(0, 10);
    keys.push(key);
    buckets.set(key, 0);
  }

  for (const raw of timestamps) {
    if (!raw) continue;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) continue;
    const key = parsed.toISOString().slice(0, 10);
    if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }

  return keys.map((key) => ({
    date: key,
    label: new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }),
    value: buckets.get(key) ?? 0,
  }));
}

export function countBy<T>(rows: T[], key: (row: T) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const group = key(row) || "Unknown";
    counts[group] = (counts[group] ?? 0) + 1;
  }
  return counts;
}

export function toSeries(counts: Record<string, number>, order?: string[]) {
  const keys = order ?? Object.keys(counts);
  return keys.map((label) => ({ label, value: counts[label] ?? 0 }));
}

export function percentChange(current: number, previous: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return 0;
  if (previous === 0) return current === 0 ? 0 : 100;
  return ((current - previous) / previous) * 100;
}

export function formatCurrencyFromCents(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format((Number.isFinite(cents) ? cents : 0) / 100);
}

export function maxValue(points: Array<{ value: number }>): number {
  return points.reduce((max, point) => Math.max(max, point.value), 0);
}
