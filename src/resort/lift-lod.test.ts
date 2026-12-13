// W1L-b: Detailstufen der Lifte. Stufenwahl (rein), Abschnitte der Stützen, Dreiecke je Stufe und das Umverteilen der Fahrzeuge
// auf die Stufen (gleiche Lage und Farbe, nur die Geometrie wird einfacher; nur die nahe Stufe wirft Schatten).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITIES, qualityProfile } from '../app/settings';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { LiftType } from '../core/state';
import { PartBuilder } from '../render/parts-render';
import { liftDetail, PYLON_SECTION_MAX, PYLON_SECTION_SPAN, pylonSections } from './lift-lod';
import { createLiftResources, createLiftVisual, type VehicleView } from './lift-render';
import { addPylon } from './pylon-render';

function triangles(geometry: THREE.BufferGeometry | undefined): number {
  if (!geometry) return 0;
  return geometry.index ? geometry.index.count / 3 : geometry.getAttribute('position').count / 3;
}

const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];

describe('Stufenwahl', () => {
  it('nah bis vor `near`, mittel bis vor `mid`, dahinter fern; ohne Reichweiten immer nah', () => {
    const ranges = { near: 250, mid: 1200 };
    expect(liftDetail(0, ranges)).toBe('near');
    expect(liftDetail(249.9, ranges)).toBe('near');
    expect(liftDetail(250, ranges)).toBe('mid');
    expect(liftDetail(1199, ranges)).toBe('mid');
    expect(liftDetail(1200, ranges)).toBe('far');
    expect(liftDetail(Infinity, ranges)).toBe('far');
    expect(liftDetail(5000, undefined)).toBe('near');
    expect(liftDetail(Number.NaN, ranges)).toBe('near');
  });

  it('Qualitätsprofile: nah < mittel, und sitzende Gäste-Figuren (bis guestFigureRange) sitzen nie auf einem fernen Quader', () => {
    for (const quality of QUALITIES) {
      const profile = qualityProfile(quality);
      expect(profile.liftNearRange, quality).toBeGreaterThan(0);
      expect(profile.liftMidRange, quality).toBeGreaterThan(profile.liftNearRange);
      expect(profile.liftMidRange, quality).toBeGreaterThanOrEqual(profile.guestFigureRange);
    }
  });
});

describe('Abschnitte der Stützen', () => {
  it('höchstens PYLON_SECTION_MAX Stützen und PYLON_SECTION_SPAN Meter je Abschnitt, Reihenfolge bleibt', () => {
    const points = Array.from({ length: 10 }, (_, i) => ({ x: 0, z: i * 125 }));
    const sections = pylonSections(points);
    expect(sections.flat()).toEqual(points.map((_, i) => i));
    for (const section of sections) {
      expect(section.length).toBeLessThanOrEqual(PYLON_SECTION_MAX);
      const first = points[section[0] ?? 0];
      const last = points[section[section.length - 1] ?? 0];
      if (first && last) expect(Math.hypot(last.x - first.x, last.z - first.z)).toBeLessThanOrEqual(PYLON_SECTION_SPAN);
    }
    // 125 m Abstand: drei Stützen spannen 250 m (≤ 260), die vierte beginnt einen neuen Abschnitt.
    expect(sections.map((s) => s.length)).toEqual([3, 3, 3, 1]);
    expect(pylonSections(Array.from({ length: 4 }, (_, i) => ({ x: i * 200, z: 0 }))).map((s) => s.length)).toEqual([2, 2]);
    expect(pylonSections([])).toEqual([]);
  });
});

