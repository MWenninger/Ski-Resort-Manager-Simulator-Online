// Wächter W2b (Mängel B1–B6): Jede neue Hindernisart hält den Fahrer auf, auch tunnelsicher (große Bildschritte bei 25 m/s):
// Stützenfundamente (alle Lifttypen, auch der Schlepplift), Treppe, Podeste, Ausstiegsrampe und Technikraum der Stationen, Veranda
// und Terrasse der Hütten, geparkte Autos. Dazu der Zusammenhang Baumstamm-Radius gegen die Wald-Darstellung.
import { describe, expect, it } from 'vitest';
import { LODGE_PORCH_EXTRA_WIDTH, SUMMIT_TERRACE_BACK, SUMMIT_TERRACE_FRONT } from '../core/building-dims';
import { createInitialState } from '../core/initial-state';
import { createParking } from '../core/parking';
import { createLiftUsage, type Hut, type Lift, type LiftType } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { CAR_LENGTH, CAR_WIDTH, parkingSlots } from '../resort/parking-cars';
import { readText } from '../testing/node';
import { testMountain } from '../testing/mountain';
import { createObstacleSource } from './obstacle-source-render';
import { BUILDING_DISPLAY_SCALE, LODGE_DEPTH, LODGE_PORCH_DEPTH, LODGE_WIDTHS, RIDER_RADIUS, SUMMIT_DEPTH, TREE_TRUNK_RADIUS } from './obstacle-tuning';
import { createObstacleField, moveAndCollide, structureObstacles, TREE_TAG, type Obstacle, type RectObstacle } from './obstacles';

const terrain = createFixtureTerrain();
const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];
const STEPS = [0.1, 0.5, 1, 1 / 120];

function lift(type: LiftType, withMiddle: boolean): Lift {
  const bottom = { x: -150, z: 260 };
  const top = { x: 200, z: -120 };
  return {
    id: `lift-${type}`,
    type,
    bottom,
    top,
    middle: withMiddle ? { x: (bottom.x + top.x) / 2, z: (bottom.z + top.z) / 2 } : undefined,
    capacityPerMinute: 60,
    speed: 5,
    builtAt: 0,
    feeder: false,
    usage: createLiftUsage(0),
  };
}

/** Abstand eines Punkts zur Fläche des Rechtecks (negativ innen: größter Rand-Abstand). */
function distanceTo(rect: RectObstacle, x: number, z: number): number {
  const lu = (x - rect.x) * rect.ux + (z - rect.z) * rect.uz;
  const lv = (x - rect.x) * -rect.uz + (z - rect.z) * rect.ux;
  const eu = Math.abs(lu) - rect.hu;
  const ev = Math.abs(lv) - rect.hv;
  if (eu > 0 || ev > 0) return Math.hypot(Math.max(eu, 0), Math.max(ev, 0));
  return Math.max(eu, ev);
}

/**
 * Fährt mit 25 m/s auf die Mitte des Rechtecks zu (aus `from` Metern Entfernung entlang `dir`, +1 = Achse u, −1 = Gegenrichtung u,
 * ±2 = Achse v) und prüft in jedem Schritt: nie näher als der Fahrerradius an der Fläche; am Ende mindestens ein Stoß mit dem Tag.
 */
function expectBlocked(rect: RectObstacle, dir: 1 | -1 | 2 | -2, step: number, label: string): void {
  const field = createObstacleField();
  field.setStructures([rect]);
  const sign = Math.sign(dir);
  const ax = dir === 1 || dir === -1 ? rect.ux : -rect.uz;
  const az = dir === 1 || dir === -1 ? rect.uz : rect.ux;
  let x = rect.x - ax * sign * 40;
  let z = rect.z - az * sign * 40;
  let vx = ax * sign * 25;
  let vz = az * sign * 25;
  let hit = false;
  let source = '';
  for (let i = 0; i < Math.round(6 / step); i++) {
    const r = moveAndCollide(field, { x, z }, { x: vx, z: vz }, step);
    ({ x, z, vx, vz } = r);
    if (r.hit) {
      hit = true;
      source = r.source;
    }
    expect(distanceTo(rect, x, z), `${label} dt ${step}`).toBeGreaterThanOrEqual(RIDER_RADIUS - 0.01);
  }
  expect(hit, `${label} dt ${step}: Stoß`).toBe(true);
  expect(source).toBe(rect.tag);
}

function rectsWith(obstacles: readonly Obstacle[], ...suffixes: string[]): RectObstacle[] {
  return obstacles.filter((o): o is RectObstacle => o.kind === 'rect' && suffixes.some((s) => o.tag.endsWith(s)));
}

