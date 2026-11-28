// Änderungsschicht über dem Seed-Gelände (Terraforming).
import { describe, expect, it } from 'vitest';
import type { EventOf } from '../core/events';
import { Game } from '../core/game';
import { createRng } from '../core/rng';
import { loadGame, saveGame } from '../core/save';
import { createInitialState } from '../core/initial-state';
import { applyDeltas, cellKey, commitTerrainDeltas, syncTerrain, withDeltas } from '../core/terrain-edits';
import { networkFor } from '../skiers/connections';
import { buildNetwork, networkSignature } from '../skiers/network';
import { CLIFF_SLOPE, generateMountain, GRID_NX, GRID_NZ, GRID_STEP, MAP_DEPTH, MAP_WIDTH, MAX_BUILD_SLOPE, type MountainTerrain } from './generate';
import { MESH_STEP, meshHeightAt } from './mesh-grid';
import { createMemoryStore } from '../testing/helpers';
import { testMountain } from '../testing/mountain';

const HALF_X = MAP_WIDTH / 2;
const HALF_Z = MAP_DEPTH / 2;

/** Bilineare Referenz (gleiche Formel wie zuvor), unabhängig von der Implementierung. */
function referenceSample(grid: Float32Array, x: number, z: number): number {
  const maxI = GRID_NX - 1;
  const maxJ = GRID_NZ - 1;
  const fx = Math.min(Math.max((x + HALF_X) / GRID_STEP, 0), maxI);
  const fz = Math.min(Math.max((z + HALF_Z) / GRID_STEP, 0), maxJ);
  let i = Math.floor(fx);
  let j = Math.floor(fz);
  if (i >= maxI) i = maxI - 1;
  if (j >= maxJ) j = maxJ - 1;
  const tx = fx - i;
  const tz = fz - j;
  const k = j * GRID_NX + i;
  const h00 = grid[k]!;
  const h10 = grid[k + 1]!;
  const h01 = grid[k + GRID_NX]!;
  const h11 = grid[k + GRID_NX + 1]!;
  return h00 + (h10 - h00) * tx + (h01 - h00) * tz + (h00 - h10 - h01 + h11) * tx * tz;
}

/** Stichproben über die ganze Karte, auch knapp außerhalb. */
function samples(seed: number, count: number): [number, number][] {
  const rng = createRng(seed);
  const out: [number, number][] = [];
  for (let k = 0; k < count; k++) out.push([rng.range(-HALF_X - 80, HALF_X + 80), rng.range(-HALF_Z - 80, HALF_Z + 80)]);
  // Rasterpunkte und Kartenrand genau treffen
  out.push([0, 0], [10, -20], [-HALF_X, -HALF_Z], [HALF_X, HALF_Z], [HALF_X, -HALF_Z]);
  return out;
}

/** Werte des Geländes an den Stichproben, als Text verglichen (Object.is über JSON wäre ungenau). */
function snapshot(terrain: MountainTerrain, points: readonly [number, number][]): { h: number[]; s: number[]; b: boolean[]; zone: string[] } {
  return {
    h: points.map(([x, z]) => terrain.heightAt(x, z)),
    s: points.map(([x, z]) => terrain.slopeAt(x, z)),
    b: points.map(([x, z]) => terrain.isBuildable(x, z)),
    zone: points.map(([x, z]) => terrain.zoneAt(x, z)),
  };
}

function expectBitEqual(a: readonly number[], b: readonly number[]): void {
  expect(a.length).toBe(b.length);
  for (let k = 0; k < a.length; k++) {
    if (!Object.is(a[k], b[k])) throw new Error(`Wert ${k}: ${a[k]} ≠ ${b[k]}`);
  }
}

/** Ebnet ein (2r+1)²-Feld um den Rasterpunkt (ci, cj) auf dessen Basishöhe ein. */
function flatten(terrain: MountainTerrain, ci: number, cj: number, r: number): Record<string, number> {
  const target = terrain.heights[cj * GRID_NX + ci]!;
  const changes: Record<string, number> = {};
  for (let j = cj - r; j <= cj + r; j++) {
    for (let i = ci - r; i <= ci + r; i++) changes[cellKey(i, j)] = target - terrain.heights[j * GRID_NX + i]!;
  }
  const result = applyDeltas({}, changes);
  if (!result.ok) throw new Error(result.reason);
  return result.deltas;
}

