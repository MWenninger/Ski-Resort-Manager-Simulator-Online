import { describe, expect, it } from 'vitest';
import {
  CHAIR_CLEARANCE,
  difficultyForSlope,
  liftRidePath,
  LIFT_LINE_SPECS,
  middleStationProgress,
  pointAlongPolyline,
  polylineLength,
  riderPoint,
  SEAT_OFFSET,
  STATION_EXIT_MIN_CLEARANCE,
  STATION_LENGTH,
  SUPPORT_MAX_SPACING,
  type RidePath,
} from './geometry';
import { CHAIR_DECK_DROP, STATION_SPECS } from './station-layout';
import type { LiftType, Vec2 } from './state';
import type { Terrain } from './terrain';
import { createFixtureTerrain, staticTerrain } from './testing/fixture';

describe('Geometrie', () => {
  it('ordnet Gefälle der Schwierigkeit zu', () => {
    expect(difficultyForSlope(0.2)).toBe('blue');
    expect(difficultyForSlope(0.25)).toBe('red');
    expect(difficultyForSlope(0.4)).toBe('red');
    expect(difficultyForSlope(0.41)).toBe('black');
  });

  it('läuft am Linienzug entlang', () => {
    const points = [{ x: 0, z: 0 }, { x: 0, z: 100 }, { x: 100, z: 100 }];
    expect(polylineLength(points)).toBe(200);
    expect(pointAlongPolyline(points, 150).point).toEqual({ x: 50, z: 100 });
    expect(pointAlongPolyline(points, 150).direction).toEqual({ x: 1, z: 0 });
    expect(pointAlongPolyline(points, 999).point).toEqual({ x: 100, z: 100 });
  });

  it('Sessellift: Fahrlinie gleich dem Seil, Gast sitzt SEAT_OFFSET darunter', () => {
    const terrain = createFixtureTerrain();
    const lift = { type: 'chair4' as const, bottom: { x: 0, z: 180 }, top: { x: 0, z: -220 } };
    const path = liftRidePath(terrain, lift);
    // Mit der Seilluft 10 m (`CHAIR_CLEARANCE`) braucht der Hang Stützen; das Seil ist nur noch zwischen den Stützen gerade,
    // die Fahrlinie also nicht kürzer als die Gerade (je Station 10 m waagerecht, dazwischen Ausfahrt → Einfahrt).
    expect(path.length).toBeGreaterThanOrEqual(10 + Math.hypot(380, 120) + 10 - 1e-6);
    const p = riderPoint(path, 0.5);
    expect(p.x).toBeCloseTo(0);
    // Der Gast sitzt SEAT_OFFSET unter dem Seil, das Seil hält mindestens die Seilluft zum Gelände.
    const cableY = p.y + SEAT_OFFSET;
    expect(cableY - terrain.heightAt(p.x, p.z)).toBeGreaterThanOrEqual(CHAIR_CLEARANCE - 1e-6);
    expect(middleStationProgress(path)).toBeNull();
  });

  it('Schlepplift: Gast fährt am Boden, die Fahrlinie folgt dem Gelände', () => {
    const terrain = createFixtureTerrain();
    const path = liftRidePath(terrain, { type: 'drag', bottom: { x: 0, z: 300 }, top: { x: 0, z: -100 } });
    for (const point of path.points) expect(point.y).toBeCloseTo(terrain.heightAt(point.x, point.z));
    // Knick bei z = 200 (Tal → Hang): Länge = 100 m flach + Hang
    expect(path.length).toBeCloseTo(100 + Math.hypot(300, 90));
    const p = riderPoint(path, 0.8);
    expect(p.y).toBeCloseTo(terrain.heightAt(p.x, p.z), 0);
    expect(LIFT_LINE_SPECS.drag.riderOffset).toBe(0);
  });

  it('Gondel mit Mittelstation: zwei Abschnitte, Fortschritt der Mitte nach Länge', () => {
    const terrain = createFixtureTerrain();
    // Ganz am gleichmäßigen Hang (Höhe 0,3 × (200 − z)).
    const lift = { type: 'gondola' as const, bottom: { x: 0, z: 180 }, middle: { x: 0, z: -100 }, top: { x: 0, z: -400 } };
    const path = liftRidePath(terrain, lift);
    const h = LIFT_LINE_SPECS.gondola.lineHeight;
    // Inzwischen: Ausfahrt Tal, Einfahrt und Ausfahrt Mitte, Einfahrt Berg; die Mittelstation liegt zwischen ihren beiden Punkten.
    expect(path.stationExits).toHaveLength(4);
    const middleIndex = (path.stationExits[1] ?? 0) + 1;
    expect(path.points[middleIndex]).toMatchObject({ x: 0, z: -100 });
    expect(path.points).toHaveLength(path.supports.length + 7);
    expect(middleStationProgress(path)).toBeCloseTo((path.cumulative[middleIndex] ?? 0) / path.length);
    const atMiddle = riderPoint(path, middleStationProgress(path) ?? 0);
    expect(atMiddle.z).toBeCloseTo(-100);
    expect(atMiddle.y).toBeCloseTo(90 + h - LIFT_LINE_SPECS.gondola.riderOffset);
  });
});

