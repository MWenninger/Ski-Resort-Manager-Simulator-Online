import { describe, expect, it } from 'vitest';
import { staticTerrain } from '../core/testing/fixture';
import type { Piste } from '../core/state';
import type { Zone } from '../core/terrain';
import { groundNormal, groundSlope, isRock, pisteAt } from './surface';

function piste(id: string, x: number, width: number): Piste {
  return { id, points: [{ x, z: -100 }, { x, z: 100 }], difficulty: 'red', width, builtAt: 0, condition: 100 };
}

describe('Boden unter dem Fahrer', () => {
  it('Normale und Gefälle einer schiefen Ebene', () => {
    const heightAt = (_x: number, z: number): number => -0.3 * z;
    const n = groundNormal(heightAt, 10, 20);
    expect(n.x).toBeCloseTo(0, 9);
    expect(n.z).toBeGreaterThan(0); // Hang fällt nach +z, Normale zeigt talwärts
    expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1, 12);
    expect(groundSlope(heightAt, 10, 20)).toBeCloseTo(0.3, 9);
  });

  it('Piste: innerhalb halber Breite gefunden, nächste gewinnt, außerhalb null', () => {
    const pistes = [piste('a', 0, 40), piste('b', 30, 40)];
    expect(pisteAt(pistes, 5, 0)?.piste.id).toBe('a');
    expect(pisteAt(pistes, 20, 0)?.piste.id).toBe('b');
    const hit = pisteAt(pistes, 5, 50);
    expect(hit?.distance).toBeCloseTo(5, 9);
    expect(hit?.along).toBeCloseTo(150, 9);
    expect(pisteAt(pistes, -21, 0)).toBeNull();
    expect(pisteAt([], 0, 0)).toBeNull();
  });

  it('Fels ist die Zone highAlpine', () => {
    const terrain = staticTerrain({
      width: 200,
      depth: 200,
      minHeight: 0,
      maxHeight: 0,
      treeLine: 0,
      arrival: { x: 0, z: 0 },
      heightAt: () => 0,
      slopeAt: () => 0,
      zoneAt: (x): Zone => (x > 0 ? 'highAlpine' : 'meadow'),
      isBuildable: () => true,
      contains: () => true,
    });
    expect(isRock(terrain, 10, 0)).toBe(true);
    expect(isRock(terrain, -10, 0)).toBe(false);
  });
});
