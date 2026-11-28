import { describe, expect, it } from 'vitest';
import { simplifyPolyline, simplifyStroke } from './polyline';
import { createRng } from './rng';
import type { Vec2 } from './state';

/** Gerade von a nach b mit Punkten im Abstand `step` (m), wie eine Mausspur. */
function line(a: Vec2, b: Vec2, step: number): Vec2[] {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.round(length / step));
  return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n }));
}

describe('simplifyPolyline', () => {
  it('eine gerade Linie bleibt ein Strich aus zwei Punkten', () => {
    const points = line({ x: 0, z: 0 }, { x: 0, z: 300 }, 7);
    expect(simplifyPolyline(points, 8)).toEqual([{ x: 0, z: 0 }, { x: 0, z: 300 }]);
  });

  it('eine Ecke bleibt erhalten', () => {
    const points = [...line({ x: 0, z: 0 }, { x: 0, z: 200 }, 6), ...line({ x: 0, z: 200 }, { x: 150, z: 260 }, 6).slice(1)];
    const result = simplifyPolyline(points, 8);
    expect(result).toEqual([{ x: 0, z: 0 }, { x: 0, z: 200 }, { x: 150, z: 260 }]);
  });

  it('eine verrauschte Gerade (±3 m) wird zu wenigen Punkten', () => {
    const rng = createRng(42);
    const points = line({ x: 0, z: 0 }, { x: 40, z: 400 }, 6).map((p) => ({ x: p.x + (rng.next() - 0.5) * 6, z: p.z }));
    const result = simplifyPolyline(points, 8);
    expect(result.length).toBeLessThanOrEqual(3);
    expect(result[0]).toEqual(points[0]);
    expect(result[result.length - 1]).toEqual(points[points.length - 1]);
  });

  it('eine enge Kurve (Halbkreis, Radius 60 m) behält mehrere Punkte und bleibt innerhalb der Toleranz', () => {
    const points: Vec2[] = Array.from({ length: 31 }, (_, i) => {
      const angle = (Math.PI * i) / 30;
      return { x: 60 * Math.sin(angle), z: 60 * (1 - Math.cos(angle)) * 2 };
    });
    const result = simplifyPolyline(points, 8);
    expect(result.length).toBeGreaterThanOrEqual(4);
    expect(result.length).toBeLessThan(points.length);
    // Jeder ursprüngliche Punkt liegt höchstens 8 m neben dem vereinfachten Linienzug.
    for (const p of points) {
      let best = Infinity;
      for (let i = 1; i < result.length; i++) {
        const a = result[i - 1]!;
        const b = result[i]!;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / ((b.x - a.x) ** 2 + (b.z - a.z) ** 2)));
        best = Math.min(best, Math.hypot(p.x - (a.x + (b.x - a.x) * t), p.z - (a.z + (b.z - a.z) * t)));
      }
      expect(best).toBeLessThanOrEqual(8 + 1e-9);
    }
  });

  it('doppelte und sehr dichte Punkte stören nicht', () => {
    const dense = line({ x: 0, z: 0 }, { x: 100, z: 100 }, 0.5);
    const doubled = dense.flatMap((p) => [p, { ...p }]);
    expect(simplifyPolyline(doubled, 8)).toEqual([{ x: 0, z: 0 }, { x: 100, z: 100 }]);
  });

  it('sehr kurzer Strich: zwei Punkte bleiben zwei, ein Punkt bleibt einer, leer bleibt leer', () => {
    expect(simplifyPolyline([{ x: 0, z: 0 }, { x: 3, z: 4 }], 8)).toEqual([{ x: 0, z: 0 }, { x: 3, z: 4 }]);
    expect(simplifyPolyline([{ x: 5, z: 5 }], 8)).toEqual([{ x: 5, z: 5 }]);
    expect(simplifyPolyline([], 8)).toEqual([]);
  });

  it('Anfang und Ende bleiben auch bei geschlossener Spur (Anfang = Ende) erhalten', () => {
    const loop: Vec2[] = [{ x: 0, z: 0 }, { x: 50, z: 0 }, { x: 50, z: 50 }, { x: 0, z: 50 }, { x: 0, z: 0 }];
    const result = simplifyPolyline(loop, 8);
    expect(result[0]).toEqual({ x: 0, z: 0 });
    expect(result[result.length - 1]).toEqual({ x: 0, z: 0 });
    expect(result.length).toBeGreaterThanOrEqual(4);
  });

  it('ist deterministisch und verändert die Eingabe nicht', () => {
    const points = line({ x: 0, z: 0 }, { x: 80, z: 300 }, 6).map((p, i) => ({ x: p.x + (i % 3) * 4, z: p.z }));
    const copy = JSON.parse(JSON.stringify(points)) as Vec2[];
    const a = simplifyPolyline(points, 8);
    const b = simplifyPolyline(points, 8);
    expect(a).toEqual(b);
    expect(points).toEqual(copy);
    // Ergebnis-Punkte sind Kopien: Ändern wirkt nicht auf die Eingabe.
    a[0]!.x = 999;
    expect(points).toEqual(copy);
  });
});

describe('simplifyStroke', () => {
  it('begrenzt die Punktzahl, indem die Toleranz verdoppelt wird; Anfang und Ende bleiben', () => {
    // Zickzack mit 25 m Ausschlag: bei Toleranz 8 bleibt jeder Knick.
    const points: Vec2[] = Array.from({ length: 101 }, (_, i) => ({ x: i % 2 === 0 ? 0 : 25, z: i * 6 }));
    expect(simplifyPolyline(points, 8).length).toBeGreaterThan(40);
    const result = simplifyStroke(points, 8, 40);
    expect(result.length).toBeLessThanOrEqual(40);
    expect(result[0]).toEqual(points[0]);
    expect(result[result.length - 1]).toEqual(points[points.length - 1]);
  });

  it('liefert im Zweifel zwei Punkte, endet also immer', () => {
    const points: Vec2[] = Array.from({ length: 50 }, (_, i) => ({ x: i % 2 === 0 ? 0 : 500, z: i * 10 }));
    expect(simplifyStroke(points, 1, 2)).toHaveLength(2);
  });
});