/** Erster Rasterpunkt (mit Abstand zum Rand), dessen Basisgefälle die Bedingung erfüllt und sich einebnen lässt. */
function findCell(terrain: MountainTerrain, accept: (slope: number) => boolean): [number, number] {
  // Steile Stellen gibt es nur im Felsstreifen ganz oben (inzwischen): deshalb nur 5 Zeilen Abstand zum Rand.
  for (let j = 5; j < GRID_NZ - 20; j++) {
    for (let i = 20; i < GRID_NX - 20; i++) {
      if (!accept(terrain.slopes[j * GRID_NX + i]!)) continue;
      try {
        flatten(terrain, i, j, 3);
        return [i, j];
      } catch {
        // zu hoch zum Einebnen: weitersuchen
      }
    }
  }
  throw new Error('Kein passender Rasterpunkt gefunden');
}

const worldX = (i: number): number => -HALF_X + i * GRID_STEP;
const worldZ = (j: number): number => -HALF_Z + j * GRID_STEP;

describe('Gelände ohne Änderungen', () => {
  it('heightAt, slopeAt, isBuildable und zoneAt sind bitgleich zur Basis (mehrere Seeds)', () => {
    for (const seed of [1, 12345, 0x5eed]) {
      const terrain = testMountain(seed);
      expect(terrain.revision).toBe(0);
      const points = samples(seed, 3000);
      for (const [x, z] of points) {
        if (!Object.is(terrain.heightAt(x, z), referenceSample(terrain.heights, x, z))) throw new Error(`Höhe bei ${x},${z}`);
        if (!Object.is(terrain.slopeAt(x, z), referenceSample(terrain.slopes, x, z))) throw new Error(`Gefälle bei ${x},${z}`);
        expect(terrain.baseHeightAt(x, z)).toBe(terrain.heightAt(x, z));
        const buildable = terrain.contains(x, z) && referenceSample(terrain.slopes, x, z) <= MAX_BUILD_SLOPE;
        if (terrain.isBuildable(x, z) !== buildable) throw new Error(`Bebaubarkeit bei ${x},${z}`);
      }
    }
  });

  it('nach Zurücknehmen aller Änderungen ist alles wieder bitgleich', () => {
    const terrain = testMountain(12345);
    const points = samples(777, 2000);
    const before = snapshot(terrain, points);
    terrain.setDeltas({ '300,200': 12, '301,200': 3.5, '0,0': -4 }, 1);
    expect(terrain.hasDeltas).toBe(true);
    terrain.setDeltas({}, 2);
    expect(terrain.hasDeltas).toBe(false);
    const after = snapshot(terrain, points);
    expectBitEqual(after.h, before.h);
    expectBitEqual(after.s, before.s);
    expect(after.b).toEqual(before.b);
    expect(after.zone).toEqual(before.zone);
    expect(terrain.revision).toBe(2);
  });
});

