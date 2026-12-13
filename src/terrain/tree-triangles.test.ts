// Belege zu W6a (Bäume): Dreieckszahlen je Stufe bleiben gleich (Schnee und Formvielfalt kommen aus Vertexfarben und Instanzmatrizen).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createForestResources } from './forest-render';
import { branchSnowMix } from './tree-snow';

function triangles(geometry: THREE.BufferGeometry): number {
  return (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
}

describe('Bäume W6a', () => {
  const resources = createForestResources();

  it('Dreiecke je Stufe: voll 43/40 (vorher gleich, Grenze +15 %), mittel 12/12, Bildtafel 2', () => {
    const full = resources.fullGeometries.map(triangles);
    expect(full[0]!).toBeLessThanOrEqual(Math.floor(43 * 1.15));
    expect(full[1]!).toBeLessThanOrEqual(Math.floor(40 * 1.15));
    expect(resources.midGeometries.map(triangles)).toEqual([12, 12]);
    expect(triangles(resources.farGeometry)).toBe(2);
  });

  it('Schnee liegt oben dichter als unten, dicke Lage dichter als Anflug', () => {
    expect(branchSnowMix(0.7, 1, true)).toBeGreaterThan(branchSnowMix(0.7, 0, true));
    expect(branchSnowMix(0.7, 1, true)).toBeGreaterThan(branchSnowMix(0.7, 1, false));
    expect(branchSnowMix(0.7, 0.5, false)).toBeGreaterThan(0);
  });

  it('Vollmodell hat Vertexfarben mit Schnee-Verlauf (hellere Ecken oben in der Etage)', () => {
    const colors = resources.fullGeometries[0]!.getAttribute('color');
    let lo = 1;
    let hi = 0;
    for (let i = 0; i < colors.count; i++) {
      lo = Math.min(lo, colors.getX(i));
      hi = Math.max(hi, colors.getX(i));
    }
    expect(hi).toBeGreaterThan(lo + 0.5);
  });
});
