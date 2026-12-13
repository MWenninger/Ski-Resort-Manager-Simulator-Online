// Anstell-Zone der Stationen: Weg, Plätze, Maße, Koordinatensystem.
import { describe, expect, it } from 'vitest';
import {
  CABLE_OFFSET,
  LOAD_ALONG,
  LOAD_LEAD,
  loadingSeatOffsets,
  QUEUE_DRAG_ROW_START,
  QUEUE_LANE_WIDTH,
  QUEUE_SPACING,
  QUEUE_RAMP_MIN_RUN,
  QUEUE_RAMP_RUN_PER_RISE,
  QUEUE_LANDING_DEPTH,
  QUEUE_LANDING_WALL_GAP,
  QUEUE_GATE_WIDTH,
  QUEUE_ROW_LENGTH,
  queueAccessBounds,
  queueEntry,
  queueHeight,
  queuePointAt,
  queueRampParts,
  queueSlot,
  queueSlotCount,
  queueZoneBounds,
  queueZoneLayout,
  queueZonePath,
  SEAT_WIDTH,
  SEATS_PER_CARRIER,
  STATION_SPECS,
  stationFrame,
  techRoomRect,
  toWorld,
  toWorldDir,
} from './station-layout';
import type { LiftType } from './state';

const ALL_TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];
const CABLE_TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];

describe('Anstell-Zone: Maße', () => {
  it('ohne Gassen: gerade Reihe von 12 m, Breite 1 m, Abstand der Wartenden 0,8 m (inzwischen, Maßstab 1,8 m)', () => {
    expect(QUEUE_ROW_LENGTH).toBe(12);
    expect(QUEUE_LANE_WIDTH).toBe(1);
    expect(QUEUE_SPACING).toBe(0.8);
    for (const type of ALL_TYPES) {
      const layout = queueZoneLayout(type, 'bottom');
      expect(layout.rowEndSide - layout.columnSide).toBe(QUEUE_ROW_LENGTH);
    }
    expect(queueZoneLayout('drag', 'bottom').columnSide).toBeCloseTo(CABLE_OFFSET.drag + QUEUE_DRAG_ROW_START, 9);
  });

  it('Einstiegslinie liegt CABLE_OFFSET + LOAD_LEAD vor der Stationsmitte; Gruppe sitzt um den Bergfahrt-Strang', () => {
    for (const type of ALL_TYPES) {
      expect(LOAD_ALONG[type]).toBeCloseTo(CABLE_OFFSET[type] + LOAD_LEAD, 9);
      const offsets = loadingSeatOffsets(type);
      expect(offsets).toHaveLength(SEATS_PER_CARRIER[type]);
      const mean = offsets.reduce((a, b) => a + b, 0) / offsets.length;
      expect(mean).toBeCloseTo(CABLE_OFFSET[type], 9);
      if (offsets.length > 1) expect((offsets[1] ?? 0) - (offsets[0] ?? 0)).toBeCloseTo(SEAT_WIDTH, 9);
    }
  });
});

