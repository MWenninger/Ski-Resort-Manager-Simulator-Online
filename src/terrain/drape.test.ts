import { describe, expect, it } from 'vitest';
import { drapeOnLattice } from './drape';

/** Doppelte vorzeichenbehaftete Fläche des Dreiecks (a, b, c) in x-z. */
function area2(xz: ArrayLike<number>, a: number, b: number, c: number): number {
  const ax = xz[a * 2]!;
  const az = xz[a * 2 + 1]!;
  return (xz[b * 2]! - ax) * (xz[c * 2 + 1]! - az) - (xz[c * 2]! - ax) * (xz[b * 2 + 1]! - az);
}

describe('Auflage am Bodengitter zerschneiden', () => {
  // Zwei schräge Dreiecke über mehrere 10-m-Zellen, Zusatzwert = x + 2z (linear, muss also exakt mitlaufen).
  const xz = [3, 4, 47, 9, 21, 38, 47, 9, 60, 41, 21, 38];
  const attributes = [0, 0, 0, 0, 0, 0].map((_, i) => xz[i * 2]! + 2 * xz[i * 2 + 1]!);
  const result = drapeOnLattice({ xz, attributes, stride: 1, polygons: [[0, 1, 2], [3, 4, 5]] }, 0, 0, 10);

  it('Fläche und Umlaufsinn bleiben erhalten', () => {
    let total = 0;
    for (let t = 0; t < result.indices.length; t += 3) {
      const s = area2(result.xz, result.indices[t]!, result.indices[t + 1]!, result.indices[t + 2]!);
      expect(Math.sign(s)).toBe(Math.sign(area2(xz, 0, 1, 2)));
      total += s;
    }
    expect(total).toBeCloseTo(area2(xz, 0, 1, 2) + area2(xz, 3, 4, 5), 6);
  });

  it('jedes Teilstück liegt in genau einem Gitterdreieck (Zelle und Zellhälfte wie MESH_CELL_TRIANGLES)', () => {
    const EPS = 1e-9;
    for (let t = 0; t < result.indices.length; t += 3) {
      const ids = [result.indices[t]!, result.indices[t + 1]!, result.indices[t + 2]!];
      const cx = ids.reduce((s, v) => s + result.xz[v * 2]!, 0) / 3 / 10;
      const cz = ids.reduce((s, v) => s + result.xz[v * 2 + 1]!, 0) / 3 / 10;
      const i = Math.floor(cx);
      const j = Math.floor(cz);
      const lower = cx - i >= cz - j;
      for (const v of ids) {
        const u = result.xz[v * 2]! / 10 - i;
        const w = result.xz[v * 2 + 1]! / 10 - j;
        expect(u).toBeGreaterThanOrEqual(-EPS);
        expect(u).toBeLessThanOrEqual(1 + EPS);
        expect(w).toBeGreaterThanOrEqual(-EPS);
        expect(w).toBeLessThanOrEqual(1 + EPS);
        if (lower) expect(u - w).toBeGreaterThanOrEqual(-EPS);
        else expect(u - w).toBeLessThanOrEqual(EPS);
      }
    }
  });

  it('Zusatzwerte werden linear im Ausgangsdreieck gemischt', () => {
    for (let v = 0; v < result.xz.length / 2; v++) {
      expect(result.attributes[v]!).toBeCloseTo(result.xz[v * 2]! + 2 * result.xz[v * 2 + 1]!, 3);
    }
  });

  it('Viereck: Werte stückweise linear auf dem Fächer der ersten Ecke (Diagonale 0–2)', () => {
    // Werte 0, 0, 10, 0 an den Ecken: im Dreieck (0, 1, 2) (z ≥ x) gilt x / 4, im Dreieck (0, 2, 3) (x ≥ z) z / 4, also min(x, z) / 4.
    const quad = drapeOnLattice({ xz: [0, 0, 0, 40, 40, 40, 40, 0], attributes: [0, 0, 10, 0], stride: 1, polygons: [[0, 1, 2, 3]] }, 0, 0, 10);
    expect(quad.xz.length / 2).toBeGreaterThan(4);
    for (let v = 0; v < quad.xz.length / 2; v++) {
      expect(quad.attributes[v]!).toBeCloseTo(Math.min(quad.xz[v * 2]!, quad.xz[v * 2 + 1]!) / 4, 4);
    }
  });

  it('einfarbiges Viereck: ganze Fläche, jede Ecke mit demselben Wert', () => {
    const quad = drapeOnLattice({ xz: [2, 3, 2, 47, 33, 51, 36, 1], attributes: [5, 5, 5, 5], stride: 1, polygons: [[0, 1, 2, 3]] }, 0, 0, 10);
    let total = 0;
    for (let t = 0; t < quad.indices.length; t += 3) total += area2(quad.xz, quad.indices[t]!, quad.indices[t + 1]!, quad.indices[t + 2]!);
    const square = [2, 3, 2, 47, 33, 51, 36, 1];
    const expected = area2(square, 0, 1, 2) + area2(square, 0, 2, 3);
    expect(total).toBeCloseTo(expected, 6);
    expect(Array.from(quad.attributes).every((v) => v === 5)).toBe(true);
  });
});