describe('Dreiecke je Stufe', () => {
  it('Fahrzeuge: nah unverändert, mittel und fern einfache Kästen (Schlepplift fern weggelassen)', () => {
    const resources = createLiftResources();
    const near: Record<LiftType, number> = { drag: 164, chair4: 384, chair6: 592, chair8: 592, gondola: 668 };
    const mid: Record<LiftType, number> = { drag: 24, chair4: 56, chair6: 56, chair8: 56, gondola: 40 };
    const far: Record<LiftType, number> = { drag: 0, chair4: 24, chair6: 24, chair8: 24, gondola: 12 };
    for (const type of TYPES) {
      expect(triangles(resources.carrierGeometry[type]), type).toBe(near[type]);
      expect(triangles(resources.carrierLodGeometry.mid[type]), type).toBe(mid[type]);
      expect(triangles(resources.carrierLodGeometry.far[type]), type).toBe(far[type]);
    }
    expect(resources.carrierLodGeometry.far.drag).toBeUndefined();
    resources.dispose();
  });

  it('Stütze: nah volles Modell, mittel 72, fern 28 Dreiecke; die vereinfachten bleiben im Umriss der vollen', () => {
    const build = (detail: 'near' | 'mid' | 'far'): THREE.BufferGeometry => {
      const parts = new PartBuilder();
      addPylon(parts, { x: 10, z: 20 }, { x: 0, z: 1 }, 100, 112, { thickness: 0.8, cableOffset: 2.5 }, detail);
      return parts.build();
    };
    const full = build('near');
    const simple = build('mid');
    const column = build('far');
    expect(triangles(full)).toBeGreaterThan(1000);
    expect(triangles(simple)).toBe(72);
    expect(triangles(column)).toBe(28);
    full.computeBoundingBox();
    const outline = (full.boundingBox as THREE.Box3).clone().expandByScalar(0.05);
    for (const geometry of [simple, column]) {
      geometry.computeBoundingBox();
      expect(outline.containsBox(geometry.boundingBox as THREE.Box3)).toBe(true);
      geometry.dispose();
    }
    full.dispose();
  });
});

