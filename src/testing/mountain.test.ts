import { describe, expect, it } from 'vitest';
import { commitTerrainDeltas } from '../core/terrain-edits';
import { generateMountain } from '../terrain/generate';
import { createSharedTestGame, createTestGame, TEST_SEED } from './test-resort';
import { testMountain } from './mountain';

const POINTS: readonly (readonly [number, number])[] = [
  [0, 1500],
  [-800, 400],
  [600, -300],
  [-1200, -1200],
  [37, -913],
];

describe('Berg-Zwischenspeicher für Tests', () => {
  it('liefert jedes Mal eine eigene Ansicht auf dieselbe Basis, bitgleich zur frischen Erzeugung', () => {
    const a = testMountain(31);
    const b = testMountain(31);
    const fresh = generateMountain(31);
    expect(a).not.toBe(b);
    expect(a.heights).toBe(b.heights);
    expect(a.revision).toBe(0);
    expect(a.hasDeltas).toBe(false);
    for (const [x, z] of POINTS) {
      expect(Object.is(a.heightAt(x, z), fresh.heightAt(x, z))).toBe(true);
      expect(Object.is(a.slopeAt(x, z), fresh.slopeAt(x, z))).toBe(true);
    }
    expect(a.arrival).toEqual(fresh.arrival);
    expect(a.treeLine).toBe(fresh.treeLine);
  });

  it('Änderungen an einer Ansicht sind in keiner anderen und nicht im Zwischenspeicher zu sehen', () => {
    const a = testMountain(31);
    const before = a.heightAt(0, 0);
    a.setDeltas({ '300,200': 25 }, 4);
    expect(a.heightAt(0, 0)).toBeCloseTo(before + 25, 4);
    const b = testMountain(31);
    expect(b.revision).toBe(0);
    expect(b.hasDeltas).toBe(false);
    expect(Object.is(b.heightAt(0, 0), before)).toBe(true);
  });

  it('ein zweites Spiel sieht die Änderungsschicht des ersten nicht (Terraforming)', () => {
    const first = createSharedTestGame();
    const base = first.terrain.heightAt(0, 0);
    expect(commitTerrainDeltas(first.game.ctx, { '300,200': 12 }).ok).toBe(true);
    expect(first.terrain.revision).toBe(1);
    expect(first.terrain.heightAt(0, 0)).toBeCloseTo(base + 12, 4);

    const second = createSharedTestGame();
    expect(second.game.state.terrain.revision).toBe(0);
    expect(second.terrain.revision).toBe(0);
    expect(Object.is(second.terrain.heightAt(0, 0), base)).toBe(true);
  });

  it('gemeinsames und frisch erzeugtes Test-Spiel starten im selben Zustand', () => {
    const shared = createSharedTestGame();
    const fresh = createTestGame();
    expect(JSON.stringify(shared.game.state)).toBe(JSON.stringify(fresh.game.state));
    expect(shared.game.state.seed).toBe(TEST_SEED);
    for (const [x, z] of POINTS) expect(Object.is(shared.terrain.heightAt(x, z), fresh.terrain.heightAt(x, z))).toBe(true);
  });
});
