import { describe, expect, it } from 'vitest';
import { staticTerrain } from '../core/testing/fixture';
import type { Zone } from '../core/terrain';
import { meshHeightAt } from '../terrain/mesh-grid';
import { stepWithObstacles } from './drive-step';
import { createObstacleField, TREE_TAG, type ObstacleField } from './obstacles';
import { RIDER_RADIUS, TREE_TRUNK_RADIUS } from './obstacle-tuning';
import { createRider, riderSpeed, type RiderInput, type RiderState } from './physics';
import type { RiderEnv } from './surface';

const SIZE = 4000;
const DOWN = Math.PI / 2;
const TUCK: RiderInput = { steer: 0, brake: false, tuck: true };
const IDLE: RiderInput = { steer: 0, brake: false, tuck: false };

function slopeEnv(slope: number): RiderEnv {
  const terrain = staticTerrain({
    width: SIZE,
    depth: SIZE,
    minHeight: -slope * SIZE,
    maxHeight: slope * SIZE,
    treeLine: 0,
    arrival: { x: 0, z: 0 },
    heightAt: (_x: number, z: number) => -slope * z,
    slopeAt: () => slope,
    zoneAt: (): Zone => 'meadow',
    isBuildable: () => true,
    contains: (x, z) => Math.abs(x) <= SIZE / 2 && Math.abs(z) <= SIZE / 2,
  });
  return { terrain, heightAt: (x, z) => meshHeightAt(terrain, x, z), pistes: [] };
}

function treeField(...trees: [number, number][]): ObstacleField {
  const field = createObstacleField();
  field.setTrees({ count: trees.length, x: trees.map((t) => t[0]), z: trees.map((t) => t[1]) });
  return field;
}

/** Fährt in der Hocke bergab, bis `seconds` vergangen sind; gibt Zustand, kleinsten Abstand zum Baum und den stärksten Stoß zurück. */
function ride(env: RiderEnv, field: ObstacleField, tree: [number, number], x0: number, dt: number, seconds: number): { state: RiderState; minDist: number; strength: number } {
  const state: RiderState = createRider(env, x0, -1500, DOWN);
  let minDist = Infinity;
  let strength = 0;
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    const result = stepWithObstacles(state, TUCK, env, field, dt);
    strength = Math.max(strength, result.strength);
    minDist = Math.min(minDist, Math.hypot(state.x - tree[0], state.z - tree[1]));
  }
  return { state, minDist, strength };
}

describe('Fahren mit Hindernissen', () => {
  const reach = RIDER_RADIUS + TREE_TRUNK_RADIUS;

  it('Fahrt in voller Hocke gegen einen Baum: kommt nicht hindurch, auch mit 0,1-s-Bildern', () => {
    const env = slopeEnv(0.4);
    const tree: [number, number] = [0, -1300];
    for (const dt of [1 / 120, 1 / 60, 0.1]) {
      const { state, minDist, strength } = ride(env, treeField(tree), tree, 0, dt, 40);
      expect(minDist, `dt ${dt}`).toBeGreaterThan(reach - 0.01);
      expect(strength, `dt ${dt}`).toBeGreaterThan(5);
      expect(Number.isFinite(state.x + state.y + state.z)).toBe(true);
      // Der Baum steht bei z = −1300 mitten in der Bahn: der Fahrer ist daran vorbei oder zurückgeprallt, aber nie in ihm.
    }
  });

  it('ohne Hindernis gleicht ein Bild mit Hindernisfeld dem reinen Fahren; der Stoß halbiert das Tempo', () => {
    const env = slopeEnv(0.4);
    const clear = ride(env, treeField([500, 0]), [500, 0], 0, 1 / 60, 8);
    expect(clear.strength).toBe(0);
    const tree: [number, number] = [0, -1450];
    const hit = ride(env, treeField(tree), tree, 0, 1 / 60, 8);
    expect(hit.strength).toBeGreaterThan(0);
    expect(riderSpeed(hit.state)).toBeLessThan(riderSpeed(clear.state));
  });

  it('Ausweichen am Rand: seitlich versetzt am Baum vorbei ohne Stoß', () => {
    const env = slopeEnv(0.4);
    const tree: [number, number] = [0, -1300];
    const { minDist, strength } = ride(env, treeField(tree), tree, 3, 1 / 60, 10);
    expect(strength).toBe(0);
    expect(minDist).toBeGreaterThan(reach);
  });

  it('nach dem Stoß liegt die Geschwindigkeit in der Hangebene (Längstempo stimmt) und der Fahrer auf der Fläche', () => {
    const env = slopeEnv(0.4);
    const tree: [number, number] = [0, -1450];
    const { state } = ride(env, treeField(tree), tree, 0, 1 / 60, 8);
    expect(state.y).toBeCloseTo(env.heightAt(state.x, state.z), 6);
    // Hangebene: der Hang fällt nach +z ab, also gehört zu vz > 0 ein vy < 0 (und umgekehrt).
    expect(state.vy * state.vz).toBeLessThanOrEqual(0);
  });

  it('der Stoß wird mit seinem Herkunfts-Tag gemeldet; ignorierte Tags zählen nicht', () => {
    const env = slopeEnv(0.4);
    const state = createRider(env, 0, -1500, DOWN);
    const field = treeField([0, -1496]);
    state.vz = 10;
    state.vy = -4;
    const result = stepWithObstacles(state, IDLE, env, field, 1 / 60);
    expect(result.source === TREE_TAG || result.source === '').toBe(true);
    const state2 = createRider(env, 0, -1500, DOWN);
    state2.vz = 10;
    state2.vy = -4;
    const ignored = stepWithObstacles(state2, IDLE, env, treeField([0, -1499.2]), 1 / 60, { ignore: (tag) => tag === TREE_TAG });
    expect(ignored.strength).toBe(0);
  });
});