describe('Fahrzeuge und Stützen nach Kameraabstand', () => {
  const terrain = createFixtureTerrain();
  const base = createFixtureState().lifts[0];
  if (!base) throw new Error('Fixture ohne Lift');

  const instanced = (group: THREE.Group, name: string): THREE.InstancedMesh | undefined =>
    group.children.find((c) => c.name === name) as THREE.InstancedMesh | undefined;
  const viewAt = (position: THREE.Vector3): VehicleView => ({ cameraPosition: position, projectionScaleY: 2, viewportHeightPx: 900, detail: { near: 250, mid: 1200 } });

  it('ohne Reichweiten alle Fahrzeuge und Stützen nah; mit Kamera verteilt, gleiche Lage, Farbe folgt dem Fahrzeug', () => {
    const resources = createLiftResources();
    const lift = { ...base, type: 'chair6' as const };
    const visual = createLiftVisual(lift, terrain, resources);
    const nearMesh = instanced(visual.group, 'carriers-near');
    const midMesh = instanced(visual.group, 'carriers-mid');
    const farMesh = instanced(visual.group, 'carriers-far');
    if (!nearMesh || !midMesh || !farMesh) throw new Error('Stufen fehlen');
    const total = nearMesh.count;
    expect(total).toBeGreaterThan(10);
    expect(midMesh.visible || farMesh.visible).toBe(false);

    // Kamera ohne Stufen: alle nah, Matrizen merken (Position je Fahrzeug).
    const camera = new THREE.Vector3(base.bottom.x + 100, terrain.heightAt(base.bottom.x, base.bottom.z) + 20, base.bottom.z);
    visual.update(500, { ...viewAt(camera), detail: undefined });
    expect(nearMesh.count).toBe(total);
    const positions = new Set<string>();
    const matrix = new THREE.Matrix4();
    const at = new THREE.Vector3();
    const key = (m: THREE.InstancedMesh, i: number): string => {
      m.getMatrixAt(i, matrix);
      at.setFromMatrixPosition(matrix);
      return `${at.x.toFixed(4)},${at.y.toFixed(4)},${at.z.toFixed(4)}`;
    };
    const colors = new Map<string, string>();
    const color = new THREE.Color();
    for (let i = 0; i < nearMesh.count; i++) {
      positions.add(key(nearMesh, i));
      nearMesh.getColorAt(i, color);
      colors.set(key(nearMesh, i), color.getHexString());
    }

    // Mit Stufen: dieselben Fahrzeuge, verteilt auf die Stufen, jedes an derselben Stelle mit derselben Farbe.
    visual.update(500, viewAt(camera));
    expect(nearMesh.count + midMesh.count + farMesh.count).toBe(total);
    expect(nearMesh.count).toBeGreaterThan(0);
    expect(midMesh.count).toBeGreaterThan(0);
    for (const mesh of [nearMesh, midMesh, farMesh]) {
      expect(mesh.visible).toBe(mesh.count > 0);
      for (let i = 0; i < mesh.count; i++) {
        const k = key(mesh, i);
        expect(positions.has(k), `${mesh.name} ${k}`).toBe(true);
        mesh.getColorAt(i, color);
        expect(color.getHexString(), `${mesh.name} Farbe`).toBe(colors.get(k));
        // Stufe passt zum Abstand.
        mesh.getMatrixAt(i, matrix);
        at.setFromMatrixPosition(matrix);
        expect(liftDetail(at.distanceTo(camera), { near: 250, mid: 1200 })).toBe(mesh.name.replace('carriers-', ''));
      }
    }
    // Glas der Hauben folgt den nahen Sesseln; mittel und fern ohne Glas.
    expect(instanced(visual.group, 'carrier-glass-near')?.count).toBe(nearMesh.count);
    expect(instanced(visual.group, 'carrier-glass-mid')).toBeUndefined();
    expect(instanced(visual.group, 'carrier-glass-far')).toBeUndefined();

    // Ganz weit weg: alles fern, auch die Stützen.
    const far = new THREE.Vector3(5000, 3000, 5000);
    visual.update(500, viewAt(far));
    expect(farMesh.count).toBe(total);
    const visiblePylons = visual.group.children.filter((c) => c.name.startsWith('pylons-') && c.visible).map((c) => c.name);
    expect(visiblePylons.length).toBeGreaterThan(0);
    expect(new Set(visiblePylons)).toEqual(new Set(['pylons-far']));
    visual.dispose();
    resources.dispose();
  });

  it('nur die nahe Stufe wirft Schatten (Seile, Glas und Stationsglas nie); Begrenzungskugel umfasst alle Fahrzeuge (Frustum-Culling an)', () => {
    const resources = createLiftResources();
    for (const type of TYPES) {
      const lift = type === 'gondola' ? { ...base, type, middle: { x: 0, z: 50 } } : { ...base, type };
      const visual = createLiftVisual(lift, terrain, resources);
      for (const child of visual.group.children) {
        // Seile und Glas werfen nie Schatten, Stationen (Name leer, erstes Kind) und nahe Fahrzeuge/Stützen schon.
        const glass = (child as THREE.Mesh).material === resources.glassMaterial;
        const simplified = /-(mid|far)$/.test(child.name) || child.name === 'cables' || glass;
        expect(child.userData.noShadow === true, `${type} ${child.name}`).toBe(simplified);
      }
      const near = instanced(visual.group, 'carriers-near');
      if (!near) throw new Error('nahe Stufe fehlt');
      expect(near.frustumCulled).toBe(true);
      const sphere = near.boundingSphere;
      if (!sphere) throw new Error('Begrenzungskugel fehlt');
      // Kamera weit weg: Fahrzeuge mit größter Vergrößerung; jede Instanz liegt samt Fahrzeug in der Kugel.
      for (let t = 0; t < 2000; t += 97) {
        visual.update(t, { cameraPosition: new THREE.Vector3(0, 400, 3000), projectionScaleY: 2, viewportHeightPx: 900 });
        const matrix = new THREE.Matrix4();
        const box = new THREE.Box3();
        near.geometry.computeBoundingBox();
        for (let i = 0; i < near.count; i++) {
          near.getMatrixAt(i, matrix);
          box.copy(near.geometry.boundingBox as THREE.Box3).applyMatrix4(matrix);
          expect(sphere.containsPoint(box.min) && sphere.containsPoint(box.max), `${type} Fahrzeug ${i}`).toBe(true);
        }
      }
      visual.dispose();
    }
    resources.dispose();
  });
});
