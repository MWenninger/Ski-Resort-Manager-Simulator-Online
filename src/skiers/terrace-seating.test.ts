import { describe, expect, it } from 'vitest';
import { LODGE_BENCH_DZ, LODGE_BENCH_TOP, LODGE_PORCH_CENTER_Z, LODGE_PORCH_EXTRA_WIDTH, lodgeWidth, terraceSeats } from '../core/building-dims';
import { TERRACE_SHARE, TerraceSeating, seatInWorld, terraceSeatBound, wantsTerrace } from './terrace-seating';

describe('Terrassenplätze', () => {
  it('Sitzzahl nach Hütte: Berghütte 8, 16, 24; Gipfelrestaurant 8', () => {
    expect([1, 2, 3].map((l) => terraceSeats('lodge', l).length)).toEqual([8, 16, 24]);
    expect(terraceSeats('summit', 1)).toHaveLength(8);
  });

  it('die Sitze der Berghütte liegen auf der Veranda, auf Bänken, und blicken zum Tisch', () => {
    for (const level of [1, 2, 3]) {
      const half = (lodgeWidth(level) + LODGE_PORCH_EXTRA_WIDTH) / 2;
      for (const seat of terraceSeats('lodge', level)) {
        expect(Math.abs(seat.x)).toBeLessThan(half);
        expect(seat.y).toBe(LODGE_BENCH_TOP);
        expect(LODGE_BENCH_DZ.map((dz) => LODGE_PORCH_CENTER_Z + dz)).toContain(seat.z);
        // hinten (kleineres z) sitzt man mit Blick nach vorn (+z), vorn mit Blick zur Hauswand
        expect(seat.heading).toBe(seat.z < LODGE_PORCH_CENTER_Z ? 0 : Math.PI);
      }
    }
  });

  it('keine zwei Plätze liegen aufeinander', () => {
    for (const [type, level] of [['lodge', 3], ['summit', 1]] as const) {
      const seats = terraceSeats(type, level);
      for (const a of seats) for (const b of seats) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.5);
    }
  });

  it('der Anteil der Terrassenwilligen liegt bei TERRACE_SHARE (15 bis 25 %)', () => {
    let n = 0;
    const total = 5000;
    for (let i = 0; i < total; i++) if (wantsTerrace(`guest-${i}`)) n++;
    expect(TERRACE_SHARE).toBeGreaterThanOrEqual(0.15);
    expect(TERRACE_SHARE).toBeLessThanOrEqual(0.25);
    expect(n / total).toBeGreaterThan(0.15);
    expect(n / total).toBeLessThan(0.25);
  });

  it('Umrechnung in die Welt: Drehung der Hütte dreht Sitzpunkt und Blick mit', () => {
    const seat = { x: 2, z: 5, y: 1.45, heading: 0 };
    const plain = seatInWorld({ position: { x: 10, z: 20 } }, seat);
    expect(plain).toMatchObject({ x: 12, z: 25, rise: 1.45, heading: 0 });
    const turned = seatInWorld({ position: { x: 10, z: 20 }, rotation: Math.PI / 2 }, seat);
    expect(turned.x).toBeCloseTo(15, 9);
    expect(turned.z).toBeCloseTo(18, 9);
    expect(turned.heading).toBeCloseTo(Math.PI / 2, 9);
  });

  it('Vergabe: stabil, ohne Doppelbelegung, bei voller Terrasse „voll“ und Freigabe beim Ende der Einkehr', () => {
    const seating = new TerraceSeating();
    const ids = Array.from({ length: 10 }, (_, i) => `g${i}`);
    seating.begin();
    const first = ids.map((id) => seating.claim('h1', id, 8));
    seating.end();
    const slots = first.filter((s) => s >= 0);
    expect(new Set(slots).size).toBe(slots.length);
    expect(slots).toHaveLength(8);
    expect(first.filter((s) => s < 0)).toHaveLength(2);
    // nächstes Bild: gleiche Plätze, auch die Absagen bleiben
    seating.begin();
    expect(ids.map((id) => seating.claim('h1', id, 8))).toEqual(first);
    seating.end();
    // zwei Gäste (mit Platz) gehen: ihre Plätze werden frei, ein neuer Gast bekommt einen
    seating.begin();
    for (const id of ids.slice(2)) seating.claim('h1', id, 8);
    seating.end();
    seating.begin();
    for (const id of ids.slice(2)) seating.claim('h1', id, 8);
    expect(seating.claim('h1', 'neu', 8)).toBeGreaterThanOrEqual(0);
    seating.end();
  });

  it('Obergrenze der Sitzenden: Summe der Plätze aller Hütten', () => {
    expect(terraceSeatBound([{ type: 'lodge', level: 3 }, { type: 'summit', level: 1 }])).toBe(32);
  });
});
