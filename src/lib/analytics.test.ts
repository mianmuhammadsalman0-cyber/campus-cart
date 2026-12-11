import { describe, expect, it } from "vitest";
import {
  buildDailySeries,
  countBy,
  formatCurrencyFromCents,
  maxValue,
  percentChange,
  toSeries,
} from "./analytics";

describe("buildDailySeries", () => {
  it("buckets timestamps into the trailing UTC window", () => {
    const now = new Date("2026-01-10T12:00:00Z");
    const series = buildDailySeries(
      [
        "2026-01-08T01:00:00Z",
        "2026-01-08T23:00:00Z",
        "2026-01-10T05:00:00Z",
        "2026-01-01T00:00:00Z",
        "not-a-date",
        null,
      ],
      3,
      now,
    );
    expect(series).toHaveLength(3);
    expect(series.map((point) => point.date)).toEqual(["2026-01-08", "2026-01-09", "2026-01-10"]);
    expect(series[0].value).toBe(2);
    expect(series[1].value).toBe(0);
    expect(series[2].value).toBe(1);
  });

  it("handles a single-day window", () => {
    const series = buildDailySeries(["2026-01-10T05:00:00Z"], 1, new Date("2026-01-10T12:00:00Z"));
    expect(series).toHaveLength(1);
    expect(series[0].value).toBe(1);
  });
});

describe("countBy", () => {
  it("groups rows and labels blanks as Unknown", () => {
    const rows = [{ status: "open" }, { status: "open" }, { status: "" }];
    expect(countBy(rows, (row) => row.status)).toEqual({ open: 2, Unknown: 1 });
  });
});

describe("toSeries", () => {
  it("projects counts into ordered points with zero fill", () => {
    expect(toSeries({ a: 2, c: 1 }, ["a", "b", "c"])).toEqual([
      { label: "a", value: 2 },
      { label: "b", value: 0 },
      { label: "c", value: 1 },
    ]);
  });
});

describe("percentChange", () => {
  it("computes changes and handles zero baselines", () => {
    expect(percentChange(120, 100)).toBe(20);
    expect(percentChange(80, 100)).toBe(-20);
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(5, 0)).toBe(100);
  });
});

describe("formatCurrencyFromCents", () => {
  it("formats cents as whole dollars", () => {
    expect(formatCurrencyFromCents(123_400)).toBe("$1,234");
    expect(formatCurrencyFromCents(Number.NaN)).toBe("$0");
  });
});

describe("maxValue", () => {
  it("returns the largest value or zero", () => {
    expect(maxValue([{ value: 2 }, { value: 9 }, { value: 4 }])).toBe(9);
    expect(maxValue([])).toBe(0);
  });
});
