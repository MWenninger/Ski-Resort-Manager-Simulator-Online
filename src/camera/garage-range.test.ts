// Reine Funktionen des Arbeitsbereichs einer Garage (`pistesInRange`, `rangeRing`), bisher ohne Test.
import { describe, expect, it } from 'vitest';
import { garageRadius } from '../core/garage';
import type { Piste, Vec2 } from '../core/state';
import { pistesInRange, rangeRing } from './garage-range';

const piste = (id: string, points: Vec2[]): Pick<Piste, 'points'> & { id: string } => ({ id, points });

describe('Arbeitsbereich der Garage', () => {
  const position: Vec2 = { x: 0, z: 0 };

  it('ohne Raupe gibt es keinen Bereich: kein Ring, keine Pisten', () => {
    const garage = { position, cats: 0 };
    expect(rangeRing(garage, garageRadius(0))).toEqual([]);
    expect(pistesInRange([piste('a', [{ x: 1, z: 0 }, { x: 5, z: 50 }])], garage)).toEqual([]);
  });

  it('der Ring ist ein geschlossener Kreis mit dem Arbeitsradius um die Garage', () => {
    const garage = { position: { x: 100, z: -50 }, cats: 2 };
    const radius = garageRadius(2);
    expect(radius).toBeGreaterThan(0);
    const ring = rangeRing(garage, radius);
    expect(ring.length).toBeGreaterThan(8);
    expect(ring[0]?.x).toBeCloseTo(ring[ring.length - 1]?.x ?? NaN, 6);
    expect(ring[0]?.z).toBeCloseTo(ring[ring.length - 1]?.z ?? NaN, 6);
    for (const point of ring) expect(Math.hypot(point.x - 100, point.z + 50)).toBeCloseTo(radius, 6);
  });

  it('mehr Raupen vergrößern den Ring nicht kleiner (Radius wächst mit der Raupenzahl)', () => {
    expect(garageRadius(1)).toBeLessThanOrEqual(garageRadius(4));
  });

  it('eine Piste gehört dazu, wenn irgendein Teil im Radius liegt (auch wenn ein Ende außerhalb liegt)', () => {
    const garage = { position, cats: 1 };
    const radius = garageRadius(1);
    const inside = piste('inside', [{ x: radius - 5, z: -400 }, { x: radius - 5, z: 400 }]);
    const touching = piste('touching', [{ x: radius + 200, z: 0 }, { x: radius - 1, z: 1 }]);
    const outside = piste('outside', [{ x: radius + 10, z: -400 }, { x: radius + 10, z: 400 }]);
    expect(pistesInRange([inside, touching, outside], garage).map((p) => p.id)).toEqual(['inside', 'touching']);
  });
});
