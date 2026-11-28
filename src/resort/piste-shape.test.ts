import { describe, expect, it } from 'vitest';
import type { Piste } from '../core/state';
import { createPisteShapeKey } from './piste-shape';

function piste(): Piste {
  return {
    id: 'p1',
    width: 20,
    difficulty: 'red',
    points: [
      { x: 0, z: 0 },
      { x: 100, z: 50 },
      { x: 200, z: 100 },
    ],
  } as unknown as Piste;
}

describe('Formkennung der Piste', () => {
  it('bleibt gleich, solange das Punkte-Feld dasselbe ist', () => {
    const key = createPisteShapeKey(() => 0);
    const p = piste();
    expect(key(p)).toBe(key(p));
  });

  it('ändert sich, wenn ein Mittelpunkt um (7k, −3k) verschoben wird (Summe der alten Prüfsumme bliebe gleich)', () => {
    const key = createPisteShapeKey(() => 0);
    const p = piste();
    const before = key(p);
    // 3·dx + 7·dz = 0 für (7, −3): die alte lineare Prüfsumme sah keinen Unterschied.
    const moved = { ...p, points: p.points.map((q, i) => (i === 1 ? { x: q.x + 7, z: q.z - 3 } : { ...q })) };
    expect(key(moved)).not.toBe(before);
  });

  it('ändert sich bei Breite, Schwierigkeit und Zustandsstufe', () => {
    let level = 0;
    const key = createPisteShapeKey(() => level);
    const p = piste();
    const base = key(p);
    expect(key({ ...p, width: 24 })).not.toBe(base);
    expect(key({ ...p, difficulty: 'black' })).not.toBe(base);
    level = 1;
    expect(key(p)).not.toBe(base);
  });
});