describe('Lifte: Stützen, Treppe, Podeste, Rampe, Technikraum halten den Fahrer auf', () => {
  for (const type of TYPES) {
    it(`${type}: jedes Teil blockiert bei 25 m/s in allen Schrittweiten, von vorn und von der Seite`, () => {
      const obstacles = structureObstacles({ lifts: [lift(type, type === 'gondola')], huts: [], garages: [], hotels: [] }, terrain);
      const pylons = rectsWith(obstacles, ':pylon');
      expect(pylons.length, 'Stützen').toBeGreaterThanOrEqual(2);
      const parts = type === 'drag' ? [...pylons.slice(0, 3)] : [...pylons.slice(0, 3), ...rectsWith(obstacles, ':room')];
      for (const rect of parts) for (const step of STEPS) for (const dir of [1, -1, 2, -2] as const) expectBlocked(rect, dir, step, rect.tag);
    });
  }

  it('Schlepplift: Stützen im Abstand von rund 60 m gehören zu den Hindernissen', () => {
    const obstacles = structureObstacles({ lifts: [lift('drag', false)], huts: [], garages: [], hotels: [] }, terrain);
    const pylons = rectsWith(obstacles, ':pylon');
    const length = Math.hypot(350, 380);
    expect(pylons.length).toBeGreaterThanOrEqual(Math.floor(length / 60) - 1);
  });

  it('Technikraum gibt es bei Seilbahnen, nicht beim Schlepplift; Rampen sind inzwischen befahrbar, keine Hindernisse', () => {
    const drag = structureObstacles({ lifts: [lift('drag', false)], huts: [], garages: [], hotels: [] }, terrain).map((o) => o.tag);
    expect(drag.some((t) => /:(stair|ramp|room)$/.test(t))).toBe(false);
    const gondola = structureObstacles({ lifts: [lift('gondola', false)], huts: [], garages: [], hotels: [] }, terrain).map((o) => o.tag);
    expect(gondola.some((t) => /:(stair|ramp)$/.test(t))).toBe(false);
    expect(gondola.some((t) => t.endsWith(':room'))).toBe(true);
  });
});

describe('Hütten: Veranda und Terrasse', () => {
  const lodge: Hut = { id: 'hut-1', type: 'lodge', level: 2, position: { x: 100, z: 0 }, builtAt: 0 };
  const summit: Hut = { id: 'hut-2', type: 'summit', level: 1, position: { x: -100, z: 0 }, builtAt: 0 };

  it('Berghütte: Veranda ist um LODGE_PORCH_EXTRA_WIDTH breiter als das Haus und blockiert vorn', () => {
    const obstacles = structureObstacles({ lifts: [], huts: [lodge], garages: [], hotels: [] }, terrain);
    const porch = rectsWith(obstacles, ':porch');
    expect(porch).toHaveLength(1);
    const width = LODGE_WIDTHS[lodge.level - 1]!;
    expect(porch[0]!.hu * 2).toBeCloseTo((width + LODGE_PORCH_EXTRA_WIDTH) * BUILDING_DISPLAY_SCALE, 6);
    for (const step of STEPS) expectBlocked(porch[0]!, -2, step, 'Veranda');
    // Von vorn (+z) auf die Hausmitte: Halt an der Außenkante der Veranda.
    const field = createObstacleField();
    field.setStructures(obstacles);
    let z = 60;
    let vz = -25;
    let x = lodge.position.x;
    let vx = 0;
    for (let i = 0; i < 80; i++) ({ x, z, vx, vz } = moveAndCollide(field, { x, z }, { x: vx, z: vz }, 0.1));
    expect(z).toBeGreaterThanOrEqual(((LODGE_DEPTH + 2 * LODGE_PORCH_DEPTH) * BUILDING_DISPLAY_SCALE) / 2 + RIDER_RADIUS - 0.01);
  });

  it('Gipfelrestaurant: Terrasse vor dem Bau blockiert', () => {
    const obstacles = structureObstacles({ lifts: [], huts: [summit], garages: [], hotels: [] }, terrain);
    const terrace = rectsWith(obstacles, ':terrace');
    expect(terrace).toHaveLength(1);
    for (const step of STEPS) expectBlocked(terrace[0]!, 1, step, 'Terrasse');
    // Von vorn (+z) auf die Mitte: Halt an der Vorderkante der Terrasse.
    const field = createObstacleField();
    field.setStructures(obstacles);
    let x = summit.position.x;
    let z = 80;
    let vx = 0;
    let vz = -25;
    for (let i = 0; i < 80; i++) ({ x, z, vx, vz } = moveAndCollide(field, { x, z }, { x: vx, z: vz }, 0.1));
    expect(z).toBeGreaterThanOrEqual((SUMMIT_DEPTH / 2 + SUMMIT_TERRACE_FRONT) * BUILDING_DISPLAY_SCALE + RIDER_RADIUS - 0.01);
    expect(SUMMIT_TERRACE_BACK).toBeGreaterThan(0);
  });
});

