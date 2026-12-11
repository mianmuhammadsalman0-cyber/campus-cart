/**
 * Deterministic "AI-style" listing assistant.
 *
 * It does not call an external model; it turns the existing catalogue and a
 * transparent rule set into helpful title, description, and price suggestions.
 * That keeps the demo offline-friendly, free, and testable. If an LLM key is
 * later configured, this module can become the fallback path.
 */

export type AssistantInput = {
  title?: string;
  category?: string;
  condition?: string;
  campusLocation?: string;
  keywords?: string;
  comparablePrices?: number[];
};

export type PriceSuggestion = {
  low: number;
  suggested: number;
  high: number;
  basis: "comparable" | "category";
  sampleSize: number;
};

export type ListingSuggestion = {
  title: string;
  description: string;
  price: PriceSuggestion;
  tags: string[];
};

export const defaultCategoryPrice: Record<string, number> = {
  Books: 18,
  Electronics: 120,
  Furniture: 80,
  Kitchen: 25,
  Clothing: 22,
  Other: 30,
};

export const conditionMultiplier: Record<string, number> = {
  New: 1.2,
  "Like new": 1.05,
  Good: 0.9,
  Fair: 0.7,
};

const MAX_PRICE = 100_000;

function roundMoney(value: number) {
  return Math.max(0.01, Math.min(MAX_PRICE, Math.round(value * 100) / 100));
}

export function median(values: number[]): number | null {
  const clean = values.filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (!clean.length) return null;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2 === 0 ? (clean[middle - 1] + clean[middle]) / 2 : clean[middle];
}

export function suggestPrice(input: AssistantInput): PriceSuggestion {
  const comparable = median(input.comparablePrices ?? []);
  const categoryBase = defaultCategoryPrice[input.category ?? "Other"] ?? defaultCategoryPrice.Other;
  const multiplier = conditionMultiplier[input.condition ?? "Good"] ?? conditionMultiplier.Good;
  const basis: PriceSuggestion["basis"] = comparable === null ? "category" : "comparable";
  const base = (comparable ?? categoryBase) * multiplier;
  const suggested = roundMoney(base);
  return {
    low: roundMoney(suggested * 0.85),
    suggested,
    high: roundMoney(suggested * 1.18),
    basis,
    sampleSize: (input.comparablePrices ?? []).filter((value) => Number.isFinite(value) && value > 0).length,
  };
}

export function suggestTitle(input: AssistantInput): string {
  const provided = (input.title ?? "").trim();
  if (provided.length >= 3) return provided.slice(0, 120);
  const category = (input.category ?? "Item").trim();
  const condition = (input.condition ?? "Good").trim().toLowerCase();
  const keyword = (input.keywords ?? "").trim().replace(/\s+/g, " ");
  const base = keyword ? `${keyword} — ${category}` : `Campus ${category}`;
  return `${base} (${condition})`.slice(0, 120);
}

export function suggestDescription(input: AssistantInput): string {
  const title = suggestTitle(input);
  const condition = (input.condition ?? "Good").toLowerCase();
  const campus = (input.campusLocation ?? "campus").trim();
  const category = (input.category ?? "item").toLowerCase();
  const price = suggestPrice(input).suggested;
  const keyword = (input.keywords ?? "").trim();
  const extra = keyword ? ` Keywords: ${keyword}.` : "";
  return [
    `${title} in ${condition} condition, available near ${campus}.`,
    `A student-friendly ${category} that is ready for a new home.`,
    `Asking ${price.toFixed(2)} USD — open to a fair campus offer.`,
    `Message me to arrange a safe public meetup at ${campus}.${extra}`,
  ].join(" ");
}

export function buildListingSuggestion(input: AssistantInput): ListingSuggestion {
  const tags = Array.from(new Set(
    [input.category, input.condition, ...(input.keywords ?? "").split(/[,\s]+/)]
      .map((tag) => (tag ?? "").trim().toLowerCase())
      .filter((tag) => tag.length >= 2 && tag.length <= 24),
  )).slice(0, 8);

  return {
    title: suggestTitle(input),
    description: suggestDescription(input),
    price: suggestPrice(input),
    tags,
  };
}
