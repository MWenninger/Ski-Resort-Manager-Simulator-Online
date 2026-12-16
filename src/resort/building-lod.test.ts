import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { qualityProfile } from '../app/settings';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createGarageResources, createGarageVisual } from './garage-render';
import { createHutResources, createHutVisual } from './hut-render';
import { BUILDING_DETAIL_HYSTERESIS, buildingDetailFor, buildingRadius, distanceToSphere } from './building-lod';

describe('Gebäude-Detailstufe', () => {
  it('wechselt an der Reichweite, nah bleibt mit Hysterese länger nah', () => {
    expect(buildingDetailFor(99, 100, 'far')).toBe('near');
    expect(buildingDetailFor(101, 100, 'far')).toBe('far');
    expect(buildingDetailFor(105, 100, 'near')).toBe('near');
    expect(buildingDetailFor(100 * BUILDING_DETAIL_HYSTERESIS + 1, 100, 'near')).toBe('far');
  });

  it('Abstand zur Hüllkugel ist 0 im Inneren', () => {
    expect(distanceToSphere({ x: 1, y: 1, z: 1 }, { x: 0, y: 0, z: 0 }, 5)).toBe(0);
    expect(distanceToSphere({ x: 10, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 4)).toBe(6);
    expect(buildingRadius(3, 4, 12)).toBeCloseTo(6.5);
  });

  it('Reichweiten wachsen mit der Grafikstufe', () => {
    const [low, medium, high] = [qualityProfile('low'), qualityProfile('medium'), qualityProfile('high')];
    expect(low.buildingNearRange).toBeGreaterThan(0);
    expect(medium.buildingNearRange).toBeGreaterThan(low.buildingNearRange);
    expect(high.buildingNearRange).toBeGreaterThan(medium.buildingNearRange);
  });

  it('Hütte: nah zwei Meshes, fern ein Kasten im Sammelmesh mit gemeinsamem Material und ohne Schatten', () => {
    const resources = createHutResources();
    const terrain = createFixtureTerrain();
    const hut = { id: 'h1', type: 'lodge' as const, level: 1, position: { x: 0, z: 0 }, rotation: 0 } as Parameters<typeof createHutVisual>[0];
    const visual = createHutVisual(hut, terrain, resources);
    const batch = resources.farBatch;
    const near = [...visual.group.children];
    expect(near).toHaveLength(2);
    expect(near.map((c) => c.visible)).toEqual([true, true]);
    batch.flush();
    expect(batch.mesh.visible).toBe(false);
    visual.setViewpoint(5000, 500, 5000);
    batch.flush();
    expect(batch.mesh.userData.noShadow).toBe(true);
    expect(near.some((c) => (c as THREE.Mesh).material === batch.mesh.material)).toBe(true);
    expect(batch.mesh.visible).toBe(true);
    expect(batch.activeCount).toBe(1);
    expect(near.every((c) => !c.visible)).toBe(true);
    visual.setViewpoint(5, 20, 5);
    batch.flush();
    expect(batch.mesh.visible).toBe(false);
    expect(near.every((c) => c.visible)).toBe(true);
    visual.dispose();
    resources.dispose();
  });

  it('Sammelmesh: viele ferne Hütten sind ein Mesh, Eckpunkte liegen in Weltlage, nur die fernen werden gezeichnet', () => {
    const resources = createHutResources();
    const terrain = createFixtureTerrain();
    const make = (id: string, x: number, z: number): ReturnType<typeof createHutVisual> =>
      createHutVisual({ id, type: 'lodge' as const, level: 1, position: { x, z }, rotation: 0.5 } as Parameters<typeof createHutVisual>[0], terrain, resources);
    const huts = [make('a', 0, 0), make('b', 100, 0), make('c', -100, 50)];
    const batch = resources.farBatch;
    for (const hut of huts) hut.setViewpoint(5000, 500, 5000);
    batch.flush();
    const perHut = resources.farFor('lodge', 1).geometry.getAttribute('position').count;
    expect(batch.activeCount).toBe(3);
    expect(batch.drawnVertices).toBe(3 * perHut);
    expect(batch.mesh.geometry.drawRange.count).toBe(3 * perHut);
    // Weltlage: der Kasten der Hütte bei x = 100 liegt um 100 m versetzt (Hüllkugel der Hütte als Maß).
    batch.mesh.geometry.computeBoundingBox();
    expect(batch.mesh.geometry.boundingBox!.max.x).toBeGreaterThan(100);
    expect(batch.mesh.geometry.boundingBox!.min.x).toBeLessThan(-100);
    // Eine Hütte kommt zurück in die Nahstufe, eine wird abgerissen.
    huts[0]!.setViewpoint(0, 20, 5);
    huts[1]!.dispose();
    batch.flush();
    expect(batch.activeCount).toBe(1);
    expect(batch.drawnVertices).toBe(perHut);
    huts[0]!.dispose();
    huts[2]!.dispose();
    batch.flush();
    expect(batch.mesh.visible).toBe(false);
    resources.dispose();
  });

  it('Garage: fern sind auch die Raupen-Gruppe und die Tore ausgeblendet', () => {
    const resources = createGarageResources();
    const terrain = createFixtureTerrain();
    const garage = { ...createFixtureState().garages[0], id: 'g1', position: { x: 0, z: 0 }, rotation: 0, cats: 2 } as Parameters<typeof createGarageVisual>[0];
    const visual = createGarageVisual(garage, terrain, resources);
    visual.update(garage);
    visual.setViewpoint(5000, 500, 5000);
    resources.farBatch.flush();
    expect(visual.group.children.filter((c) => c.visible)).toEqual([]);
    expect(resources.farBatch.activeCount).toBe(1);
    visual.dispose();
    resources.dispose();
  });
});
