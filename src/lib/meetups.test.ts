import { describe, expect, it } from "vitest";
import { hashString, proximityScore, slotCoordinates, sortSlotsByProximity } from "./meetups";

const slot = (overrides: Partial<Parameters<typeof slotCoordinates>[0]> = {}) => ({
  campus: "Main Campus",
  building: "Library",
  location_name: "Front desk",
  starts_at: "2026-01-01T10:00:00Z",
  ...overrides,
});

describe("hashString", () => {
  it("is deterministic and stable", () => {
    expect(hashString("abc")).toBe(hashString("abc"));
    expect(hashString("abc")).not.toBe(hashString("abd"));
    expect(hashString("abc")).toBeGreaterThanOrEqual(0);
  });
});

describe("slotCoordinates", () => {
  it("plots every slot inside the map bounds", () => {
    const { x, y } = slotCoordinates(slot());
    expect(x).toBeGreaterThanOrEqual(8);
    expect(x).toBeLessThanOrEqual(92);
    expect(y).toBeGreaterThanOrEqual(12);
    expect(y).toBeLessThanOrEqual(88);
  });

  it("is stable for the same slot", () => {
    expect(slotCoordinates(slot())).toEqual(slotCoordinates(slot()));
  });
});

describe("proximityScore", () => {
  it("rewards exact campus and building matches", () => {
    const exact = proximityScore(slot(), { campus: "Main Campus", building: "Library" });
    const partial = proximityScore(slot(), { campus: "Main Campus", building: "Gym" });
    const none = proximityScore(slot(), { campus: "North Campus", building: "Gym" });
    expect(exact).toBeGreaterThan(partial);
    expect(partial).toBeGreaterThanOrEqual(none);
  });

  it("supports fuzzy containment matches", () => {
    expect(proximityScore(slot(), { campus: "Main", building: "Lib" })).toBeGreaterThan(0);
  });
});

describe("sortSlotsByProximity", () => {
  it("orders the closest building first and keeps the input unchanged", () => {
    const far = slot({ campus: "North Campus", building: "Gym", starts_at: "2026-01-01T09:00:00Z" });
    const near = slot({ campus: "Main Campus", building: "Library", starts_at: "2026-01-01T11:00:00Z" });
    const input = [far, near];
    const sorted = sortSlotsByProximity(input, { campus: "Main Campus", building: "Library" });
    expect(sorted[0]).toBe(near);
    expect(input[0]).toBe(far);
  });

  it("uses the start time and building as tiebreakers", () => {
    const later = slot({ campus: "Main Campus", building: "Library", starts_at: "2026-01-01T12:00:00Z" });
    const earlier = slot({ campus: "Main Campus", building: "Library", starts_at: "2026-01-01T08:00:00Z" });
    const sorted = sortSlotsByProximity([later, earlier], { campus: "Main Campus", building: "Library" });
    expect(sorted[0]).toBe(earlier);
  });
});
