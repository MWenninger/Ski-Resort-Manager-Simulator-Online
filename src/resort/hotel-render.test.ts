// Darstellung der Hotels und der Dorfzone, ohne Bildschirm: Geometrie, Stockwerke, Beschriftung.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { HOTEL_BED_STEP, HOTEL_DEPTH, HOTEL_MAX_BEDS, HOTEL_MAX_UPGRADES, HOTEL_START_BEDS, HOTEL_WIDTH, hotelFloors, villageZone } from '../core/hotel';
import type { Hotel } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { createHotelResources, createHotelVisual, HOTEL_SCALE } from './hotel-render';
import { hotelLabelText } from './hotel-label';
import { VillageView } from './village-render';

const hotel: Hotel = { id: 'hotel-1', name: 'Hotel 1', position: { x: -100, z: 300 }, beds: HOTEL_START_BEDS, builtAt: 0 };

function height(geometry: THREE.BufferGeometry): number {
  geometry.computeBoundingBox();
  return geometry.boundingBox ? geometry.boundingBox.max.y : 0;
}

describe('Hotel-Modell', () => {
  it('je Ausbaustufe wird das Modell höher (im Spiel 2, 4 und 6 Stockwerke), die Fenster leuchten', () => {
    const resources = createHotelResources();
    const floors = Array.from({ length: HOTEL_MAX_UPGRADES + 1 }, (_, stage) => hotelFloors({ beds: HOTEL_START_BEDS + stage * HOTEL_BED_STEP }));
    expect(floors).toEqual([2, 4, 6]);
    const heights = floors.map((count) => height(resources.parts(count).solid));
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThan((heights[i - 1] ?? 0) + 4);
    expect(resources.parts(2).glow.getAttribute('position').count).toBeGreaterThan(0);
    // gleiche Stockwerkzahl: dieselbe Geometrie (Zwischenspeicher)
    expect(resources.parts(4)).toBe(resources.parts(4));
    resources.dispose();
  });

  it('Grundriss im Spiel nahe an HOTEL_WIDTH × HOTEL_DEPTH (Rodung und Abstandsregeln rechnen damit); der Ausbau tauscht nur die Geometrie', () => {
    const resources = createHotelResources();
    const visual = createHotelVisual(hotel, createFixtureTerrain(), resources);
    const body = visual.group.children[0] as THREE.Mesh;
    body.geometry.computeBoundingBox();
    const box = body.geometry.boundingBox as THREE.Box3;
    // Das Modell hat Vorbau und Terrasse, es ist etwas größer als der Grundriss der Regeln (höchstens 25 % in der Breite, 40 % in der Tiefe).
    const width = (box.max.x - box.min.x) * HOTEL_SCALE;
    const depth = (box.max.z - box.min.z) * HOTEL_SCALE;
    expect(width).toBeGreaterThanOrEqual(HOTEL_WIDTH);
    expect(width).toBeLessThanOrEqual(HOTEL_WIDTH * 1.25);
    expect(depth).toBeGreaterThanOrEqual(HOTEL_DEPTH);
    expect(depth).toBeLessThanOrEqual(HOTEL_DEPTH * 1.4);
    const first = body.geometry;
    visual.update(hotel);
    expect(body.geometry).toBe(first);
    visual.update({ beds: HOTEL_MAX_BEDS });
    expect(body.geometry).not.toBe(first);
    expect(height(body.geometry)).toBeGreaterThan(height(first));
    visual.dispose();
    resources.dispose();
  });
});

describe('Beschriftung und Dorfzone', () => {
  it('Label „Hotels belegt/Betten“', () => {
    const guests = [{ hotelId: 'hotel-1' }, { hotelId: 'hotel-1' }, {}];
    expect(hotelLabelText([hotel, { id: 'hotel-2', beds: HOTEL_START_BEDS + HOTEL_BED_STEP }], guests)).toBe(`Hotels 2/${2 * HOTEL_START_BEDS + HOTEL_BED_STEP}`);
  });

  it('die Markierung folgt dem Gelände und passt zur Zone', () => {
    const scene = new THREE.Group();
    const view = new VillageView(scene, createFixtureTerrain());
    const zone = villageZone({ x: 400, z: 300 });
    view.update(zone, false);
    expect(scene.children).toHaveLength(2);
    const ground = scene.children[0] as THREE.Mesh;
    ground.geometry.computeBoundingBox();
    const box = ground.geometry.boundingBox as THREE.Box3;
    expect(box.min.x).toBeCloseTo(zone.x0, 3);
    expect(box.max.x).toBeCloseTo(zone.x1, 3);
    expect(box.min.z).toBeCloseTo(zone.z0, 3);
    expect(box.max.z).toBeCloseTo(zone.z1, 3);
    view.update(zone, true);
    expect((ground.material as THREE.MeshBasicMaterial).opacity).toBeGreaterThan(0.2);
    view.update(null, false);
    expect(scene.children).toHaveLength(0);
    view.dispose();
  });
});
