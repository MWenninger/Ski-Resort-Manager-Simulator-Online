// Dreieckszahlen der Gebäude-, Lift-, Pisten-, Parkplatz- und Dorf-Modelle. Der Zeichen-Bausatz (render/building-kit,
// ribbon-geometry, surface-material) darf die Modelle nicht verändern; die Zahlen stammen vom Stand vor dem Umbau.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { LiftType } from '../core/state';
import { createGarageResources } from './garage-render';
import { createHotelResources } from './hotel-render';
import { createHutResources } from './hut-render';
import { createLiftResources, createLiftVisual } from './lift-render';
import { createParkingVisual } from './parking-render';
import { createPisteMaterial, createPisteVisual } from './piste-render';
import { VillageView } from './village-render';

/** Dreiecke einer Geometrie (indiziert oder nicht). */
function triangles(geometry: THREE.BufferGeometry | undefined): number {
  if (!geometry) return 0;
  return geometry.index ? geometry.index.count / 3 : geometry.getAttribute('position').count / 3;
}

function meshes(root: THREE.Object3D): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) found.push(o as THREE.Mesh);
  });
  return found;
}

describe('Dreieckszahlen der Modelle (vor und nach dem Zeichen-Bausatz gleich)', () => {
  it('Hütten: Berghütte in drei Stufen und Gipfelrestaurant (fest, leuchtend)', () => {
    const resources = createHutResources();
    const count = (type: 'lodge' | 'summit', level: number): number[] => resources.partsFor(type, level).map((p) => triangles(p.geometry));
    expect(count('lodge', 1)).toEqual([5172, 264]);
    expect(count('lodge', 2)).toEqual([6492, 360]);
    expect(count('lodge', 3)).toEqual([7824, 456]);
    expect(count('summit', 1)).toEqual([1588, 176]);
    resources.dispose();
  });

  it('Hotels: zwei bis sieben Stockwerke (fest, leuchtend)', () => {
    const resources = createHotelResources();
    const expected: Record<number, [number, number]> = { 2: [2252, 348], 3: [3152, 540], 4: [4052, 732], 5: [4952, 924], 6: [5852, 1116], 7: [6752, 1308] };
    for (const [floors, [solid, glow]] of Object.entries(expected)) {
      const parts = resources.parts(Number(floors));
      expect([triangles(parts.solid), triangles(parts.glow)], `Stockwerke ${floors}`).toEqual([solid, glow]);
    }
    resources.dispose();
  });

  it('Garage: Halle, Tore, Raupe', () => {
    const r = createGarageResources();
    expect(triangles(r.hall)).toBe(636);
    expect(triangles(r.hallGlass)).toBe(96);
    expect(triangles(r.doorClosed)).toBe(264);
    expect(triangles(r.doorClosedGlass)).toBe(60);
    expect(triangles(r.doorOpen)).toBe(48);
    expect(triangles(r.cat)).toBe(1208);
    expect(triangles(r.catGlass)).toBe(108);
    r.dispose();
  });

  it('Lifte: Fahrzeuge je Typ und die feste Geometrie mit Stationen, Stützen und Seil', () => {
    const resources = createLiftResources();
    const vehicles: Record<LiftType, [number, number]> = { drag: [384, 0], chair4: [1132, 0], chair6: [1228, 32], chair8: [1228, 32], gondola: [3176, 108] };
    // Sessellifte inzwischen je 156 Dreiecke weniger (Deck `CHAIR_DECK_DROP` tiefer, Treppe mit weniger Stufen).
    const staticTriangles: Record<LiftType, number> = { drag: 11664, chair4: 13160, chair6: 13460, chair8: 13808, gondola: 18480 };
    const terrain = createFixtureTerrain();
    const base = createFixtureState().lifts[0];
    if (!base) throw new Error('Fixture ohne Lift');
    for (const type of Object.keys(vehicles) as LiftType[]) {
      expect([triangles(resources.carrierGeometry[type]), triangles(resources.glassGeometry[type])], type).toEqual(vehicles[type]);
      const lift = type === 'gondola' ? { ...base, type, middle: { x: 0, z: 50 } } : { ...base, type };
      const visual = createLiftVisual(lift, terrain, resources);
      expect(triangles(meshes(visual.group)[0]?.geometry), `${type} fest`).toBe(staticTriangles[type]);
      visual.dispose();
    }
    resources.dispose();
  });

  it('Piste (Fixture) und Parkplatz mit Straße und Dorfzone', () => {
    const terrain = createFixtureTerrain();
    const piste = createFixtureState().pistes[0];
    if (!piste) throw new Error('Fixture ohne Piste');
    const material = createPisteMaterial();
    const visual = createPisteVisual(piste, terrain, material);
    expect(triangles(visual.mesh.geometry)).toBe(792);
    visual.dispose();
    material.dispose();

    const scene = new THREE.Group();
    const parking = createParkingVisual(scene, terrain);
    parking.update({ position: { x: 0, z: 400 }, capacity: 100 }, 150);
    const byName = new Map(meshes(scene).map((m) => [m.name, triangles(m.geometry)]));
    expect(byName.get('parking-surface')).toBe(60);
    expect(byName.get('parking-marking')).toBe(488);
    expect(byName.get('parking-decor')).toBe(2568);
    expect(byName.get('access-road')).toBe(302);
    expect(byName.get('parking-cars')).toBe(348);
    parking.dispose();

    const village = new THREE.Group();
    const view = new VillageView(village, terrain);
    view.update({ x0: -300, z0: 250, x1: 300, z1: 550 }, false);
    expect(triangles(meshes(village)[0]?.geometry)).toBe(900);
    view.dispose();
  });
});
