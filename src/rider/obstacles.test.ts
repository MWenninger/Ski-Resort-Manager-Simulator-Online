import { describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { HOTEL_DEPTH } from '../core/hotel';
import type { Garage, Hotel, Hut } from '../core/state';
import { stationFrame, toWorld } from '../core/station-frame';
import { STATION_SPECS, type StationRect } from '../core/station-specs';
import {
  BOUNCE_RESTITUTION,
  IMPACT_SPEED_FACTOR,
  MAX_COLLIDE_STEP,
  RIDER_RADIUS,
  TREE_TRUNK_RADIUS,
} from './obstacle-tuning';
import {
  collide,
  createObstacleField,
  hallWalls,
  moveAndCollide,
  structureObstacles,
  sweep,
  TREE_TAG,
  type ObstacleField,
  type RectObstacle,
} from './obstacles';

function fieldWithTrees(...trees: [number, number][]): ObstacleField {
  const field = createObstacleField();
  field.setTrees({ count: trees.length, x: trees.map((t) => t[0]), z: trees.map((t) => t[1]) });
  return field;
}

/** Fährt mit konstanter Wunschgeschwindigkeit in Schritten `dt` und gibt die letzte Position, den kleinsten Abstand und die Zahl der Treffer zurück. */
function drive(
  field: ObstacleField,
  start: { x: number; z: number },
  v: { x: number; z: number },
  dt: number,
  seconds: number,
  stepper: 'move' | 'collide',
): { x: number; z: number; hits: number } {
  let x = start.x;
  let z = start.z;
  let vx = v.x;
  let vz = v.z;
  let hits = 0;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    if (stepper === 'move') {
      const r = moveAndCollide(field, { x, z }, { x: vx, z: vz }, dt);
      ({ x, z, vx, vz } = r);
      if (r.hit) hits++;
    } else {
      const r = collide(field, { x: x + vx * dt, z: z + vz * dt }, { x: vx, z: vz });
      ({ x, z, vx, vz } = r);
      if (r.hit) hits++;
    }
  }
  return { x, z, hits };
}

