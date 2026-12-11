"use client";

import { useMemo, useState } from "react";
import { slotCoordinates, sortSlotsByProximity } from "@/lib/meetups";
import type { MeetupSlotOption } from "@/components/dashboard-actions";

const WIDTH = 520;
const HEIGHT = 260;

export function MeetupMap({ slots, defaultCampus }: { slots: MeetupSlotOption[]; defaultCampus: string }) {
  const [campus, setCampus] = useState(defaultCampus);
  const [building, setBuilding] = useState("");
  const sorted = useMemo(
    () => sortSlotsByProximity(slots, { campus, building }),
    [slots, campus, building],
  );

  if (!slots.length) {
    return (
      <section className="meetup-map-card">
        <span className="eyebrow">SAFE MEETUP PLANNER</span>
        <h2>Safe campus map.</h2>
        <p className="muted">No official meetup slots are configured yet. Ask a campus admin to add safe locations.</p>
      </section>
    );
  }

  return (
    <section className="meetup-map-card">
      <span className="eyebrow">SAFE MEETUP PLANNER</span>
      <h2>Closest official meetup spots.</h2>
      <p className="muted">
        The map is schematic, not GPS. Enter your campus and building to sort the safest slots nearest to you.
      </p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="map-campus">Your campus</label>
          <input id="map-campus" value={campus} onChange={(event) => setCampus(event.target.value)} placeholder="e.g. Main Campus" />
        </div>
        <div className="field">
          <label htmlFor="map-building">Preferred building</label>
          <input id="map-building" value={building} onChange={(event) => setBuilding(event.target.value)} placeholder="e.g. Library" />
        </div>
      </div>
      <svg className="meetup-map" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="Schematic map of campus meetup slots">
        <rect x="0" y="0" width={WIDTH} height={HEIGHT} fill="#f2f4ea" />
        {[1, 2, 3].map((line) => (
          <line key={`h${line}`} x1="0" x2={WIDTH} y1={(HEIGHT / 4) * line} y2={(HEIGHT / 4) * line} stroke="#e3e6d8" />
        ))}
        {[1, 2, 3].map((line) => (
          <line key={`v${line}`} x1={(WIDTH / 4) * line} x2={(WIDTH / 4) * line} y1="0" y2={HEIGHT} stroke="#e3e6d8" />
        ))}
        {sorted.map((slot, index) => {
          const { x, y } = slotCoordinates(slot);
          const cx = (x / 100) * WIDTH;
          const cy = (y / 100) * HEIGHT;
          const highlight = campus && slot.campus.toLowerCase() === campus.trim().toLowerCase();
          return (
            <g key={slot.id}>
              <circle cx={cx} cy={cy} r={highlight ? 13 : 10} fill={highlight ? "#4f6a35" : "#7d9460"} stroke="#fffefa" strokeWidth="2" />
              <text x={cx} y={cy + 3.5} textAnchor="middle" fontSize="9" fill="#fffef7">{index + 1}</text>
              <text className="map-pin-label" x={cx} y={cy - (highlight ? 17 : 14)} textAnchor="middle">
                {slot.building.slice(0, 20)}
              </text>
            </g>
          );
        })}
      </svg>
      <ol className="meetup-map-list">
        {sorted.slice(0, 8).map((slot, index) => (
          <li key={slot.id}>
            <span><b>{index + 1}. {slot.location_name || slot.building}</b> · {slot.campus} · {slot.building}</span>
            <span>{new Date(slot.starts_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