describe('Waagerechte Stationsstrecke', () => {
  const CABLE_TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];
  const bottom = { x: 0, z: 400 };
  const top = { x: 0, z: -500 };

  /** Gleichmäßiger Hang mit Steigung `slope` Richtung −z (Tal bei z = 400 auf Höhe 0). */
  function ramp(slope: number, heightAt: (x: number, z: number) => number = (_x, z) => slope * (400 - z)): Terrain {
    const half = 1500;
    const contains = (x: number, z: number): boolean => Math.abs(x) <= half && Math.abs(z) <= half;
    return staticTerrain({
      width: 2 * half,
      depth: 2 * half,
      minHeight: -1000,
      maxHeight: 3000,
      treeLine: 2000,
      arrival: { x: 0, z: half },
      heightAt,
      slopeAt: () => slope,
      zoneAt: () => 'meadow',
      isBuildable: contains,
      contains,
    });
  }

  const flat = (a: Vec2, b: Vec2): number => Math.hypot(b.x - a.x, b.z - a.z);

  /** Indizes der Stationsmitten: je Station die Punkte neben den Aus-/Einfahrtspunkten. */
  function centers(path: RidePath): number[] {
    const result = [0];
    for (let k = 1; k + 1 < path.stationExits.length; k += 2) result.push((path.stationExits[k] ?? 0) + 1);
    result.push(path.points.length - 1);
    return result;
  }

  it('Ausfahrtspunkte: Tal und Berg je einer, Mittelstation zwei, Schlepplift keiner', () => {
    const terrain = ramp(0.3);
    for (const type of CABLE_TYPES) {
      const path = liftRidePath(terrain, { type, bottom, top });
      expect(path.stationExits).toEqual([1, path.points.length - 2]);
    }
    const gondola = liftRidePath(terrain, { type: 'gondola', bottom, middle: { x: 0, z: -50 }, top });
    expect(gondola.stationExits).toHaveLength(4);
    const [, entering, leaving] = gondola.stationExits;
    expect((leaving ?? 0) - (entering ?? 0)).toBe(2);
    expect(gondola.points[(entering ?? 0) + 1]).toMatchObject({ x: 0, z: -50 });
    expect(liftRidePath(terrain, { type: 'drag', bottom, top }).stationExits).toEqual([]);
  });

  it('das Seil liegt innerhalb ±Stationslänge/2 waagerecht auf Stationsseilhöhe, der Gast auf Deckhöhe', () => {
    for (const slope of [0, 0.3, 0.4]) {
      const terrain = ramp(slope);
      for (const type of CABLE_TYPES) {
        const lines = [
          { type, bottom, top },
          ...(type === 'gondola' ? [{ type, bottom, middle: { x: 0, z: -50 }, top }] : []),
        ];
        for (const line of lines) {
          const path = liftRidePath(terrain, line);
          const half = STATION_LENGTH[type] / 2;
          for (const c of centers(path)) {
            const center = path.points[c];
            if (!center) throw new Error('Stationsmitte fehlt');
            const ground = terrain.heightAt(center.x, center.z);
            expect(center.y).toBeCloseTo(ground + STATION_SPECS[type].cableHeight, 9);
            for (const e of [c - 1, c + 1]) {
              if (!path.stationExits.includes(e)) continue;
              const exit = path.points[e];
              if (!exit) throw new Error('Ausfahrtspunkt fehlt');
              expect(exit.y).toBeCloseTo(center.y, 9);
              expect(flat(center, exit)).toBeCloseTo(half, 9);
              // Gast (Sitzpunkt bzw. Kabinenboden) zwischen Mitte und Ausfahrt waagerecht: Gondel auf dem Deck, Sessel
              // `CHAIR_DECK_DROP` über dem Deck.
              const from = path.cumulative[Math.min(c, e)] ?? 0;
              const to = path.cumulative[Math.max(c, e)] ?? 0;
              const drop = type === 'gondola' ? 0 : CHAIR_DECK_DROP;
              for (const f of [0, 0.5, 1]) {
                const rider = riderPoint(path, (from + (to - from) * f) / path.length);
                expect(rider.y).toBeCloseTo(ground + STATION_SPECS[type].deck + drop, 6);
              }
            }
          }
        }
      }
    }
  });

  it('an der Hallenstirn liegt das Seil unter der Wandoberkante (Hang bis 50 %)', () => {
    // Gemessen genau bei halber Stationslänge von der Mitte; bei steilerem Hang wird die waagerechte Strecke verkürzt
    // (mindestens 1 m Luft am Ausfahrtspunkt) und das Seil steigt noch in der Halle (8er ab etwa 55 %).
    for (const slope of [0, 0.2, 0.4, 0.5]) {
      const terrain = ramp(slope);
      for (const type of CABLE_TYPES) {
        const path = liftRidePath(terrain, { type, bottom, top });
        const spec = STATION_SPECS[type];
        const half = STATION_LENGTH[type] / 2;
        for (const c of centers(path)) {
          const center = path.points[c];
          if (!center) continue;
          const ground = terrain.heightAt(center.x, center.z);
          const step = c === 0 ? 1 : -1;
          let y = NaN;
          for (let i = c; i + step >= 0 && i + step < path.points.length; i += step) {
            const a = path.points[i];
            const b = path.points[i + step];
            if (!a || !b) continue;
            const da = flat(center, a);
            const db = flat(center, b);
            if (da <= half && db >= half) {
              y = a.y + ((b.y - a.y) * (half - da)) / Math.max(1e-9, db - da);
              break;
            }
          }
          expect(y - ground).toBeLessThan(spec.wall);
        }
      }
    }
  });

  it('Mittelstation: der Abschnitt ab der Mitte (eigene Fahrlinie im Netz) deckt sich mit der Fahrlinie des ganzen Lifts', () => {
    const terrain = ramp(0.35);
    // Mittelstation leicht seitlich: die Fahrlinie knickt dort.
    const middle = { x: 60, z: -50 };
    const whole = liftRidePath(terrain, { type: 'gondola', bottom, middle, top });
    const section = liftRidePath(terrain, { type: 'gondola', bottom: middle, top });
    const start = (whole.stationExits[1] ?? 0) + 1;
    expect(whole.points.slice(start)).toEqual(section.points);
    const progress = middleStationProgress(whole) ?? 0;
    expect(progress * whole.length).toBeCloseTo(whole.cumulative[start] ?? 0, 9);
    expect(whole.length - progress * whole.length).toBeCloseTo(section.length, 6);
  });

  it('steile Station (60 % und Höchststeigung je Typ): Fahrlinie ohne problem, frei vom Gelände, wenige Stützen', () => {
    const cases: { type: LiftType; slope: number }[] = [
      ...CABLE_TYPES.map((type) => ({ type, slope: 0.6 })),
      { type: 'chair4', slope: 0.9 },
      { type: 'chair8', slope: 0.9 },
      { type: 'gondola', slope: 1.1 },
    ];
    for (const { type, slope } of cases) {
      const terrain = ramp(slope);
      const line = { type, bottom, top: { x: 0, z: 0 } };
      const path = liftRidePath(terrain, line);
        const [exit, entry] = path.stationExits;
      if (exit === undefined || entry === undefined) throw new Error('Ausfahrtspunkte fehlen');
      // Waagerecht in der Station, am Ausfahrtspunkt mindestens 1 m Luft (die Strecke wird bei Bedarf verkürzt).
      expect(path.points[exit]?.y).toBeCloseTo(path.points[0]?.y ?? NaN, 9);
      for (const index of [exit, entry]) {
        const p = path.points[index];
        if (p) expect(p.y - terrain.heightAt(p.x, p.z)).toBeGreaterThanOrEqual(STATION_EXIT_MIN_CLEARANCE - 1e-9);
      }
      // Zwischen den Ausfahrtspunkten nirgends unter dem Gelände, außerhalb der Gebäudezone mit voller Luft.
      const relief = STATION_LENGTH[type] / 2;
      const exitPoint = path.points[exit];
      const entryPoint = path.points[entry];
      if (!exitPoint || !entryPoint) throw new Error('Ausfahrtspunkte fehlen');
      for (let i = exit + 1; i <= entry; i++) {
        const a = path.points[i - 1];
        const b = path.points[i];
        if (!a || !b) continue;
        for (let t = 0; t <= 1; t += 0.05) {
          const x = a.x + (b.x - a.x) * t;
          const z = a.z + (b.z - a.z) * t;
          const air = a.y + (b.y - a.y) * t - terrain.heightAt(x, z);
          expect(air).toBeGreaterThanOrEqual(STATION_EXIT_MIN_CLEARANCE - 1e-6);
          const near = Math.min(flat({ x, z }, exitPoint), flat({ x, z }, entryPoint));
          if (near >= relief) expect(air).toBeGreaterThanOrEqual(LIFT_LINE_SPECS[type].clearance - 1e-6);
        }
      }
      // Kein Anschmiegen ans Gelände (Stützen alle 30 m): Stützenabstand wie bei der normalen Planung.
      const span = flat(exitPoint, entryPoint);
      expect(path.supports.length).toBeLessThanOrEqual(Math.ceil(span / SUPPORT_MAX_SPACING) + 2);
    }
  });
});

