// W1L-c: Dreiecke der Parkplatz-Autos je Stufe und je Kameraabstand (Darstellung ohne Renderer).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GUESTS_PER_CAR, PARKING_MAX_CAPACITY, createParking } from '../core/parking';
import { createFixtureTerrain } from '../core/testing/fixture';
import { createParkingVisual } from './parking-render';

/** Dreiecke je Instanz. */
function perInstance(mesh: THREE.InstancedMesh): number {
  const g = mesh.geometry;
  return g.index ? g.index.count / 3 : g.getAttribute('position').count / 3;
}

/** Dreiecke der Autos, die im Bild gezeichnet würden (sichtbar, Anzahl der Instanzen; ohne Sichtkegel). */
function drawnCarTriangles(root: THREE.Object3D): { near: number; far: number } {
  const out = { near: 0, far: 0 };
  root.traverse((o) => {
    const mesh = o as THREE.InstancedMesh;
    if (!mesh.isInstancedMesh || !mesh.visible) return;
    if (mesh.name === 'parking-cars') out.near += perInstance(mesh) * mesh.count;
    if (mesh.name === 'parking-cars-far') out.far += perInstance(mesh) * mesh.count;
  });
  return out;
}

function setup(capacity: number) {
  const parent = new THREE.Group();
  const visual = createParkingVisual(parent, createFixtureTerrain());
  const parking = { ...createParking({ x: 0, z: 400 }), capacity };
  visual.update(parking, capacity * GUESTS_PER_CAR);
  return { parent, visual };
}

describe('Parkplatz-Autos: Stufen (W1L-c)', () => {
  it('Dreiecke je Auto: nah das volle Modell, fern ein Quader mit 12 Dreiecken und gleichen Außenmaßen', () => {
    const { parent, visual } = setup(100);
    const near = parent.getObjectByName('parking-cars') as THREE.InstancedMesh;
    const far = parent.getObjectByName('parking-cars-far') as THREE.InstancedMesh;
    expect(perInstance(near)).toBe(348);
    expect(perInstance(far)).toBe(12);
    near.geometry.computeBoundingBox();
    far.geometry.computeBoundingBox();
    const size = (g: THREE.BufferGeometry): THREE.Vector3 => g.boundingBox?.getSize(new THREE.Vector3()) ?? new THREE.Vector3();
    expect(size(far.geometry).x).toBeCloseTo(size(near.geometry).x, 2);
    expect(size(far.geometry).z).toBeCloseTo(size(near.geometry).z, 2);
    expect(size(far.geometry).y).toBeCloseTo(size(near.geometry).y, 2);
    visual.dispose();
  });

  it('ohne Kamerastandort und weit weg: alle Autos als Quader, höchstens 50.000 Dreiecke bei 2.000 Autos', () => {
    const { parent, visual } = setup(PARKING_MAX_CAPACITY);
    expect(drawnCarTriangles(parent)).toEqual({ near: 0, far: 2000 * 12 });
    visual.setViewpoint(0, 600, 4000);
    expect(drawnCarTriangles(parent)).toEqual({ near: 0, far: 2000 * 12 });
    visual.dispose();
  });

  it('Kamera am Parkplatz: nahe Zellen zeigen das volle Modell, ferne den Quader; Summe der Autos bleibt gleich', () => {
    const { parent, visual } = setup(PARKING_MAX_CAPACITY);
    // Am Rand der Fläche: die vordersten Blöcke sind nah, die hinteren (bis ~420 m tief) liegen weiter weg als die Reichweite.
    visual.setViewpoint(0, 30, 330);
    const t = drawnCarTriangles(parent);
    expect(t.near).toBeGreaterThan(0);
    expect(t.far).toBeGreaterThan(0);
    expect(t.near / 348 + t.far / 12).toBe(2000);
    visual.dispose();
  });

  it('Autos folgen den Gästen: weniger Gäste, weniger Autos, in beiden Stufen', () => {
    const { parent, visual } = setup(300);
    visual.setViewpoint(0, 20, 400);
    const all = drawnCarTriangles(parent);
    visual.update({ ...createParking({ x: 0, z: 400 }), capacity: 300 }, 3 * GUESTS_PER_CAR);
    const few = drawnCarTriangles(parent);
    expect(few.near / 348 + few.far / 12).toBe(3);
    expect(all.near / 348 + all.far / 12).toBe(300);
    visual.dispose();
  });

  it('ferne Quader werfen nie Schatten (auch die nahen Autos werfen wie bisher keine, Entscheidung W1L-c)', () => {
    const { parent, visual } = setup(300);
    parent.traverse((o) => {
      if (o.name === 'parking-cars-far') expect(o.castShadow).toBe(false);
    });
    visual.dispose();
  });

  it('jede Zelle hat für das volle Modell eine feste Begrenzungskugel (Culling je Zelle), die Quader sind ein einziges Sammelmesh', () => {
    const { parent, visual } = setup(300);
    let cells = 0;
    let far = 0;
    parent.traverse((o) => {
      const mesh = o as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh) return;
      if (mesh.name === 'parking-cars') {
        cells++;
        expect(mesh.frustumCulled).toBe(true);
        expect(mesh.boundingSphere).not.toBeNull();
        expect(mesh.boundingSphere?.radius).toBeLessThan(60);
      }
      if (mesh.name === 'parking-cars-far') {
        far++;
        expect(mesh.boundingSphere).not.toBeNull();
      }
    });
    expect(cells).toBe(3);
    expect(far).toBe(1);
    visual.dispose();
    expect(parent.getObjectByName('parking-cars')).toBeUndefined();
    expect(parent.getObjectByName('parking-cars-far')).toBeUndefined();
  });

  it('Sammelmesh der Quader: Matrizen und Farben stammen aus den fernen Zellen, auch nach Stufenwechsel und Belegungsänderung', () => {
    const { parent, visual } = setup(300);
    const far = parent.getObjectByName('parking-cars-far') as THREE.InstancedMesh;
    expect(far.count).toBe(300);
    const first = new THREE.Matrix4().fromArray(far.instanceMatrix.array as Float32Array, 0);
    const near: THREE.InstancedMesh[] = [];
    parent.traverse((o) => {
      if (o.name === 'parking-cars') near.push(o as THREE.InstancedMesh);
    });
    const expected = new THREE.Matrix4();
    near[0]!.getMatrixAt(0, expected);
    expect(first.equals(expected)).toBe(true);
    // Erste Zelle nah: das Sammelmesh enthält danach nur noch die übrigen Zellen, die erste Instanz gehört zur zweiten Zelle.
    visual.setViewpoint(0, 20, 400);
    const nearCells = near.filter((m) => m.visible).length;
    expect(nearCells).toBeGreaterThan(0);
    expect(far.count + near.filter((m) => m.visible).reduce((sum, m) => sum + m.count, 0)).toBe(300);
    // Weniger Gäste: das Sammelmesh bekommt nur die belegten Plätze der fernen Zellen.
    visual.update({ ...createParking({ x: 0, z: 400 }), capacity: 300 }, 3 * GUESTS_PER_CAR);
    expect(far.count + near.filter((m) => m.visible).reduce((sum, m) => sum + m.count, 0)).toBe(3);
    visual.dispose();
  });
});