describe('Geparkte Autos', () => {
  const SEED = 4242;
  // Der Berg-Wald steht dem Test im Weg; hier zählen nur die Autos.
  const NO_TREES = { ignore: (tag: string) => tag === TREE_TAG };

  function setup(): { state: ReturnType<typeof createInitialState>; field: ReturnType<typeof createObstacleField>; source: ReturnType<typeof createObstacleSource> } {
    const state = createInitialState(SEED, { balance: 1_000_000, ticketPrice: 40 });
    state.parking = createParking({ x: 0, z: 300 });
    const field = createObstacleField();
    const source = createObstacleSource(testMountain(SEED), SEED, field);
    return { state, field, source };
  }

  it('ohne Gäste stehen keine Autos im Weg; mit Gästen blockieren die ersten Plätze, alle Plätze liegen im Raster', () => {
    const { state, field, source } = setup();
    source.refresh(state);
    expect(field.carCount).toBe(state.parking!.capacity);
    const slots = parkingSlots(state.parking!);
    const slot = slots[0]!;
    const run = (): { hit: boolean; source: string } => {
      let x = slot.x - 30;
      let z = slot.z;
      let vx = 25;
      let vz = 0;
      let hit = false;
      let src = '';
      for (let i = 0; i < 40; i++) {
        const r = moveAndCollide(field, { x, z }, { x: vx, z: vz }, 0.1, RIDER_RADIUS, NO_TREES);
        ({ x, z, vx, vz } = r);
        if (r.hit) {
          hit = true;
          src = r.source;
        }
      }
      return { hit, source: src };
    };
    source.syncParked(state);
    const none = run();
    expect(none.source).toBe('');
    expect(none.hit).toBe(false);
    // Drei Gäste je Auto: 9 Gäste = 3 Autos stehen.
    state.guests.push(...Array.from({ length: 9 }, (_, i) => ({ id: `g${i}` }) as unknown as (typeof state.guests)[number]));
    source.syncParked(state);
    const result = run();
    expect(result.hit).toBe(true);
    expect(result.source).toBe('parking:car');
    // Ein hinterer, noch leerer Stellplatz bleibt frei, obwohl sein Quader im Raster steht.
    const far = slots[slots.length - 1]!;
    let x = far.x - 30;
    let z = far.z;
    let vx = 25;
    let vz = 0;
    let hits = 0;
    for (let i = 0; i < 40; i++) {
      const r = moveAndCollide(field, { x, z }, { x: vx, z: vz }, 0.1, RIDER_RADIUS, NO_TREES);
      ({ x, z, vx, vz } = r);
      if (r.hit) hits++;
    }
    expect(hits).toBe(0);
  });

  it('ein stehendes Auto hält tunnelsicher auf (alle Schrittweiten), Maße wie die Zeichnung', () => {
    const { state, field, source } = setup();
    source.refresh(state);
    state.guests.push(...Array.from({ length: 3 }, (_, i) => ({ id: `g${i}` }) as unknown as (typeof state.guests)[number]));
    source.syncParked(state);
    const slot = parkingSlots(state.parking!)[0]!;
    const car: RectObstacle = { kind: 'rect', x: slot.x, z: slot.z, ux: 1, uz: 0, hu: CAR_WIDTH / 2, hv: CAR_LENGTH / 2, tag: 'parking:car' };
    for (const step of STEPS) {
      let x = slot.x;
      let z = slot.z + 40;
      let vx = 0;
      let vz = -25;
      for (let i = 0; i < Math.round(5 / step); i++) {
        const r = moveAndCollide(field, { x, z }, { x: vx, z: vz }, step, RIDER_RADIUS, NO_TREES);
        ({ x, z, vx, vz } = r);
        expect(distanceTo(car, x, z), `dt ${step}`).toBeGreaterThanOrEqual(RIDER_RADIUS - 0.01);
      }
    }
  });

  it('die Abfrage besucht nur wenige Hindernisse, nicht alle Stellplätze', () => {
    const { state, field, source } = setup();
    source.refresh(state);
    source.syncParked(state);
    state.guests.push(...Array.from({ length: 600 }, (_, i) => ({ id: `g${i}` }) as unknown as (typeof state.guests)[number]));
    source.syncParked(state);
    const slot = parkingSlots(state.parking!)[0]!;
    let visited = 0;
    field.forEachStructureNear(slot.x - 5, slot.z - 5, slot.x + 5, slot.z + 5, () => visited++);
    expect(visited).toBeGreaterThan(0);
    expect(visited).toBeLessThan(40);
  });
});

describe('Baumstamm-Radius gegen die Wald-Darstellung', () => {
  it('TREE_TRUNK_RADIUS liegt zwischen dem Fuß-Radius von Fichte und Tanne (Quelltext von forest-render.ts)', () => {
    const source = readText('src/terrain/forest-render.ts');
    const radii = [...source.matchAll(/CylinderGeometry\(([\d.]+), ([\d.]+), [\d.]+, 5, 1, true\)/g)].map((m) => Number(m[2]));
    expect(radii.length).toBeGreaterThanOrEqual(2);
    expect(TREE_TRUNK_RADIUS).toBeGreaterThanOrEqual(Math.min(...radii) - 0.1);
    expect(TREE_TRUNK_RADIUS).toBeLessThanOrEqual(Math.max(...radii) + 0.1);
  });
});
