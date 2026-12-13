// Offene Prüfung aus W2/W5a: Die Kollision war nur bis 25 m/s getestet. Hier bei 41,7 m/s (Höchsttempo in der Hocke, MAX_SPEED) gegen die
// kleinsten Hindernisse: Fundament einer Schleppliftstütze (`core/pylon-dims.ts`), den Mast allein als Kreis und einen Baumstamm
// (Radius 0,65 m); frontal und streifend, mit 60- und 10-Bilder/s-Schritten. Kein Durchtunneln.
import { describe, expect, it } from 'vitest';
import { staticTerrain } from '../core/testing/fixture';
import { pylonFoundationWidth, pylonMastRadius } from '../core/pylon-dims';
import type { Zone } from '../core/terrain';
import { meshHeightAt } from '../terrain/mesh-grid';
import { stepWithObstacles } from './drive-step';
import { createObstacleField, type Obstacle, type ObstacleField } from './obstacles';
import { MAX_COLLIDE_STEP, RIDER_RADIUS, TREE_TRUNK_RADIUS } from './obstacle-tuning';
import { createRider, type RiderInput } from './physics';
import type { RiderEnv } from './surface';
import { MAX_FRAME_DT, MAX_SPEED } from './tuning';

const SIZE = 4000;
const DOWN = Math.PI / 2;
const TUCK: RiderInput = { steer: 0, brake: false, tuck: true };
const SPEED = 41.7;

function flatEnv(): RiderEnv {
  const terrain = staticTerrain({
    width: SIZE,
    depth: SIZE,
    minHeight: 0,
    maxHeight: 1,
    treeLine: 0,
    arrival: { x: 0, z: 0 },
    heightAt: () => 0,
    slopeAt: () => 0,
    zoneAt: (): Zone => 'meadow',
    isBuildable: () => true,
    contains: (x, z) => Math.abs(x) <= SIZE / 2 && Math.abs(z) <= SIZE / 2,
  });
  return { terrain, heightAt: (x, z) => meshHeightAt(terrain, x, z), pistes: [] };
}

/** Abstand eines Punkts zur Fläche des Hindernisses (0 innen). */
function distanceTo(obstacle: Obstacle, x: number, z: number): number {
  if (obstacle.kind === 'circle') return Math.max(0, Math.hypot(x - obstacle.x, z - obstacle.z) - obstacle.r);
  const dx = x - obstacle.x;
  const dz = z - obstacle.z;
  const lu = dx * obstacle.ux + dz * obstacle.uz;
  const lv = -dx * obstacle.uz + dz * obstacle.ux;
  return Math.hypot(Math.max(0, Math.abs(lu) - obstacle.hu), Math.max(0, Math.abs(lv) - obstacle.hv));
}

/** Fährt mit 41,7 m/s auf +z gegen das Hindernis bei z = 0 (Start 6 m davor, Querversatz `offset`). */
function charge(field: ObstacleField, obstacle: Obstacle, offset: number, dt: number): { minDist: number; strength: number; passedThrough: boolean } {
  const env = flatEnv();
  const state = createRider(env, obstacle.x + offset, obstacle.z - 6, DOWN);
  state.vz = SPEED;
  let minDist = Infinity;
  let strength = 0;
  let passedThrough = false;
  for (let t = 0; t < 0.6 - 1e-9; t += dt) {
    const result = stepWithObstacles(state, TUCK, env, field, dt);
    strength = Math.max(strength, result.strength);
    minDist = Math.min(minDist, distanceTo(obstacle, state.x, state.z));
    // Durchgetunnelt: hinter dem Hindernis, obwohl der Querversatz einen Treffer verlangt.
    if (state.z > obstacle.z && Math.abs(state.x - obstacle.x) < 0.05 + Math.abs(offset) && Math.abs(offset) < 0.3) passedThrough = true;
  }
  return { minDist, strength, passedThrough };
}

describe('Kollision bei 41,7 m/s (Höchsttempo in der Hocke)', () => {
  it('Voraussetzung: ein Teilschritt bei 41,7 m/s ist kürzer als der kleinste Kollisionsradius', () => {
    expect(MAX_SPEED).toBeLessThanOrEqual(SPEED);
    expect(SPEED * MAX_COLLIDE_STEP).toBeLessThan(RIDER_RADIUS + pylonMastRadius('drag'));
  });

  const half = pylonFoundationWidth('drag') / 2;
  const cases: { name: string; obstacle: Obstacle; reach: number }[] = [
    {
      name: 'Fundament einer Schleppliftstütze',
      obstacle: { kind: 'rect', x: 0, z: 0, ux: 1, uz: 0, hu: half, hv: half, tag: 'lift:l:pylon' },
      reach: half + RIDER_RADIUS,
    },
    {
      name: 'Mast einer Schleppliftstütze (Kreis, kleinster Radius)',
      obstacle: { kind: 'circle', x: 0, z: 0, r: pylonMastRadius('drag'), tag: 'lift:l:mast' },
      reach: pylonMastRadius('drag') + RIDER_RADIUS,
    },
  ];

  for (const { name, obstacle, reach } of cases) {
    it(`${name}: frontal und streifend, kein Durchtunneln`, () => {
      const field = createObstacleField();
      field.setStructures([obstacle]);
      for (const dt of [1 / 60, 1 / 30, MAX_FRAME_DT]) {
        for (const offset of [0, 0.2, -0.2, reach * 0.9, -(reach - 0.02)]) {
          const run = charge(field, obstacle, offset, dt);
          const label = `${name}, dt ${dt}, Versatz ${offset}`;
          expect(run.minDist, label).toBeGreaterThan(RIDER_RADIUS - 0.01);
          // Streifend an der Seite des Fundaments (parallel zur Fahrt) gibt es keinen Stoß, nur Herausschieben.
          if (obstacle.kind === 'circle' || Math.abs(offset) <= half) expect(run.strength, label).toBeGreaterThan(0);
          expect(run.passedThrough, label).toBe(false);
        }
      }
    });
  }

  it('Baumstamm (Radius 0,65 m): frontal und streifend, kein Durchtunneln', () => {
    const field = createObstacleField();
    field.setTrees({ count: 1, x: [0], z: [0] });
    const tree: Obstacle = { kind: 'circle', x: 0, z: 0, r: TREE_TRUNK_RADIUS, tag: 'tree' };
    const reach = TREE_TRUNK_RADIUS + RIDER_RADIUS;
    for (const dt of [1 / 60, 1 / 30, MAX_FRAME_DT]) {
      for (const offset of [0, 0.2, -0.2, reach * 0.9, -(reach - 0.02)]) {
        const run = charge(field, tree, offset, dt);
        const label = `dt ${dt}, Versatz ${offset}`;
        expect(run.minDist, label).toBeGreaterThan(RIDER_RADIUS - 0.01);
        expect(run.strength, label).toBeGreaterThan(0);
        expect(run.passedThrough, label).toBe(false);
      }
    }
  });
});
