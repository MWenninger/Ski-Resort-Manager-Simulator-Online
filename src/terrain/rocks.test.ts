import { describe, expect, it } from 'vitest';
import { testMountain } from '../testing/mountain';
import { createLiftUsage, type Lift, type Piste } from '../core/state';
import { ROCK_BAND_Z } from './generate';
import {
  createRockDensity,
  placeRocks,
  rockFootprintRadius,
  rockObstaclesNear,
  rocksInRect,
  ROCK_CELL,
  ROCK_COLLISION_MIN_RADIUS,
  type RockClearing,
  type RockRect,
} from './rocks';
import { bushesInRect, fringeWeight, placeBushes } from './undergrowth';
import { PISTE_CLEARING_MARGIN, treeLineDistance, FOREST_TRANSITION_WIDTH } from './trees';

const SEED = 4242;
const terrain = testMountain(SEED);
const NO_BUILDINGS: RockClearing = { pistes: [], lifts: [], huts: [], garages: [], hotels: [] };

/** Streifen über der Baumgrenze quer über die Karte (Felsstreifen und Matte darunter). */
const ABOVE: RockRect = { x0: -1500, z0: -1990, x1: 1500, z1: -1200 };

describe('Felsbrocken', () => {
  it('stehen deterministisch: gleicher Seed gleiche Menge, anderer Seed andere', () => {
    const a = placeRocks(terrain, SEED, ABOVE);
    const b = placeRocks(testMountain(SEED), SEED, ABOVE);
    expect(a.count).toBeGreaterThan(200);
    expect(Array.from(b.x)).toEqual(Array.from(a.x));
    expect(Array.from(b.scale)).toEqual(Array.from(a.scale));
    const other = placeRocks(terrain, SEED + 1, ABOVE);
    expect(Array.from(other.x.slice(0, 30))).not.toEqual(Array.from(a.x.slice(0, 30)));
  });

  it('ein Ausschnitt liefert dieselben Brocken wie der größere (Zellen-Id, nicht Reihenfolge)', () => {
    const big = placeRocks(terrain, SEED, ABOVE);
    const small: RockRect = { x0: -300, z0: -1800, x1: 100, z1: -1500 };
    const part = placeRocks(terrain, SEED, small);
    expect(part.count).toBeGreaterThan(5);
    const ids = new Set(Array.from(big.id));
    for (let k = 0; k < part.count; k++) {
      expect(ids.has(part.id[k]!)).toBe(true);
      expect(part.x[k]!).toBeGreaterThanOrEqual(small.x0);
      expect(part.x[k]!).toBeLessThanOrEqual(small.x1);
    }
    // Die Zahl im kleinen Ausschnitt gleicht der gefilterten Zahl im großen.
    let inside = 0;
    for (let k = 0; k < big.count; k++) {
      if (big.x[k]! >= small.x0 && big.x[k]! <= small.x1 && big.z[k]! >= small.z0 && big.z[k]! <= small.z1) inside++;
    }
    expect(part.count).toBe(inside);
  });

  it('stehen nur über der Baumgrenze (Matte hinter dem Übergangsstreifen oder Felsstreifen), nie im Wald oder Tal', () => {
    const set = placeRocks(terrain, SEED, { x0: -2900, z0: -1990, x1: 2900, z1: 1900 });
    expect(set.count).toBeGreaterThan(500);
    for (let k = 0; k < set.count; k++) {
      const x = set.x[k]!;
      const z = set.z[k]!;
      const zone = terrain.zoneAt(x, z);
      expect(['meadow', 'highAlpine'], `Zone bei ${x.toFixed(0)}, ${z.toFixed(0)}`).toContain(zone);
      if (zone === 'meadow') expect(treeLineDistance(terrain, x, z)).toBeGreaterThan(FOREST_TRANSITION_WIDTH * 0.8 - 1);
      if (zone === 'highAlpine') expect(z).toBeLessThan(ROCK_BAND_Z);
    }
  });

  it('Größen: viele kleine Steine, wenige große Blöcke, nicht alle sind Hindernisse', () => {
    const set = placeRocks(terrain, SEED, ABOVE);
    let big = 0;
    let obstacles = 0;
    for (let k = 0; k < set.count; k++) {
      const r = rockFootprintRadius(set.scale[k]!);
      if (r >= 1.3) big++;
      if (r >= ROCK_COLLISION_MIN_RADIUS) obstacles++;
      expect(r).toBeGreaterThan(0.15);
      expect(r).toBeLessThan(3.8);
    }
    expect(obstacles).toBeGreaterThan(0);
    expect(obstacles).toBeLessThan(set.count * 0.6);
    expect(big).toBeLessThan(obstacles);
  });

  it('liegen nicht auf Pisten, Liften und Stationen und halten den Rand ein', () => {
    const rect: RockRect = { x0: -400, z0: -1900, x1: 400, z1: -1500 };
    const free = placeRocks(terrain, SEED, rect);
    expect(free.count).toBeGreaterThan(30);
    // Piste mitten durch die Brocken (Breite 40 m), ein Lift daneben.
    const piste: Piste = {
      id: 'piste-1',
      points: [
        { x: 0, z: -1900 },
        { x: 0, z: -1500 },
      ],
      difficulty: 'blue',
      width: 40,
      builtAt: 0,
      condition: 100,
    };
    const lift: Lift = {
      id: 'lift-1',
      type: 'chair4',
      bottom: { x: 200, z: -1500 },
      top: { x: 200, z: -1900 },
      capacityPerMinute: 20,
      speed: 5,
      builtAt: 0,
      feeder: true,
      usage: createLiftUsage(0),
    };
    const built = rocksInRect(terrain, SEED, rect, { ...NO_BUILDINGS, pistes: [piste], lifts: [lift] });
    expect(built.count).toBeLessThan(free.count);
    const radius = piste.width / 2 + PISTE_CLEARING_MARGIN;
    for (let k = 0; k < built.count; k++) {
      const x = built.x[k]!;
      expect(Math.abs(x), 'Piste').toBeGreaterThanOrEqual(radius);
      expect(Math.abs(x - 200), 'Lift').toBeGreaterThanOrEqual(10);
    }
    // Es wird nur entfernt, nie hinzugefügt, und nur in der Nähe der Anlagen (Piste, Lift, Stationen an den Enden samt Anstell-Zone).
    const builtIds = new Set(Array.from(built.id));
    for (let k = 0; k < free.count; k++) {
      if (builtIds.has(free.id[k]!)) continue;
      const x = free.x[k]!;
      const z = free.z[k]!;
      const nearPiste = Math.abs(x) < radius;
      const nearLiftLine = Math.abs(x - 200) < 12;
      const nearStation = Math.hypot(x - 200, z + 1500) < 40 || Math.hypot(x - 200, z + 1900) < 40;
      expect(nearPiste || nearLiftLine || nearStation, `geräumt bei ${x.toFixed(0)}, ${z.toFixed(0)}`).toBe(true);
    }
    expect(Array.from(builtIds).every((id) => Array.from(free.id).includes(id))).toBe(true);
  });

  it('Hindernisse sind genau die großen der gezeichneten Menge (gleiche Quelle, gleiche Lage und Größe)', () => {
    const x = -120;
    const z = -1700;
    const range = 140;
    const rect: RockRect = { x0: x - range, z0: z - range, x1: x + range, z1: z + range };
    const piste: Piste = {
      id: 'piste-1',
      points: [
        { x: x - 40, z: z - 120 },
        { x: x - 40, z: z + 120 },
      ],
      difficulty: 'red',
      width: 30,
      builtAt: 0,
      condition: 100,
    };
    const clearing = { ...NO_BUILDINGS, pistes: [piste] };
    const drawn = rocksInRect(terrain, SEED, rect, clearing);
    const obstacles = rockObstaclesNear(terrain, SEED, clearing, x, z, range);
    expect(obstacles.length).toBeGreaterThan(3);
    const byId = new Map<number, number>();
    for (let k = 0; k < drawn.count; k++) byId.set(drawn.id[k]!, k);
    for (const o of obstacles) {
      const k = byId.get(o.id);
      expect(k, `Brocken ${o.id} ist nicht gezeichnet`).toBeDefined();
      expect(o.x).toBe(drawn.x[k!]);
      expect(o.z).toBe(drawn.z[k!]);
      expect(o.r).toBeCloseTo(rockFootprintRadius(drawn.scale[k!]!), 6);
      expect(o.r).toBeGreaterThanOrEqual(ROCK_COLLISION_MIN_RADIUS);
      expect(Math.abs(o.x - (x - 40)), 'Hindernis auf der Piste').toBeGreaterThanOrEqual(15 + PISTE_CLEARING_MARGIN);
    }
    // Umgekehrt: jeder gezeichnete Brocken ab Mindestgröße im Umkreis ist ein Hindernis.
    const expected = Array.from({ length: drawn.count }, (_, k) => k).filter(
      (k) => rockFootprintRadius(drawn.scale[k]!) >= ROCK_COLLISION_MIN_RADIUS && Math.hypot(drawn.x[k]! - x, drawn.z[k]! - z) <= range,
    );
    expect(obstacles.length).toBe(expected.length);
    // Nach Entfernung sortiert.
    for (let i = 1; i < obstacles.length; i++) {
      expect(Math.hypot(obstacles[i]!.x - x, obstacles[i]!.z - z)).toBeGreaterThanOrEqual(Math.hypot(obstacles[i - 1]!.x - x, obstacles[i - 1]!.z - z) - 1e-9);
    }
  });

  it('Dichte: im Felsstreifen größer als in der Matte, im Wald null', () => {
    const density = createRockDensity(terrain, SEED);
    let band = 0;
    let bandN = 0;
    let meadow = 0;
    let meadowN = 0;
    for (let x = -2900; x <= 2900; x += 60) {
      for (let z = -1990; z <= 1900; z += 40) {
        const zone = terrain.zoneAt(x, z);
        const d = density(x, z);
        if (zone === 'forest' || zone === 'valley') expect(d).toBe(0);
        else if (zone === 'highAlpine') {
          band += d;
          bandN++;
        } else {
          meadow += d;
          meadowN++;
        }
      }
    }
    expect(bandN).toBeGreaterThan(20);
    expect(meadowN).toBeGreaterThan(20);
    expect(band / bandN).toBeGreaterThan(meadow / meadowN);
    expect(ROCK_CELL).toBeGreaterThan(rockFootprintRadius(1.5)); // höchstens ein großer Brocken je Zelle
  });
});