describe('Zwischenspeicher der Fahrlinie', () => {
  const lift = { type: 'gondola' as const, bottom: { x: 0, z: 150 }, top: { x: 0, z: -400 } };

  it('gleiche Anlage am gleichen Gelände: dasselbe Ergebnis ohne Neuberechnung, andere Anlage: anderes', () => {
    const terrain = createFixtureTerrain();
    const first = liftRidePath(terrain, lift);
    expect(liftRidePath(terrain, { ...lift })).toBe(first);
    const other = liftRidePath(terrain, { ...lift, top: { x: 0, z: -401 } });
    expect(other).not.toBe(first);
    expect(other.length).toBeGreaterThan(first.length);
    const withMiddle = liftRidePath(terrain, { ...lift, middle: { x: 0, z: -100 } });
    expect(withMiddle).not.toBe(first);
    expect(withMiddle.stationProgress).toHaveLength(3);
    expect(liftRidePath(terrain, { ...lift, type: 'chair6' })).not.toBe(first);
  });

  it('ändert sich die Revision der Änderungsschicht oder das Gelände, wird neu gerechnet', () => {
    const terrain = createFixtureTerrain();
    const first = liftRidePath(terrain, lift);
    // Anderes Gelände-Objekt (z. B. Vorschau mit anderen Änderungen): eigener Speicher.
    const flatTerrain = staticTerrain({ ...terrain, heightAt: (x: number, z: number) => terrain.heightAt(x, z) + 50 } as never);
    const shifted = liftRidePath(flatTerrain, lift);
    expect(shifted).not.toBe(first);
    expect(shifted.points[0]?.y).toBeCloseTo((first.points[0]?.y ?? 0) + 50, 6);
    // Dasselbe Objekt, aber neue Revision.
    const mutable = { ...terrain, revision: 0 } as { revision: number } & Terrain;
    const before = liftRidePath(mutable, lift);
    expect(liftRidePath(mutable, lift)).toBe(before);
    mutable.revision = 1;
    const after = liftRidePath(mutable, lift);
    expect(after).not.toBe(before);
    expect(after.length).toBeCloseTo(before.length, 9);
  });

  it('der Speicher ist klein: auch viele verschiedene Anlagen werden nacheinander richtig gerechnet', () => {
    const terrain = createFixtureTerrain();
    const lengths: number[] = [];
    for (let i = 0; i < 40; i++) lengths.push(liftRidePath(terrain, { ...lift, top: { x: i, z: -400 } }).length);
    for (let i = 0; i < 40; i += 7) expect(liftRidePath(terrain, { ...lift, top: { x: i, z: -400 } }).length).toBe(lengths[i]);
  });
});