describe('Bäume: Hash und Kollision', () => {
  it('Fahrt gegen einen Baum kommt bei 25 m/s auch mit 0,1-s-Bild nicht hindurch (moveAndCollide)', () => {
    const field = fieldWithTrees([0, 0]);
    // Direkt auf den Stamm zu, 25 m/s geradeaus in +z; Start 50 m vor dem Baum.
    for (const dt of [0.1, 0.5, 1, 1 / 120]) {
      let x = 0;
      let z = -50;
      let vx = 0;
      let vz = 25;
      let hit = false;
      for (let i = 0; i < Math.round(8 / dt); i++) {
        const r = moveAndCollide(field, { x, z }, { x: vx, z: vz }, dt);
        ({ x, z, vx, vz } = r);
        hit ||= r.hit;
        expect(z, `dt ${dt}`).toBeLessThanOrEqual(-(RIDER_RADIUS + TREE_TRUNK_RADIUS) + 0.01);
      }
      expect(hit).toBe(true);
    }
  });

  it('Fahrt gegen einen Baum kommt in 1/120-s-Schritten mit dem reinen Kreistest nicht hindurch', () => {
    expect(MAX_COLLIDE_STEP).toBeCloseTo(1 / 120, 10);
    const field = fieldWithTrees([0, 0]);
    // Gerade und knapp daneben, jeweils 25 m/s: der Fahrer-Mittelpunkt kommt dem Stamm nie näher als die Summe der Radien.
    const reach = RIDER_RADIUS + TREE_TRUNK_RADIUS;
    for (const offset of [0, 0.3, -0.6]) {
      let x = offset;
      let z = -40;
      let vx = 0;
      let vz = 25;
      let hits = 0;
      for (let i = 0; i < 720; i++) {
        const r = collide(field, { x: x + vx * MAX_COLLIDE_STEP, z: z + vz * MAX_COLLIDE_STEP }, { x: vx, z: vz });
        ({ x, z, vx, vz } = r);
        if (r.hit) hits++;
        expect(Math.hypot(x, z)).toBeGreaterThanOrEqual(reach - 0.01);
      }
      expect(hits).toBeGreaterThan(0);
      if (offset === 0) expect(z).toBeLessThan(0);
    }
  });

  it('grobe Schritte tunneln im reinen Kreistest, aber nicht in moveAndCollide', () => {
    const field = fieldWithTrees([0, 0]);
    // Ein Schritt springt über den Baum (25 m/s · 0,1 s = 2,5 m, Radius 0,9 m: aus 1,3 m davor landet man 1,2 m dahinter).
    const r = collide(field, { x: 0, z: 1.2 }, { x: 0, z: 25 });
    expect(r.hit).toBe(false);
    const s = moveAndCollide(field, { x: 0, z: -1.3 }, { x: 0, z: 25 }, 0.1);
    expect(s.hit).toBe(true);
    expect(s.z).toBeLessThan(0);
  });

  it('Stoß: Normalanteil wird mit 0,3 zurückgeworfen, Tempo insgesamt halbiert', () => {
    const field = fieldWithTrees([0, 0]);
    const r = collide(field, { x: 0, z: -0.8 }, { x: 0, z: 20 });
    expect(r.hit).toBe(true);
    expect(r.source).toBe(TREE_TAG);
    expect(r.strength).toBeCloseTo(20, 6);
    // Frontaler Stoß: Geschwindigkeit nur normal: −0,3 · 20 · 0,5 = −3 m/s.
    expect(r.vz).toBeCloseTo(-20 * BOUNCE_RESTITUTION * IMPACT_SPEED_FACTOR, 6);
    expect(r.vx).toBeCloseTo(0, 6);
    // Position liegt außerhalb des Stamms.
    expect(Math.hypot(r.x, r.z)).toBeGreaterThanOrEqual(TREE_TRUNK_RADIUS + RIDER_RADIUS);
  });

  it('Streifstoß: Tangentialanteil bleibt (halbiert), nur der Normalanteil wird zurückgeworfen', () => {
    const field = fieldWithTrees([0, 0]);
    // Fahrer rechts neben dem Baum (x = 0,8), Geschwindigkeit nach +z und zum Baum (−x).
    const r = collide(field, { x: 0.8, z: 0 }, { x: -10, z: 10 });
    expect(r.hit).toBe(true);
    expect(r.vz).toBeCloseTo(10 * IMPACT_SPEED_FACTOR, 6);
    expect(r.vx).toBeCloseTo(10 * BOUNCE_RESTITUTION * IMPACT_SPEED_FACTOR, 6);
  });

  it('Ausweichen am Rand ohne Treffer, knapp daneben mit Treffer', () => {
    const field = fieldWithTrees([0, 0]);
    const reach = RIDER_RADIUS + TREE_TRUNK_RADIUS;
    const free = drive(field, { x: reach + 0.05, z: -40 }, { x: 0, z: 25 }, 0.1, 4, 'move');
    expect(free.hits).toBe(0);
    expect(free.z).toBeGreaterThan(40);
    const graze = drive(field, { x: reach - 0.1, z: -40 }, { x: 0, z: 25 }, 0.1, 4, 'move');
    expect(graze.hits).toBeGreaterThan(0);
  });

  it('Bäume in der Nachbarzelle werden gefunden (Zellgrenze)', () => {
    // Baum bei x = 19,95, Fahrer bei x = 20,3 (andere 20-m-Zelle, aber 0,35 m Abstand).
    const field = fieldWithTrees([19.95, 5], [100, 100]);
    const r = collide(field, { x: 20.3, z: 5 }, { x: -5, z: 0 });
    expect(r.hit).toBe(true);
  });

  it('Hash nach Neuaufbau: alter Baum frei, neuer blockiert', () => {
    const field = fieldWithTrees([0, 0]);
    expect(moveAndCollide(field, { x: 0, z: -3 }, { x: 0, z: 10 }, 0.5).hit).toBe(true);
    field.setTrees({ count: 1, x: [30], z: [0] });
    expect(field.treeCount).toBe(1);
    expect(moveAndCollide(field, { x: 0, z: -3 }, { x: 0, z: 10 }, 0.5).hit).toBe(false);
    expect(moveAndCollide(field, { x: 30, z: -3 }, { x: 0, z: 10 }, 0.5).hit).toBe(true);
    field.setTrees({ count: 0, x: [], z: [] });
    expect(moveAndCollide(field, { x: 30, z: -3 }, { x: 0, z: 10 }, 0.5).hit).toBe(false);
  });

  it('mehrere Bäume dicht nebeneinander: Strecke trifft den ersten', () => {
    const field = fieldWithTrees([0, 10], [0, 3], [0.2, 20]);
    const hit = sweep(field, 0, -5, 0, 40);
    expect(hit?.source).toBe(TREE_TAG);
    expect(hit!.t).toBeCloseTo((3 - (RIDER_RADIUS + TREE_TRUNK_RADIUS) + 5) / 40, 6);
    expect(hit!.nz).toBeCloseTo(-1, 6);
  });
});

