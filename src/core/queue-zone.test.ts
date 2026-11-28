// Anstell-Zone der Stationen: Weg, Plätze, Maße, Koordinatensystem.
import { describe, expect, it } from 'vitest';
import {
  CABLE_OFFSET,
  LOAD_ALONG,
  loadingSeatOffsets,
  QUEUE_LANE_WIDTH,
  QUEUE_SPACING,
  QUEUE_STAIR_EXTRA_RISE,
  QUEUE_STAIR_SLOPE,
  QUEUE_STAIR_WIDTH,
  QUEUE_ZONE_SPECS,
  queueEntry,
  queueHeight,
  queueLaneAlong,
  queuePointAt,
  queueRailAlong,
  queueSlot,
  queueSlotCount,
  queueZoneBounds,
  queueZoneLayout,
  queueZonePath,
  SEAT_WIDTH,
  SEATS_PER_CARRIER,
  STATION_SPECS,
  stationFrame,
  toWorld,
  toWorldDir,
} from './station-layout';
import type { LiftType } from './state';

const ALL_TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];
const CABLE_TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];

describe('Anstell-Zone: Maße', () => {
  it('Gassen laut Plan (Schlepplift 2, 4er 3, 6er 4, 8er 5, Gondel 5)', () => {
    expect(QUEUE_ZONE_SPECS.drag).toMatchObject({ lanes: 2 });
    expect(QUEUE_ZONE_SPECS.chair4).toMatchObject({ lanes: 3 });
    expect(QUEUE_ZONE_SPECS.chair6).toMatchObject({ lanes: 4 });
    expect(QUEUE_ZONE_SPECS.chair8).toMatchObject({ lanes: 5 });
    expect(QUEUE_ZONE_SPECS.gondola).toMatchObject({ lanes: 5 });
  });

  it('Gassenlänge = Stationsbreite − 2 m (Schlepplift 6,4 m)', () => {
    for (const type of ALL_TYPES) {
      const spec = QUEUE_ZONE_SPECS[type];
      if (type !== 'drag') expect(spec.laneLength).toBe(STATION_SPECS[type].width - 2);
    }
    expect(QUEUE_LANE_WIDTH).toBe(1.8);
    expect(QUEUE_SPACING).toBe(1.6);
  });

  it('Einstiegslinie liegt CABLE_OFFSET + 1 m vor der Stationsmitte; Gruppe sitzt um den Bergfahrt-Strang', () => {
    for (const type of ALL_TYPES) {
      expect(LOAD_ALONG[type]).toBeCloseTo(CABLE_OFFSET[type] + 1, 9);
      const offsets = loadingSeatOffsets(type);
      expect(offsets).toHaveLength(SEATS_PER_CARRIER[type]);
      const mean = offsets.reduce((a, b) => a + b, 0) / offsets.length;
      expect(mean).toBeCloseTo(CABLE_OFFSET[type], 9);
      if (offsets.length > 1) expect((offsets[1] ?? 0) - (offsets[0] ?? 0)).toBeCloseTo(SEAT_WIDTH, 9);
    }
  });
});

