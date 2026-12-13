import { describe, expect, it } from 'vitest';
import type { Piste } from '../core/state';
import { chooseLayer, pistesOverlap } from './piste-layers';

function piste(id: string, x0: number, z0: number, x1: number, z1: number, width = 30): Piste {
  return { id, points: [{ x: x0, z: z0 }, { x: x1, z: z1 }], difficulty: 'blue', width, builtAt: 0, condition: 100 };
}

describe('Überlagerungs-Ebenen der Pistenbänder', () => {
  it('Überdeckung: kreuzende und eng nebeneinander liegende Bänder ja, entfernte nein', () => {
    const a = piste('a', 0, -200, 0, 200);
    expect(pistesOverlap(a, piste('b', -200, 0, 200, 0))).toBe(true);
    expect(pistesOverlap(a, piste('c', 25, -200, 25, 200))).toBe(true);
    expect(pistesOverlap(a, piste('d', 40, -200, 40, 200))).toBe(false);
    expect(pistesOverlap(a, piste('e', 500, -200, 500, 200))).toBe(false);
  });

  it('überdeckende Pisten bekommen verschiedene Ebenen, entfernte dürfen dieselbe haben', () => {
    const a = piste('a', 0, -200, 0, 200);
    const b = piste('b', -200, 0, 200, 0);
    const far = piste('far', 800, -200, 800, 200);
    const drawn = [{ piste: a, layer: 0 }];
    expect(chooseLayer(b, drawn, 8)).toBe(1);
    expect(chooseLayer(far, drawn, 8)).toBe(0);
    // Eine dritte, die beide kreuzt, nimmt die nächste freie Ebene.
    const c = piste('c', -200, -200, 200, 200);
    expect(chooseLayer(c, [...drawn, { piste: b, layer: 1 }], 8)).toBe(2);
    // Die eigene alte Darstellung zählt nicht (Neuzeichnen nach Formänderung).
    expect(chooseLayer(a, drawn, 8)).toBe(0);
  });

  it('sind alle Ebenen belegt, nimmt sie die seltenste', () => {
    const p = piste('p', 0, -200, 0, 200);
    const others = [0, 1, 1, 2].map((layer, i) => ({ piste: piste(`o${i}`, -200, -100 + i * 50, 200, -100 + i * 50), layer }));
    expect(chooseLayer(p, others, 3)).toBe(0);
  });
});