describe('Gebäude und Anlagen', () => {
  const hut: Hut = { id: 'hut-1', type: 'lodge', level: 1, position: { x: 100, z: 0 }, builtAt: 0 };
  const hotel: Hotel = { id: 'hotel-1', name: 'Hotel 1', position: { x: 0, z: 100 }, beds: 150, builtAt: 0, rotation: Math.PI / 2 };
  const garage: Garage = { id: 'garage-1', name: 'Garage 1', position: { x: -100, z: 0 }, cats: 0, builtAt: 0 };

  it('Hütte blockiert: Fahrt in das Haus endet davor', () => {
    const field = createObstacleField();
    field.setStructures(structureObstacles({ lifts: [], huts: [hut], garages: [], hotels: [] }, createFixtureTerrain()));
    // Hütte Stufe 1: 10 m breit, Vorderkante bei +z; von links (−x) auf die Hausmitte zu.
    const r = drive(field, { x: 60, z: 0 }, { x: 20, z: 0 }, 0.1, 5, 'move');
    expect(r.hits).toBeGreaterThan(0);
    expect(r.x).toBeLessThan(100 - 5 + 0.01);
  });

  it('Hotel (gedreht) und Garage blockieren als Rechtecke, Abstand knapp daneben bleibt frei', () => {
    const field = createObstacleField();
    field.setStructures(structureObstacles({ lifts: [], huts: [], garages: [garage], hotels: [hotel] }, createFixtureTerrain()));
    const obstacles = field.structureList;
    expect(obstacles.map((o) => o.tag).sort()).toEqual(['garage:garage-1', 'hotel:hotel-1']);
    // Hotel (HOTEL_WIDTH × HOTEL_DEPTH), um 90° gedreht: lange Seite liegt in z. Von +x her auf die Mitte: halbe Tiefe quer.
    const hit = moveAndCollide(field, { x: 20, z: 100 }, { x: -20, z: 0 }, 1);
    expect(hit.hit).toBe(true);
    expect(hit.x).toBeGreaterThanOrEqual(HOTEL_DEPTH / 2 + RIDER_RADIUS - 0.01);
    // In z-Richtung ist es HOTEL_WIDTH / 2 lang je Seite; weiter daneben (x = 25, z = 100 + 40) bleibt der Weg frei.
    const free = moveAndCollide(field, { x: 25, z: 140 }, { x: -50, z: 0 }, 1);
    expect(free.hit).toBe(false);
    // Garage: 22 × 9 m, ungedreht: lange Seite in x.
    const g = moveAndCollide(field, { x: -100, z: -20 }, { x: 0, z: 20 }, 1);
    expect(g.hit).toBe(true);
    expect(g.z).toBeLessThanOrEqual(-4.5 - RIDER_RADIUS + 0.01);
  });

  it('Rechteck: Start in der Mitte wird durch die nächste Seite hinausgeschoben', () => {
    const field = createObstacleField();
    const rect: RectObstacle = { kind: 'rect', x: 0, z: 0, ux: 1, uz: 0, hu: 10, hv: 5, tag: 'test' };
    field.setStructures([rect]);
    const r = collide(field, { x: 1, z: 2 }, { x: 0, z: 0 });
    expect(r.z).toBeGreaterThan(5 + RIDER_RADIUS - 0.01);
    expect(r.x).toBeCloseTo(1, 6);
  });

  it('gedrehtes Rechteck: Strecke über die Ecke wird vom gerundeten Rand gestoppt (kein Tunneln an Ecken)', () => {
    const field = createObstacleField();
    const a = Math.PI / 4;
    const rect: RectObstacle = { kind: 'rect', x: 0, z: 0, ux: Math.cos(a), uz: -Math.sin(a), hu: 10, hv: 4, tag: 'test' };
    field.setStructures([rect]);
    for (let dx = -3; dx <= 3; dx += 0.5) {
      const r = moveAndCollide(field, { x: dx - 30, z: -30 }, { x: 25, z: 25 }, 2);
      // Danach liegt der Fahrer nie im Rechteck: Abstand zur Fläche ≥ Radius.
      const lu = (r.x - rect.x) * rect.ux + (r.z - rect.z) * rect.uz;
      const lv = (r.x - rect.x) * -rect.uz + (r.z - rect.z) * rect.ux;
      const eu = Math.abs(lu) - rect.hu;
      const ev = Math.abs(lv) - rect.hv;
      const outside = Math.hypot(Math.max(eu, 0), Math.max(ev, 0));
      expect(eu > 0 || ev > 0).toBe(true);
      expect(outside).toBeGreaterThanOrEqual(RIDER_RADIUS - 0.01);
    }
  });

  it('Lift: Stationshallen und Zwischenstützen; ignore lässt die Halle durch', () => {
    const state = createFixtureState();
    const terrain = createFixtureTerrain();
    const obstacles = structureObstacles(state, terrain);
    const tags = obstacles.map((o) => o.tag);
    expect(tags).toContain('lift:lift-1:station:bottom');
    expect(tags).toContain('lift:lift-1:station:top');
    // Stützen sind quadratische Fundament-Rechtecke (Kante 1,4 bis 2,3 m), Treppe, Podeste und Technikraum gehören zur Station.
    for (const o of obstacles.filter((p) => p.tag.endsWith(':pylon'))) expect(o.kind).toBe('rect');
    expect(tags).toContain('lift:lift-1:station:bottom:room');
    expect(tags.some((t) => /:(stair|ramp)$/.test(t))).toBe(false);
    const field = createObstacleField();
    field.setStructures(obstacles);
    const bottom = state.lifts[0]!.bottom;
    // Die Halle ist ein Gang: in der Hallenmitte steht man frei, die Wände sind Hindernisse.
    const lift = state.lifts[0]!;
    const free = collide(field, { x: bottom.x, z: bottom.z }, { x: 0, z: -5 });
    expect(free.hit).toBe(false);
    expect(free.x).toBe(bottom.x);
    // Fahrt von außen gegen die Halle stößt.
    const frame = stationFrame(lift, 'bottom');
    const wallStart = toWorld(frame, -STATION_SPECS[lift.type].width / 2 - 8, 0);
    const bump = moveAndCollide(field, wallStart, { x: frame.right.x * 20, z: frame.right.z * 20 }, 3);
    expect(bump.hit).toBe(true);
    expect(bump.source).toContain(':station:');
    const through = collide(field, { x: bottom.x, z: bottom.z }, { x: 0, z: -5 }, RIDER_RADIUS, { ignore: (tag) => tag.includes(':station:') });
    expect(through.hit).toBe(false);
    expect(through.x).toBe(bottom.x);
  });

  it('Hallenwände: Seilbahnen haben links eine ganze und rechts eine Wand mit Öffnung, offene Stirnseiten', () => {
    for (const type of ['chair4', 'chair6', 'chair8', 'gondola'] as const) {
      for (const which of ['bottom', 'top'] as const) {
        const walls = hallWalls(type, which);
        expect(walls.length, `${type}/${which}`).toBe(3);
        const half = STATION_SPECS[type].width / 2;
        const right = walls.filter((w) => w.side1 === half);
        expect(right.length).toBe(2);
        expect(Math.min(...right.map((w) => w.along1 - w.along0))).toBeGreaterThan(0);
        const [a, b] = right.sort((p, q) => p.along0 - q.along0) as [StationRect, StationRect];
        expect(b.along0 - a.along1, `${type}/${which} Öffnung`).toBeGreaterThan(RIDER_RADIUS * 2);
      }
    }
    expect(hallWalls('drag', 'bottom').length).toBeGreaterThan(0);
  });

  it('refreshStructures baut nur bei geänderter Kennung neu', () => {
    const state = createFixtureState();
    const terrain = createFixtureTerrain();
    const field = createObstacleField();
    expect(field.refreshStructures(state, terrain)).toBe(true);
    expect(field.refreshStructures(state, terrain)).toBe(false);
    state.huts.push({ ...hut });
    expect(field.refreshStructures(state, terrain)).toBe(true);
    expect(field.structureList.some((o) => o.tag === 'hut:hut-1')).toBe(true);
  });
});