describe('Gelände mit Änderungen', () => {
  const terrain = testMountain(12345);

  it('gleicher Seed und gleiche Änderungen ergeben dieselben Höhen', () => {
    const deltas = { '300,200': 7.5, '301,201': -3, '250,90': 60 };
    const a = generateMountain(12345);
    const b = generateMountain(12345);
    a.setDeltas(deltas, 1);
    b.setDeltas(deltas, 1);
    const points = samples(5, 1000).concat([
      [0, 0],
      [3, 7],
      [worldX(250) + 4, worldZ(90) - 2],
    ]);
    expectBitEqual(
      points.map(([x, z]) => a.heightAt(x, z)),
      points.map(([x, z]) => b.heightAt(x, z)),
    );
    expectBitEqual(
      points.map(([x, z]) => a.slopeAt(x, z)),
      points.map(([x, z]) => b.slopeAt(x, z)),
    );
  });

  it('wirkt bilinear und nur örtlich', () => {
    const t = terrain.withDeltas({ '300,200': 10 }, 1);
    // Rasterpunkt (300, 200) liegt bei x = z = 0
    expect(t.heightAt(0, 0) - t.baseHeightAt(0, 0)).toBeCloseTo(10, 6);
    expect(t.heightAt(5, 0) - t.baseHeightAt(5, 0)).toBeCloseTo(5, 6);
    expect(t.heightAt(-5, 5) - t.baseHeightAt(-5, 5)).toBeCloseTo(2.5, 6);
    expect(t.heightAt(2, -8) - t.baseHeightAt(2, -8)).toBeCloseTo(10 * 0.8 * 0.2, 6);
    // Ab dem Nachbarpunkt und außerhalb unverändert (bitgleich)
    for (const [x, z] of [
      [10, 0],
      [-10, 3],
      [4, 10],
      [0, -10],
      [25, 25],
      [500, -300],
      [-HALF_X - 50, 0],
    ] as const) {
      expect(Object.is(t.heightAt(x, z), terrain.heightAt(x, z))).toBe(true);
    }
    // Gefälle ändert sich in der Nähe, zwei Rasterschritte weiter nicht mehr
    expect(t.slopeAt(5, 0)).not.toBe(terrain.slopeAt(5, 0));
    for (const [x, z] of [
      [20, 0],
      [0, -20],
      [-25, 3],
      [300, 300],
    ] as const) {
      expect(Object.is(t.slopeAt(x, z), terrain.slopeAt(x, z))).toBe(true);
    }
  });

  it('Änderung am Kartenrand wirkt auch auf geklemmte Abfragen außerhalb', () => {
    const t = terrain.withDeltas({ '0,200': 8 }, 1);
    expect(t.heightAt(-HALF_X, 0) - t.baseHeightAt(-HALF_X, 0)).toBeCloseTo(8, 6);
    expect(t.heightAt(-HALF_X - 100, 0) - t.baseHeightAt(-HALF_X - 100, 0)).toBeCloseTo(8, 6);
  });

  it('isBuildable folgt dem kombinierten Gefälle, Fels der Basis bleibt unbebaubar, Zone bleibt', () => {
    // Zu steil (aber kein Fels): nach dem Einebnen bebaubar
    const [si, sj] = findCell(terrain, (s) => s > MAX_BUILD_SLOPE + 0.01 && s < CLIFF_SLOPE - 0.01);
    const sx = worldX(si);
    const sz = worldZ(sj);
    expect(terrain.isBuildable(sx, sz)).toBe(false);
    const steep = terrain.withDeltas(flatten(terrain, si, sj, 3), 1);
    expect(steep.slopeAt(sx, sz)).toBeLessThan(0.05);
    expect(steep.isBuildable(sx, sz)).toBe(true);
    expect(steep.zoneAt(sx, sz)).toBe(terrain.zoneAt(sx, sz));

    // Fels: auch eingeebnet nicht bebaubar, Zone bleibt hochalpin
    const [ri, rj] = findCell(terrain, (s) => s >= CLIFF_SLOPE + 0.02);
    const rx = worldX(ri);
    const rz = worldZ(rj);
    const rock = terrain.withDeltas(flatten(terrain, ri, rj, 3), 1);
    expect(rock.slopeAt(rx, rz)).toBeLessThan(0.05);
    expect(rock.isBuildable(rx, rz)).toBe(false);
    expect(rock.zoneAt(rx, rz)).toBe('highAlpine');

    // Umgekehrt: eine Stufe macht flaches Gelände unbebaubar
    const [fi, fj] = findCell(terrain, (s) => s < 0.2);
    const fx = worldX(fi);
    const fz = worldZ(fj);
    expect(terrain.isBuildable(fx, fz)).toBe(true);
    const cliff = terrain.withDeltas({ [cellKey(fi + 1, fj)]: 30 }, 1);
    expect(cliff.slopeAt(fx, fz)).toBeGreaterThan(MAX_BUILD_SLOPE);
    expect(cliff.isBuildable(fx, fz)).toBe(false);
  });

  it('withDeltas verändert das Original nicht und teilt die Basis', () => {
    const original = testMountain(12345);
    const before = original.heightAt(0, 0);
    const other = withDeltas(original, { '300,200': 20 }, 5) as MountainTerrain;
    expect(other.heightAt(0, 0)).toBeCloseTo(before + 20, 4);
    expect(other.revision).toBe(5);
    expect(original.heightAt(0, 0)).toBe(before);
    expect(original.revision).toBe(0);
    expect(original.hasDeltas).toBe(false);
    expect(other.heights).toBe(original.heights);
  });

  it('meshHeightAt bleibt an den Mesh-Punkten gleich heightAt', () => {
    const t = terrain.withDeltas({ '300,200': 15, '302,200': -6, '301,203': 9 }, 1);
    for (let z = -60; z <= 60; z += MESH_STEP) {
      for (let x = -60; x <= 60; x += MESH_STEP) expect(meshHeightAt(t, x, z)).toBe(t.heightAt(x, z));
    }
    // Mitte einer Mesh-Zelle liegt zwischen den Ecken
    const mid = meshHeightAt(t, 10, 10);
    const corners = [t.heightAt(0, 0), t.heightAt(20, 20)];
    expect(mid).toBeCloseTo((corners[0]! + corners[1]!) / 2, 6);
  });
});