describe('Anstell-Zone: Weg', () => {
  it('Pfadlänge ≥ Plätze · 1,6 m für alle Typen, Tal- und Mittelstation', () => {
    for (const type of ALL_TYPES) {
      for (const which of type === 'drag' ? (['bottom'] as const) : (['bottom', 'middle'] as const)) {
        const path = queueZonePath(type, which);
        const spec = QUEUE_ZONE_SPECS[type];
        const lanesSlots = spec.lanes * Math.floor(spec.laneLength / QUEUE_SPACING + 1e-9);
        expect(path.length).toBeGreaterThanOrEqual(lanesSlots * QUEUE_SPACING);
        expect(queueSlotCount(path)).toBeGreaterThanOrEqual(lanesSlots);
      }
    }
  });

  it('Platz 0 liegt an der Wartelinie (Ende des Weges), der letzte Platz am Zoneneingang', () => {
    for (const type of ALL_TYPES) {
      const path = queueZonePath(type, 'bottom');
      const layout = queueZoneLayout(type, 'bottom');
      const first = queueSlot(path, 0);
      expect(first.side).toBeCloseTo(layout.waitSide, 9);
      expect(first.along).toBeCloseTo(layout.waitAlong, 9);
      const entry = queueEntry(type, 'bottom');
      const far = queueSlot(path, 100000);
      expect(far.side).toBeCloseTo(entry.side, 9);
      expect(far.along).toBeCloseTo(entry.along, 9);
      // Der Abstand benachbarter Plätze auf gerader Strecke ist 1,6 m.
      const a = queuePointAt(path, path.length - 0.5);
      const b = queuePointAt(path, path.length - 0.5 - QUEUE_SPACING);
      expect(Math.hypot(a.side - b.side, a.along - b.along)).toBeCloseTo(QUEUE_SPACING, 6);
    }
  });

  it('Plätze in Gassen, Gehweg und Treppe liegen außerhalb des Gebäudes; auf dem Deck nur innerhalb der Halle hinter der Wand', () => {
    for (const type of ALL_TYPES) {
      const spec = STATION_SPECS[type];
      const path = queueZonePath(type, 'bottom');
      // Gebäude: bei der Seilbahn um die Linie zentriert, beim Schlepplift zur linken Seite versetzt (Seite − bei `side` rechts positiv).
      const centre = -spec.houseOffset;
      const slots = queueSlotCount(path);
      let deckInside = 0;
      for (let i = 0; i < slots; i++) {
        const slot = queueSlot(path, i);
        const inside = Math.abs(slot.side - centre) < spec.width / 2 + 0.2 && Math.abs(slot.along) < spec.length / 2 + 0.2;
        if (slot.kind === 'deck') {
          // Das Deck ist der Boden der Station und das Podest davor; innen liegen nur die Plätze hinter der Wand.
          if (inside) deckInside++;
        } else {
          expect(inside).toBe(false);
        }
      }
      if (type === 'drag') expect(deckInside).toBe(0);
    }
  });

  it('Zone ragt seitlich nicht über ±Stationsbreite/2 + 4,5 m hinaus (Talstation)', () => {
    // Inzwischen zwei Treppenläufe mit Kehre nebeneinander längs der Wand (vorher ein Lauf, +3 m): Wand + 0,7 m bis
    // Außenkante des äußeren Laufs 4,2 m, mit dem Rand der Gehenden (halbe Gassenbreite) 4,3 m.
    for (const type of ALL_TYPES) {
      const b = queueZoneBounds(type, 'bottom');
      const limit = STATION_SPECS[type].width / 2 + 4.5;
      expect(b.side0).toBeGreaterThanOrEqual(-limit);
      expect(b.side1).toBeLessThanOrEqual(limit);
      // Die Zone liegt hinter der Station (außer Treppe, Podest und Wartelinie vorn).
      expect(b.along0).toBeLessThan(-STATION_SPECS[type].length / 2);
    }
  });

  it('Tiefe der Zone: 1 m hinter der Rückwand, Gassen je 1,8 m (äußerste Geländerlinie)', () => {
    for (const type of ALL_TYPES) {
      const layout = queueZoneLayout(type, 'bottom');
      expect(layout.rearAlong).toBeCloseTo(-(STATION_SPECS[type].length / 2 + 1), 9);
      expect(queueRailAlong(layout, layout.lanes)).toBeCloseTo(layout.rearAlong - layout.lanes * QUEUE_LANE_WIDTH, 9);
      expect(queueLaneAlong(layout, 0)).toBeCloseTo(layout.rearAlong - QUEUE_LANE_WIDTH / 2, 9);
    }
  });

  it('Treppe: Weg steigt von 0 (Boden) auf 1 (Deck), Seilbahnen haben Treppe und Deck, der Schlepplift nur Gehweg', () => {
    for (const type of ALL_TYPES) {
      const path = queueZonePath(type, 'bottom');
      const kinds = path.sections.map((s) => s.kind);
      if (type === 'drag') {
        expect(kinds).toEqual(['lane', 'walk']);
        expect(path.points.every((p) => p.rise === 0)).toBe(true);
        continue;
      }
      expect(kinds).toEqual(['lane', 'walk', 'stair', 'deck']);
      const stair = path.sections[2]!;
      expect(queuePointAt(path, stair.from).rise).toBeCloseTo(0, 9);
      expect(queuePointAt(path, stair.to).rise).toBeCloseTo(1, 9);
      expect(queuePointAt(path, path.length).rise).toBe(1);
      // Zwei Läufe mit Kehre, zusammen für Deck + 1 m bei Steigung 0,7 ausgelegt (Deck 7,4 bzw. 9,7 m), parallel zur Wand:
      // Weg auf der Treppe (mit Wendepodest) mindestens (Deck + 1) / 0,7, alle Punkte der Treppe innerhalb der Stationslänge.
      const run = stair.to - stair.from;
      expect(run).toBeGreaterThanOrEqual((STATION_SPECS[type].deck + QUEUE_STAIR_EXTRA_RISE) / QUEUE_STAIR_SLOPE - 1e-9);
      const layout = path.layout;
      for (let d = stair.from; d <= stair.to; d += 0.25) {
        const p = queuePointAt(path, d);
        expect(Math.abs(p.along)).toBeLessThan(STATION_SPECS[type].length / 2);
        expect(p.side).toBeGreaterThanOrEqual(layout.columnSide - 1e-9);
        expect(p.side).toBeLessThanOrEqual(layout.outerSide + 1e-9);
      }
      // Erster Lauf außen nach vorn (bergauf), zweiter innen zurück bis zum Ende der Wandöffnung.
      expect(layout.turnAlong).toBeGreaterThan(layout.stairTopAlong);
      expect(layout.stairTopAlong).toBeCloseTo(layout.opening[1], 9);
      expect(layout.turnRise).toBeGreaterThan(0);
      expect(layout.turnRise).toBeLessThan(1);
      // Höhe: Boden + (Deck − Boden) · rise.
      expect(queueHeight(0, 10, 14.5)).toBe(10);
      expect(queueHeight(1, 10, 14.5)).toBe(14.5);
      expect(queueHeight(0.5, 10, 14.5)).toBeCloseTo(12.25, 9);
    }
  });

  it('Eingang liegt so, dass die letzte Gasse rechts endet (gerade Gassenzahl: Eingang rechts)', () => {
    expect(queueZoneLayout('chair4', 'bottom').entryEnd).toBe(-1);
    expect(queueZoneLayout('chair6', 'bottom').entryEnd).toBe(1);
    for (const type of ALL_TYPES) {
      const path = queueZonePath(type, 'bottom');
      const layout = queueZoneLayout(type, 'bottom');
      // Der Weg läuft nach der letzten Gasse an der rechten Seite weiter (Gehweg außen zum Fuß des ersten Treppenlaufs).
      const laneEnd = path.sections[0]!.to;
      expect(queuePointAt(path, laneEnd).side).toBeGreaterThan(0);
      if (type !== 'drag') expect(queuePointAt(path, path.sections[1]!.to).side).toBeCloseTo(layout.outerSide, 9);
    }
  });

  it('Mittelstation: die Zone steht rechts neben der Treppe, Gassen wie bei der Talstation', () => {
    for (const type of CABLE_TYPES) {
      const bottom = queueZonePath(type, 'bottom');
      const middle = queueZonePath(type, 'middle');
      // Die gespiegelten Gassen stehen eine Gassenbreite neben dem äußeren Lauf (Spiegelachse `mirrorSide`), daher ist der Weg
      // zum Treppenfuß etwas kürzer als an der Talstation.
      expect(Math.abs(middle.length - bottom.length)).toBeLessThan(3);
      const layout = queueZoneLayout(type, 'middle');
      expect(layout.mirrored).toBe(true);
      // Alle Punkte der Gassen und des Weges zur Treppe liegen rechts der Treppenspalte (oder auf ihr).
      for (const p of middle.points.slice(0, 2 * layout.lanes + 2)) expect(p.side).toBeGreaterThanOrEqual(layout.columnSide - 1e-9);
      // Die Gassen (ohne den Gehweg) liegen rechts neben dem äußeren Lauf, mit Abstand.
      for (const p of middle.points.slice(0, 2 * layout.lanes + 1)) expect(p.side).toBeGreaterThan(layout.outerSide + QUEUE_STAIR_WIDTH / 2 + 0.5);
      const b = queueZoneBounds(type, 'middle');
      expect(b.side1).toBeGreaterThan(STATION_SPECS[type].width / 2 + 3);
    }
  });
});

