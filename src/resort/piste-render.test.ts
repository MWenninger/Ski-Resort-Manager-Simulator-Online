import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFixtureState } from '../core/testing/fixture';
import type { Piste } from '../core/state';
import { testMountain } from '../testing/mountain';
import { polylineLength } from '../core/geometry';
import { closestPointOnPolyline } from '../core/polyline';
import { fineFocusTiles, fineMeshHeightAt, meshHeightAt } from '../terrain/mesh-grid';
import { createPisteMaterial, createPisteVisual, PISTE_DECAL_LIFT, PISTE_LAYERS, PISTE_OFFSET_BASE, type PisteVisual } from './piste-render';

const terrain = testMountain(4242);
const coarse = (x: number, z: number): number => meshHeightAt(terrain, x, z);

/** Geschwungene Piste mitten am Berg (Kurven und Knicke, damit Bandzeilen schräg über das Bodengitter laufen). */
const CURVY: Piste = {
  id: 'p-test',
  points: [
    { x: -180, z: -600 },
    { x: -120, z: -420 },
    { x: -175, z: -260 },
    { x: -60, z: -90 },
    { x: -95, z: 120 },
  ],
  difficulty: 'red',
  width: 34,
  builtAt: 0,
  condition: 100,
};

/** Fester Pseudo-Zufall 0..1 (kein Math.random). */
function unit(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Größte Abweichung |Band − (Fläche + PISTE_DECAL_LIFT)| an Punkten IM INNEREN der Banddreiecke (Schwerpunkt und je Dreieck drei
 * pseudozufällige Punkte): die Ecken liegen per Bau auf der Fläche, interessant ist, ob die Dreiecke dazwischen auf ihr bleiben.
 */
function maxInteriorGap(visual: PisteVisual, surface: (x: number, z: number) => number): number {
  const geometry = visual.mesh.geometry;
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  let worst = 0;
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t);
    const b = index.getX(t + 1);
    const c = index.getX(t + 2);
    for (let k = 0; k < 4; k++) {
      let l1 = 1 / 3;
      let l2 = 1 / 3;
      if (k > 0) {
        l1 = unit(t * 7 + k);
        l2 = unit(t * 13 + k * 3) * (1 - l1);
      }
      const l3 = 1 - l1 - l2;
      const x = l1 * pos.getX(a) + l2 * pos.getX(b) + l3 * pos.getX(c);
      const y = l1 * pos.getY(a) + l2 * pos.getY(b) + l3 * pos.getY(c);
      const z = l1 * pos.getZ(a) + l2 * pos.getZ(b) + l3 * pos.getZ(c);
      worst = Math.max(worst, Math.abs(y - (surface(x, z) + PISTE_DECAL_LIFT)));
    }
  }
  return worst;
}