describe('Zustand, Ereignis und Speichern', () => {
  it('commitTerrainDeltas ändert Zustand und Gelände und meldet terrainChanged', () => {
    const terrain = testMountain(12345);
    const game = new Game(createInitialState(12345, { balance: 0, ticketPrice: 40 }), terrain);
    const events: EventOf<'terrainChanged'>[] = [];
    game.events.on('terrainChanged', (event) => events.push(event));
    const base = terrain.heightAt(0, 0);

    const result = commitTerrainDeltas(game.ctx, { '300,200': 4.04, '301,200': 2 });
    expect(result.ok).toBe(true);
    expect(game.state.terrain).toEqual({ revision: 1, deltas: { '300,200': 4, '301,200': 2 } });
    expect(terrain.revision).toBe(1);
    expect(terrain.heightAt(0, 0)).toBeCloseTo(base + 4, 6);
    expect(events).toEqual([{ type: 'terrainChanged', revision: 1, bounds: { x0: -20, z0: -20, x1: 30, z1: 20 } }]);

    // Zurücknehmen: Revision steigt, Basis wieder bitgleich
    expect(commitTerrainDeltas(game.ctx, { '300,200': 0, '301,200': 0 }, 'set').ok).toBe(true);
    expect(game.state.terrain).toEqual({ revision: 2, deltas: {} });
    expect(Object.is(terrain.heightAt(0, 0), base)).toBe(true);
    expect(events.map((e) => e.revision)).toEqual([1, 2]);

    // Ohne Wirkung: keine neue Revision, kein Ereignis
    expect(commitTerrainDeltas(game.ctx, { '300,200': 0 }, 'set').ok).toBe(true);
    expect(game.state.terrain.revision).toBe(2);
    expect(events).toHaveLength(2);

    // Über der Grenze: abgelehnt, nichts geändert
    const rejected = commitTerrainDeltas(game.ctx, { '300,200': 61 });
    expect(rejected.ok).toBe(false);
    expect(game.state.terrain.revision).toBe(2);
    expect(terrain.revision).toBe(2);
  });

  it('Speichern und Laden mit Änderungen ergibt dieselben Höhen', () => {
    const store = createMemoryStore();
    const terrain = testMountain(12345);
    const game = new Game(createInitialState(12345, { balance: 0, ticketPrice: 40 }), terrain);
    expect(commitTerrainDeltas(game.ctx, { '300,200': 12.3, '305,207': -40, '0,0': 5 }).ok).toBe(true);
    saveGame(store, 's', 's', 'S', game.state, 0);

    const loaded = loadGame(store, 's');
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.state.terrain).toEqual(game.state.terrain);
    const fresh = generateMountain(12345); // wirklich frisch erzeugt: die Schicht kommt nur aus dem Spielstand
    expect(fresh.revision).toBe(0);
    new Game(loaded.state, fresh); // übernimmt die Schicht (syncTerrain)
    expect(fresh.revision).toBe(1);
    const points = samples(99, 1500).concat([
      [0, 0],
      [worldX(305), worldZ(207)],
      [worldX(305) + 3, worldZ(207) - 4],
      [-HALF_X - 30, -HALF_Z - 30],
    ]);
    expectBitEqual(
      points.map(([x, z]) => fresh.heightAt(x, z)),
      points.map(([x, z]) => terrain.heightAt(x, z)),
    );
    expectBitEqual(
      points.map(([x, z]) => fresh.slopeAt(x, z)),
      points.map(([x, z]) => terrain.slopeAt(x, z)),
    );
  });

  it('syncTerrain übernimmt die Schicht, ein leerer neuer Spielstand lässt das Gelände unberührt', () => {
    const terrain = testMountain(12345);
    syncTerrain(terrain, createInitialState(12345, { balance: 0, ticketPrice: 40 }));
    expect(terrain.revision).toBe(0);
    expect(terrain.hasDeltas).toBe(false);
    syncTerrain(terrain, { terrain: { revision: 3, deltas: { '10,10': 1 } } });
    expect(terrain.revision).toBe(3);
    expect(terrain.hasDeltas).toBe(true);
  });
});

describe('Caches hängen an der Revision', () => {
  it('Netz-Kennung und Netz-Cache ändern sich mit der Revision des Geländes', () => {
    const terrain = testMountain(12345);
    const state = createInitialState(12345, { balance: 0, ticketPrice: 40 });
    expect(networkSignature(state, undefined, 1)).not.toBe(networkSignature(state, undefined, 0));
    const first = networkFor(state, terrain);
    expect(networkFor(state, terrain)).toBe(first);
    expect(buildNetwork(state, terrain).signature).toBe(first.signature);
    terrain.setDeltas({ '300,200': 3 }, 1);
    const second = networkFor(state, terrain);
    expect(second).not.toBe(first);
    expect(second.signature).toBe(networkSignature(state, undefined, 1));
    expect(networkFor(state, terrain)).toBe(second);
  });
});