describe('Stationskoordinaten', () => {
  const lift = { bottom: { x: 0, z: 100 }, top: { x: 0, z: 0 }, middle: undefined };

  it('Talstation: Fahrtrichtung zur nächsten Station, rechts = Seite des Bergfahrt-Strangs', () => {
    const frame = stationFrame(lift, 'bottom');
    expect(frame.dir).toEqual({ x: 0, z: -1 });
    // Bergauf nach Norden (−z): rechts ist Osten (+x), wie rightOf in core/geometry.ts.
    expect(frame.right.x).toBeCloseTo(1, 9);
    expect(frame.right.z).toBeCloseTo(0, 9);
    expect(toWorld(frame, 3, -5)).toEqual({ x: 3, z: 105 });
    expect(toWorldDir(frame, 0, 1)).toEqual({ x: 0, z: -1 });
  });

  it('Mittelstation: gemittelte Richtung; ohne Mittelstation ein Fehler', () => {
    const withMiddle = { bottom: { x: 0, z: 100 }, middle: { x: 0, z: 50 }, top: { x: 50, z: 0 } };
    const frame = stationFrame(withMiddle, 'middle');
    expect(frame.center).toEqual({ x: 0, z: 50 });
    // Mittel aus (0, −1) und (0,707, −0,707) → normiert.
    const mx = 0.7071067811865476;
    const mz = -1 - 0.7071067811865476;
    const length = Math.hypot(mx, mz);
    expect(frame.dir.x).toBeCloseTo(mx / length, 9);
    expect(frame.dir.z).toBeCloseTo(mz / length, 9);
    expect(() => stationFrame(lift, 'middle')).toThrow();
    // Die Talstation zeigt zur Mittelstation.
    expect(stationFrame(withMiddle, 'bottom').dir).toEqual({ x: 0, z: -1 });
  });
});
