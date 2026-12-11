/**
 * Campus meetup helpers: deterministic map coordinates and nearest-first
 * ordering. No geocoding service or external map key is required, which keeps
 * the demo self-contained. Buildings are plotted on a stable grid derived from
 * a hash of their campus/building name.
 */

export type MeetupSlotLike = {
  id?: string;
  campus: string;
  building: string;
  location_name?: string;
  starts_at?: string;
};

export type CampusTarget = {
  campus?: string;
  building?: string;
};

export function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Map a slot to an (x, y) percentage pair for the SVG campus map. */
export function slotCoordinates(slot: MeetupSlotLike): { x: number; y: number } {
  const seed = hashString(`${slot.campus}|${slot.building}|${slot.location_name ?? ""}`);
  const x = 8 + (seed % 84);
  const y = 12 + ((seed >>> 8) % 76);
  return { x, y };
}

function normalized(value: string | undefined) {
  return (value ?? "").trim().toLowerCase();
}

function fuzzyMatch(a: string, b: string) {
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

/**
 * Higher is better. Exact campus/building matches dominate; a small hash-based
 * tiebreaker keeps pins spread across the map without changing grouping.
 */
export function proximityScore(slot: MeetupSlotLike, target: CampusTarget): number {
  const campus = normalized(slot.campus);
  const building = normalized(slot.building);
  const targetCampus = normalized(target.campus);
  const targetBuilding = normalized(target.building);
  let score = 0;
  if (targetCampus && campus === targetCampus) score += 60;
  else if (fuzzyMatch(campus, targetCampus)) score += 30;
  if (targetBuilding && building === targetBuilding) score += 60;
  else if (fuzzyMatch(building, targetBuilding)) score += 30;
  return score;
}

export function sortSlotsByProximity<T extends MeetupSlotLike>(slots: T[], target: CampusTarget): T[] {
  return [...slots].sort((a, b) => {
    const score = proximityScore(b, target) - proximityScore(a, target);
    if (score !== 0) return score;
    const time = (a.starts_at ?? "").localeCompare(b.starts_at ?? "");
    if (time !== 0) return time;
    return a.building.localeCompare(b.building);
  });
}
