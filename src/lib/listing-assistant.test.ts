import { describe, expect, it } from "vitest";
import {
  buildListingSuggestion,
  conditionMultiplier,
  median,
  suggestDescription,
  suggestPrice,
  suggestTitle,
} from "./listing-assistant";

describe("median", () => {
  it("returns null for empty or invalid input", () => {
    expect(median([])).toBeNull();
    expect(median([NaN, -1, 0])).toBeNull();
  });

  it("handles odd and even counts", () => {
    expect(median([10, 30, 20])).toBe(20);
    expect(median([10, 20, 30, 40])).toBe(25);
  });
});

describe("suggestPrice", () => {
  it("uses the category baseline when no comparables exist", () => {
    const result = suggestPrice({ category: "Books", condition: "Good" });
    expect(result.basis).toBe("category");
    expect(result.sampleSize).toBe(0);
    expect(result.suggested).toBeCloseTo(18 * conditionMultiplier.Good, 2);
    expect(result.low).toBeLessThan(result.suggested);
    expect(result.high).toBeGreaterThan(result.suggested);
  });

  it("prefers comparable prices and applies the condition multiplier", () => {
    const result = suggestPrice({
      category: "Electronics",
      condition: "Like new",
      comparablePrices: [100, 120, 140],
    });
    expect(result.basis).toBe("comparable");
    expect(result.sampleSize).toBe(3);
    expect(result.suggested).toBeCloseTo(120 * conditionMultiplier["Like new"], 2);
  });
});

describe("suggestTitle", () => {
  it("keeps a provided title", () => {
    expect(suggestTitle({ title: "Calculus Textbook" })).toBe("Calculus Textbook");
  });

  it("builds a fallback title from keywords and category", () => {
    const title = suggestTitle({ keywords: "TI-84", category: "Electronics", condition: "Good" });
    expect(title).toContain("TI-84");
    expect(title).toContain("Electronics");
    expect(title).toContain("good");
  });
});

describe("suggestDescription", () => {
  it("mentions the campus and a suggested price", () => {
    const description = suggestDescription({
      title: "Desk lamp",
      category: "Furniture",
      condition: "Fair",
      campusLocation: "Main Library",
      keywords: "bright, sturdy",
    });
    expect(description).toContain("Main Library");
    expect(description).toContain("bright");
    expect(description).toContain("USD");
  });
});

describe("buildListingSuggestion", () => {
  it("returns deduplicated, bounded tags alongside the copy", () => {
    const suggestion = buildListingSuggestion({
      category: "Books",
      condition: "Good",
      keywords: "books, study, study",
      comparablePrices: [20],
    });
    expect(suggestion.tags).toContain("books");
    expect(new Set(suggestion.tags).size).toBe(suggestion.tags.length);
    expect(suggestion.tags.length).toBeLessThanOrEqual(8);
    expect(suggestion.price.basis).toBe("comparable");
    expect(suggestion.title.length).toBeGreaterThan(0);
    expect(suggestion.description.length).toBeGreaterThan(0);
  });
});
