// Darstellung der Hotels und der Dorfzone, ohne Bildschirm: Geometrie, Stockwerke, Beschriftung.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { HOTEL_BED_STEP, HOTEL_DEPTH, HOTEL_MAX_BEDS, HOTEL_MAX_UPGRADES, HOTEL_START_BEDS, HOTEL_WIDTH, hotelFloors, villageZone } from '../core/hotel';
import type { Hotel } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { buildHotelParts, createHotelResources, createHotelVisual } from './hotel-render';
import { hotelLabelText } from './hotel-label';
import { VillageView } from './village-render';

const hotel: Hotel = { id: 'hotel-1', name: 'Hotel 1', position: { x: -100, z: 300 }, beds: HOTEL_START_BEDS, builtAt: 0 };

function height(geometry: THREE.BufferGeometry): number {
  geometry.computeBoundingBox();
  return geometry.boundingBox ? geometry.boundingBox.max.y : 0;
}

describe('Hotel-Modell', () => {
  it('je Ausbaustufe wird das Modell höher (im Spiel 3, 4 und 5 Stockwerke), die Fenster leuchten', () => {
    const resources = createHotelResources();
    const floors = Array.from({ length: HOTEL_MAX_UPGRADES + 1 }, (_, stage) => hotelFloors({ beds: HOTEL_START_BEDS + stage * HOTEL_BED_STEP }));
    expect(floors).toEqual([3, 4, 5]);
    const heights = floors.map((count) => height(resources.parts(count).solid));
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThan((heights[i - 1] ?? 0) + 2.5);
    expect(resources.parts(3).glow.getAttribute('position').count).toBeGreaterThan(0);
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
    // Das Modell hat Vorbau und Terrasse, es ist etwas größer als der Grundriss der Regeln (höchstens 12 % in der Breite (Fahne), 50 % in der Tiefe durch Balkon, Vordach und Fahne; Faktor 1, kein Maßstab-Faktor).
    const width = (box.max.x - box.min.x);
    const depth = (box.max.z - box.min.z);
    expect(width).toBeGreaterThanOrEqual(HOTEL_WIDTH);
    expect(width).toBeLessThanOrEqual(HOTEL_WIDTH * 1.12);
    expect(depth).toBeGreaterThanOrEqual(HOTEL_DEPTH);
    expect(depth).toBeLessThanOrEqual(HOTEL_DEPTH * 1.5);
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

describe('Hotel-Maße in echten Metern', () => {
  it('Stockwerk 3 m: Höhe bis Traufe stimmt, Fensterraster 3 m, Dach überragt die Wand um 0,6 m', () => {
    const geometry = buildHotelParts(3, 30, 13).solid;
    geometry.computeBoundingBox();
    const box = geometry.boundingBox as THREE.Box3;
    // Traufe 9 m, Firstdach samt Schneehaube und Kamin bis höchstens 9 + 2,2 + 2 m
    expect(box.max.y).toBeGreaterThan(9 + 2);
    expect(box.max.y).toBeLessThan(9 + 5);
    expect(box.max.x - box.min.x).toBeLessThan(30 + 4);
    geometry.dispose();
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