describe('Pistenband: Auflage auf der gezeichneten Fläche', () => {
  it('Wächter: Band = gezeichnete 20-m-Fläche + 1 cm, auch im Inneren der Dreiecke (bis 1 mm)', () => {
    const material = createPisteMaterial();
    const visual = createPisteVisual(CURVY, terrain, material, coarse);
    expect(visual.mesh.geometry.getIndex()!.count).toBeGreaterThan(0);
    expect(maxInteriorGap(visual, coarse)).toBeLessThan(1e-3);
    visual.dispose();
    material.dispose();
  });

  it('Wächter: nach dem Wechsel auf das feine Netz (Fahrmodus) liegt das Band auf der feinen Fläche (bis 1 mm)', () => {
    const material = createPisteMaterial();
    const visual = createPisteVisual(CURVY, terrain, material, coarse);
    const area = fineFocusTiles(terrain, -120, -300);
    const fine = (x: number, z: number): number => fineMeshHeightAt(terrain, area, x, z);
    expect(visual.resample(fine, [area])).toBe(true);
    expect(maxInteriorGap(visual, fine)).toBeLessThan(1e-3);
    // Zurück auf das grobe Netz: wieder exakt die 20-m-Fläche.
    visual.resample(coarse, [area]);
    expect(maxInteriorGap(visual, coarse)).toBeLessThan(1e-3);
    // Ein Bereich, den das Band nicht berührt, ändert nichts.
    expect(visual.resample(fine, [{ x0: 2000, z0: 1500, x1: 2100, z1: 1600 }])).toBe(false);
    visual.dispose();
    material.dispose();
  });

  it('Zustand nur noch im Shader: zerfahrene Piste liegt auf der Fläche und hat nicht mehr Dreiecke als eine gute', () => {
    const material = createPisteMaterial();
    const good = createPisteVisual(CURVY, terrain, material, coarse);
    const worn = createPisteVisual({ ...CURVY, condition: 55 }, terrain, material, coarse);
    const bad = createPisteVisual({ ...CURVY, condition: 10 }, terrain, material, coarse);
    expect(maxInteriorGap(bad, coarse)).toBeLessThan(1e-3);
    const triangles = (visual: PisteVisual): number => visual.mesh.geometry.getIndex()!.count / 3;
    expect(triangles(worn)).toBeLessThanOrEqual(triangles(good));
    expect(triangles(bad)).toBeLessThanOrEqual(triangles(good));
    // Keine Helligkeit je Ecke mehr: nur Schnee und Randfarbe; die Musterstärken stehen fest je Piste im Attribut `pisteWear`.
    const colorsOf = (visual: PisteVisual): Set<string> => {
      const c = visual.mesh.geometry.getAttribute('color');
      const set = new Set<string>();
      for (let i = 0; i < c.count; i++) set.add(`${c.getX(i).toFixed(3)},${c.getY(i).toFixed(3)},${c.getZ(i).toFixed(3)}`);
      return set;
    };
    expect(colorsOf(bad).size).toBeLessThanOrEqual(2);
    const wear = bad.mesh.geometry.getAttribute('pisteWear');
    expect(wear.getZ(0)).toBeGreaterThan(0);
    expect(good.mesh.geometry.getAttribute('pisteWear').getZ(0)).toBe(0);
    for (const visual of [good, worn, bad]) visual.dispose();
    material.dispose();
  });

  it('Pistenkoordinaten: quer −1 … 1 mit Rand ±1, Länge in Metern, beides nach dem Zerschneiden nachgerechnet', () => {
    const material = createPisteMaterial();
    const visual = createPisteVisual(CURVY, terrain, material, coarse);
    const geometry = visual.mesh.geometry;
    const pos = geometry.getAttribute('position');
    const uv = geometry.getAttribute('pisteUv');
    const side = geometry.getAttribute('pisteSide');
    const half = CURVY.width / 2;
    let minCross = Infinity;
    let maxCross = -Infinity;
    let worstCross = 0;
    let worstAlong = 0;
    let maxAlong = 0;
    for (let v = 0; v < uv.count; v++) {
      const cross = uv.getY(v);
      minCross = Math.min(minCross, cross);
      maxCross = Math.max(maxCross, cross);
      expect(uv.getZ(v)).toBeCloseTo(half, 4);
      // Zwischen zwei Querschnitten linear gemischt: fast ein Einheitsvektor (in Kurven etwas kürzer).
      expect(Math.abs(Math.hypot(side.getX(v), side.getY(v)) - 1)).toBeLessThan(0.03);
      const along = uv.getX(v);
      maxAlong = Math.max(maxAlong, along);
      // Nachrechnen über den nächsten Punkt der Mittellinie: Abstand = |quer| · halbe Breite, Länge (nur nahe der Mitte, wo der
      // nächste Punkt eindeutig ist, nicht an Knicken) = Länge bis dorthin. In Kurven weicht die stückweise lineare Mischung etwas ab.
      const hit = closestPointOnPolyline(CURVY.points, { x: pos.getX(v), z: pos.getZ(v) });
      if (!hit) continue;
      const nearCorner = CURVY.points.slice(1, -1).some((c) => Math.hypot(c.x - pos.getX(v), c.z - pos.getZ(v)) < CURVY.width);
      if (!nearCorner) worstCross = Math.max(worstCross, Math.abs(Math.abs(cross) * half - hit.distance));
      if (Math.abs(cross) < 0.3 && !nearCorner) worstAlong = Math.max(worstAlong, Math.abs(along - hit.along));
    }
    expect(minCross).toBeCloseTo(-1, 5);
    expect(maxCross).toBeCloseTo(1, 5);
    expect(maxAlong).toBeCloseTo(polylineLength(CURVY.points), 3);
    expect(worstAlong).toBeLessThan(1.5);
    expect(worstCross).toBeLessThan(1.5);
    visual.dispose();
    material.dispose();
  });

  it('gestapelte Pisten: kein Höhenstapel, sondern je Ebene stärkerer polygonOffset (Ebenen wiederholen sich)', () => {
    const fixture = createFixtureState().pistes[0];
    if (!fixture) throw new Error('Fixture ohne Piste');
    const materials = Array.from({ length: PISTE_LAYERS + 1 }, (_, layer) => createPisteMaterial('lambert', layer));
    for (let layer = 0; layer < PISTE_LAYERS; layer++) {
      expect(materials[layer]!.polygonOffset).toBe(true);
      expect(materials[layer]!.polygonOffsetFactor).toBe(-(PISTE_OFFSET_BASE + layer));
      expect(materials[layer]!.polygonOffsetUnits).toBe(-(PISTE_OFFSET_BASE + layer));
    }
    expect(materials[PISTE_LAYERS]!.polygonOffsetUnits).toBe(materials[0]!.polygonOffsetUnits);
    // Schneematerial (mittel/hoch) behält den Versatz der Ebene.
    const snow = createPisteMaterial('standard', 2);
    expect(snow).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(snow.polygonOffsetUnits).toBe(-(PISTE_OFFSET_BASE + 2));
    snow.dispose();
    for (const material of materials) material.dispose();
  });
});