describe('Anstell-Zone: Weg', () => {
  it('Plätze: die Reihe (15 und mehr) plus Rampe und Deck, für alle Typen, Tal- und Mittelstation', () => {
    for (const type of ALL_TYPES) {
      for (const which of type === 'drag' ? (['bottom'] as const) : (['bottom', 'middle'] as const)) {
        const path = queueZonePath(type, which);
        expect(path.length).toBeGreaterThanOrEqual(QUEUE_ROW_LENGTH);
        expect(queueSlotCount(path)).toBeGreaterThanOrEqual(Math.floor(QUEUE_ROW_LENGTH / QUEUE_SPACING) + 1);
        // Alle Punkte liegen auf der Spur des Drehkreuzes (gerade Reihe quer zur Wand), außer der Wartelinie.
        for (const p of path.points.slice(0, -1)) expect(p.along).toBeCloseTo(path.layout.gateAlong, 9);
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
      // Der Abstand benachbarter Plätze auf gerader Strecke ist QUEUE_SPACING.
      const a = queuePointAt(path, path.length - 0.5);
      const b = queuePointAt(path, path.length - 0.5 - QUEUE_SPACING);
      expect(Math.hypot(a.side - b.side, a.along - b.along)).toBeCloseTo(QUEUE_SPACING, 6);
    }
  });

  it('Plätze in Reihe und Rampe liegen außerhalb des Gebäudes; auf dem Deck nur innerhalb der Halle hinter der Wand', () => {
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

  it('Zone: Reihe quer nach außen rechts der Station, nicht hinter der Station (Talstation)', () => {
    for (const type of ALL_TYPES) {
      const b = queueZoneBounds(type, 'bottom');
      const layout = queueZoneLayout(type, 'bottom');
      expect(b.side1).toBeCloseTo(layout.rowEndSide, 9);
      expect(b.side1).toBeLessThanOrEqual(STATION_SPECS[type].width / 2 + 5 + QUEUE_ROW_LENGTH);
      // Keine Gassen mehr hinter der Rückwand: die Zone liegt neben der Halle.
      if (type !== 'drag') expect(b.along0).toBeGreaterThan(-STATION_SPECS[type].length / 2);
    }
  });

  it('Rampe: Weg steigt von 0 (Boden) auf 1 (Deck), Seilbahnen haben Rampe und Deck, der Schlepplift nur Gehweg', () => {
    for (const type of ALL_TYPES) {
      const path = queueZonePath(type, 'bottom');
      const kinds = path.sections.map((s) => s.kind);
      if (type === 'drag') {
        expect(kinds).toEqual(['lane']);
        expect(path.points.every((p) => p.rise === 0)).toBe(true);
        continue;
      }
      // Der Abschnitt heißt aus der Treppenzeit weiter `stair` (rider/lift-ride.ts liest ihn), meint aber die Rampe.
      expect(kinds).toEqual(['lane', 'stair', 'deck']);
      const ramp = path.sections[1]!;
      expect(queuePointAt(path, ramp.from).rise).toBeCloseTo(0, 9);
      expect(queuePointAt(path, ramp.to).rise).toBeCloseTo(1, 9);
      expect(queuePointAt(path, path.length).rise).toBe(1);
      // Eine gerade Rampe ohne Stufen und Kehre, Länge 1:8 (mindestens `QUEUE_RAMP_MIN_RUN`), aufs Deck von 0,35 m.
      const layout = path.layout;
      const run = ramp.to - ramp.from;
      expect(run).toBeCloseTo(layout.rampRun, 9);
      expect(run).toBeGreaterThanOrEqual(QUEUE_RAMP_MIN_RUN - 1e-9);
      expect(run).toBeGreaterThanOrEqual(STATION_SPECS[type].deck * QUEUE_RAMP_RUN_PER_RISE - 1e-9);
      expect(run).toBeLessThan(4);
      // Man fährt nur seitlich hinauf: auf der ganzen Rampe bleibt `along` gleich (Spur des Drehkreuzes), nur `side` ändert sich,
      // und zwar von außen (Fuß, `columnSide`) zur Wand hin (kleiner werdend).
      let lastSide = Infinity;
      for (let d = ramp.from; d <= ramp.to; d += 0.25) {
        const p = queuePointAt(path, d);
        expect(p.along).toBeCloseTo(layout.gateAlong, 9);
        expect(p.headingAlong).toBeCloseTo(0, 9);
        expect(p.headingSide).toBeCloseTo(-1, 9);
        expect(p.side).toBeLessThanOrEqual(lastSide + 1e-9);
        lastSide = p.side;
      }
      expect(queuePointAt(path, ramp.from).side).toBeCloseTo(layout.columnSide, 9);
      expect(queuePointAt(path, ramp.to).side).toBeCloseTo(layout.rampTopSide, 9);
      // Fuß außen: Rampenfuß = Anfang der Reihe, oben das Podest vor der Wand (Wandmitte + Abstand + Tiefe), dazwischen `rampRun`.
      const half = STATION_SPECS[type].width / 2;
      expect(layout.rampTopSide).toBeCloseTo(half + QUEUE_LANDING_WALL_GAP + QUEUE_LANDING_DEPTH, 9);
      expect(layout.columnSide - layout.rampTopSide).toBeCloseTo(layout.rampRun, 9);
      expect(layout.columnSide).toBeGreaterThan(half);
      // Rampe und Podest liegen über der Wandöffnung (Breite wie die Öffnung), Öffnung ganz in der Halle.
      const parts = queueRampParts(layout)!;
      expect(parts.ramp.along0).toBe(layout.opening[0]);
      expect(parts.ramp.along1).toBe(layout.opening[1]);
      expect(parts.ramp.along1 - parts.ramp.along0).toBeCloseTo(QUEUE_GATE_WIDTH, 9);
      expect(parts.landing.along0).toBe(layout.opening[0]);
      expect(parts.landing.along1).toBe(layout.opening[1]);
      expect(parts.landing.side1).toBe(parts.ramp.side0);
      expect(layout.opening[0]).toBeGreaterThan(-STATION_SPECS[type].length / 2);
      expect(layout.gateAlong).toBeGreaterThanOrEqual(layout.opening[0]);
      expect(layout.gateAlong).toBeLessThanOrEqual(layout.opening[1]);
      // Höhe: Boden + (Deck − Boden) · rise.
      expect(queueHeight(0, 10, 14.5)).toBe(10);
      expect(queueHeight(1, 10, 14.5)).toBe(14.5);
      expect(queueHeight(0.5, 10, 14.5)).toBeCloseTo(12.25, 9);
    }
  });

  it('Rampe und Podest stoßen nicht an den Technikraum; Zugangsrechteck = Podest + Rampe (Tal- und Mittelstation)', () => {
    const overlap = (a: { side0: number; side1: number; along0: number; along1: number }, b: { side0: number; side1: number; along0: number; along1: number }): boolean =>
      a.side0 < b.side1 && b.side0 < a.side1 && a.along0 < b.along1 && b.along0 < a.along1;
    for (const type of CABLE_TYPES) {
      for (const which of ['bottom', 'middle'] as const) {
        const layout = queueZoneLayout(type, which);
        const parts = queueRampParts(layout)!;
        const room = techRoomRect(type)!;
        expect(overlap(parts.ramp, room)).toBe(false);
        expect(overlap(parts.landing, room)).toBe(false);
        const access = queueAccessBounds(type, which)!;
        expect(access.side0).toBeCloseTo(parts.landing.side0, 9);
        expect(access.side1).toBeCloseTo(layout.columnSide, 9);
        expect(access.along0).toBeCloseTo(layout.opening[0], 9);
        expect(access.along1).toBeCloseTo(layout.opening[1], 9);
      }
    }
    expect(queueAccessBounds('drag', 'bottom')).toBeNull();
  });

  it('Mittelstation: wie die Talstation aufgebaut (nicht gespiegelt)', () => {
    for (const type of CABLE_TYPES) {
      const bottom = queueZonePath(type, 'bottom');
      const middle = queueZonePath(type, 'middle');
      expect(middle.points).toEqual(bottom.points);
      expect(middle.length).toBeCloseTo(bottom.length, 9);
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