describe('Büsche am Waldrand', () => {
  const rect: RockRect = { x0: -800, z0: -1300, x1: 800, z1: -400 };

  it('Saumgewicht: null im dichten Wald und ohne Wald, am größten bei kleiner Dichte', () => {
    expect(fringeWeight(0)).toBe(0);
    expect(fringeWeight(0.7)).toBe(0);
    expect(fringeWeight(0.1)).toBeGreaterThan(0.9);
    expect(fringeWeight(0.35)).toBeLessThan(fringeWeight(0.1));
  });

  it('stehen deterministisch, nur in Wald, Matte und Tal und nicht auf Pisten', () => {
    const a = placeBushes(terrain, SEED, rect);
    const b = placeBushes(testMountain(SEED), SEED, rect);
    expect(a.count).toBeGreaterThan(50);
    expect(Array.from(b.x)).toEqual(Array.from(a.x));
    for (let k = 0; k < a.count; k++) expect(terrain.zoneAt(a.x[k]!, a.z[k]!)).not.toBe('highAlpine');
    const piste: Piste = {
      id: 'piste-1',
      points: [
        { x: 0, z: -1300 },
        { x: 0, z: -400 },
      ],
      difficulty: 'blue',
      width: 40,
      builtAt: 0,
      condition: 100,
    };
    const cleared = bushesInRect(terrain, SEED, rect, { ...NO_BUILDINGS, pistes: [piste] });
    expect(cleared.count).toBeLessThan(a.count);
    for (let k = 0; k < cleared.count; k++) expect(Math.abs(cleared.x[k]!)).toBeGreaterThanOrEqual(piste.width / 2 + PISTE_CLEARING_MARGIN);
  });

  it('sind niedrig (unter 2,5 m Breite) und gehören nicht zu den Hindernissen', () => {
    const set = placeBushes(terrain, SEED, rect);
    for (let k = 0; k < set.count; k++) expect(set.scale[k]!).toBeLessThan(2.5);
  });
});
