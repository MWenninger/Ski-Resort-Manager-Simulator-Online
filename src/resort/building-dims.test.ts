// Wächter: Die Entwurfsmaße in `core/building-dims.ts` (Quelle für Modelle und Hindernisse des Fahrmodus) stimmen mit den Grenzen
// der tatsächlich gebauten Modelle überein. Ohne WebGL: die Begrenzungsquader der Geometrien.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  CAT_BLADE_WIDTH,
  GARAGE_DEPTH,
  GARAGE_SCALE,
  GARAGE_WIDTH,
  HUT_SCALE,
  LODGE_DEPTH,
  LODGE_PORCH_EXTENT,
  LODGE_PORCH_EXTRA_WIDTH,
  LODGE_WIDTHS,
  SUMMIT_DEPTH,
  SUMMIT_TERRACE_BACK,
  SUMMIT_TERRACE_EXTRA_WIDTH,
  SUMMIT_TERRACE_FRONT,
  SUMMIT_WIDTH,
  garageBayWidth,
  lodgeWidth,
} from '../core/building-dims';
import { createFixtureTerrain } from '../core/testing/fixture';
import type { Garage, Hut } from '../core/state';
import { BUILDING_DISPLAY_SCALE, GARAGE_DISPLAY_SCALE } from '../rider/obstacle-tuning';
import { structureObstacles } from '../rider/obstacles';
import { createGarageResources, createGarageVisual, garageBayX } from './garage-render';
import { createHutResources, createHutVisual } from './hut-render';

function box(geometries: readonly THREE.BufferGeometry[]): THREE.Box3 {
  const b = new THREE.Box3();
  for (const g of geometries) {
    g.computeBoundingBox();
    if (g.boundingBox) b.union(g.boundingBox);
  }
  return b;
}

/** Das Rechteck (Grundriss) muss im Modell liegen und darf es höchstens um `slack` Meter je Seite unterschreiten (Dachüberstand, Schornsteine). */
function expectFootprintInside(model: THREE.Box3, footprint: { x0: number; x1: number; z0: number; z1: number }, slack: number, label: string): void {
  expect(model.min.x, `${label} x0`).toBeLessThanOrEqual(footprint.x0 + 1e-6);
  expect(model.max.x, `${label} x1`).toBeGreaterThanOrEqual(footprint.x1 - 1e-6);
  expect(model.min.z, `${label} z0`).toBeLessThanOrEqual(footprint.z0 + 1e-6);
  expect(model.max.z, `${label} z1`).toBeGreaterThanOrEqual(footprint.z1 - 1e-6);
  expect(footprint.x0 - model.min.x, `${label} Überstand links`).toBeLessThanOrEqual(slack);
  expect(model.max.x - footprint.x1, `${label} Überstand rechts`).toBeLessThanOrEqual(slack);
  expect(footprint.z0 - model.min.z, `${label} Überstand hinten`).toBeLessThanOrEqual(slack);
  expect(model.max.z - footprint.z1, `${label} Überstand vorn`).toBeLessThanOrEqual(slack);
}

describe('Gebäudemaße: eine Quelle, Modelle und Kollision stimmen überein', () => {
  const terrain = createFixtureTerrain();

  it('Skalen: Hütte und Garage haben die echte Größe, die Kollision nimmt dieselbe Skala', () => {
    expect(HUT_SCALE).toBe(1);
    expect(GARAGE_SCALE).toBe(1);
    expect(BUILDING_DISPLAY_SCALE).toBe(HUT_SCALE);
    expect(GARAGE_DISPLAY_SCALE).toBe(BUILDING_DISPLAY_SCALE);
    const hut: Hut = { id: 'h', type: 'lodge', level: 1, position: { x: 0, z: 0 }, builtAt: 0 };
    const visual = createHutVisual(hut, terrain, createHutResources());
    expect(visual.group.scale.x).toBe(BUILDING_DISPLAY_SCALE);
  });

  it('Berghütte: Haus samt Veranda liegt im Modell, Überstand nur Dach, Schild und Zubehör (höchstens 3 m)', () => {
    const resources = createHutResources();
    LODGE_WIDTHS.forEach((_, i) => {
      const level = i + 1;
      const model = box(resources.partsFor('lodge', level).map((p) => p.geometry));
      const w = lodgeWidth(level);
      // Haus samt Veranda: die Veranda ist `LODGE_PORCH_EXTRA_WIDTH` breiter als das Haus (Hindernis `hut:<id>:porch`).
      const pw = w + LODGE_PORCH_EXTRA_WIDTH;
      expectFootprintInside(model, { x0: -pw / 2, x1: pw / 2, z0: -LODGE_DEPTH / 2, z1: LODGE_DEPTH / 2 + LODGE_PORCH_EXTENT }, 3, `lodge:${level}`);
    });
    resources.dispose();
  });

  it('Gipfelrestaurant: Hauptbau liegt im Modell (Terrasse nach vorn)', () => {
    const resources = createHutResources();
    const model = box(resources.partsFor('summit', 1).map((p) => p.geometry));
    expectFootprintInside(model, { x0: -SUMMIT_WIDTH / 2, x1: SUMMIT_WIDTH / 2, z0: -SUMMIT_DEPTH / 2, z1: SUMMIT_DEPTH / 2 }, 3.5, 'summit');
    // Die Terrasse (Betonplatte, breiter als der Bau, nach vorn bis `SUMMIT_TERRACE_FRONT`) liegt im Modell (Hindernis `hut:<id>:terrace`).
    const tw = SUMMIT_WIDTH + SUMMIT_TERRACE_EXTRA_WIDTH;
    expect(model.min.x).toBeLessThanOrEqual(-tw / 2 + 1e-6);
    expect(model.max.x).toBeGreaterThanOrEqual(tw / 2 - 1e-6);
    expect(model.max.z).toBeGreaterThanOrEqual(SUMMIT_DEPTH / 2 + SUMMIT_TERRACE_FRONT - 1e-6);
    // Vorn endet das Modell nicht weiter als Dach (2,4 m) bzw. Terrasse (2,8 m) vor dem Bau: höchstens 0,5 m mehr als die Terrasse.
    expect(model.max.z - (SUMMIT_DEPTH / 2 + SUMMIT_TERRACE_FRONT)).toBeLessThanOrEqual(0.5);
    resources.dispose();
  });

  it('Garage: Halle ist so breit und tief wie das Maß (Dach, Sockel höchstens 0,5 m mehr)', () => {
    const resources = createGarageResources();
    const model = box([resources.hall, resources.hallGlass]);
    expectFootprintInside(model, { x0: -GARAGE_WIDTH / 2, x1: GARAGE_WIDTH / 2, z0: -GARAGE_DEPTH / 2, z1: GARAGE_DEPTH / 2 }, 0.5, 'garage');
    resources.dispose();
  });

  it('Garage: Tore lassen die Pistenraupe mit Räumschild hinaus (Schild 3,7 m, Tor mindestens 0,3 m breiter)', () => {
    const resources = createGarageResources();
    resources.cat.computeBoundingBox();
    const cat = resources.cat.boundingBox as THREE.Box3;
    // Das Schild ist das breiteste Teil der Raupe.
    expect(cat.max.x - cat.min.x).toBeCloseTo(CAT_BLADE_WIDTH, 6);
    expect(garageBayWidth()).toBeGreaterThanOrEqual(CAT_BLADE_WIDTH + 0.3);
    // Zwei Raupen nebeneinander (Torabstand) berühren sich nicht.
    // (Inzwischen sind alle Tore und Raupen ein Mesh; die Stellplatz-Mitten liefert dieselbe Funktion, nach der es gebaut wird.)
    const catXs = [0, 1, 2, 3].map((i) => garageBayX(i));
    for (let i = 1; i < catXs.length; i++) expect((catXs[i] ?? 0) - (catXs[i - 1] ?? 0)).toBeGreaterThan(CAT_BLADE_WIDTH);
    // Das zusammengesetzte Festteil reicht bei vier Raupen über alle vier Stellplätze.
    const garage: Garage = { id: 'g', name: 'G', position: { x: 0, z: 0 }, cats: 4, builtAt: 0 };
    const visual = createGarageVisual(garage, terrain, resources);
    visual.update(garage);
    const solid = (visual.group.children[2] as THREE.Group).children.find((c) => c.name === 'garage-bays-solid') as THREE.Mesh;
    solid.geometry.computeBoundingBox();
    const bounds = solid.geometry.boundingBox as THREE.Box3;
    expect(bounds.min.x).toBeLessThan(garageBayX(0));
    expect(bounds.max.x).toBeGreaterThan(garageBayX(3));
    visual.dispose();
    resources.dispose();
  });

  it('Hindernisse des Fahrmodus entsprechen den Maßen (Hütte, Gipfelrestaurant, Garage; gedreht und ungedreht gleiche Ausdehnung)', () => {
    const huts: Hut[] = [
      { id: 'l1', type: 'lodge', level: 1, position: { x: 0, z: 0 }, builtAt: 0 },
      { id: 'l3', type: 'lodge', level: 3, position: { x: 100, z: 0 }, builtAt: 0 },
      { id: 's', type: 'summit', level: 1, position: { x: 200, z: 0 }, builtAt: 0 },
    ];
    const garages: Garage[] = [{ id: 'g', name: 'G', position: { x: 300, z: 0 }, cats: 0, builtAt: 0 }];
    const rects = structureObstacles({ lifts: [], huts, garages, hotels: [] }, terrain);
    const rect = (tag: string): { hu: number; hv: number; x: number; z: number } => {
      const found = rects.find((o) => o.tag === tag);
      if (!found || found.kind !== 'rect') throw new Error(`Rechteck ${tag} fehlt`);
      return found;
    };
    expect(rect('hut:l1').hu).toBeCloseTo(lodgeWidth(1) / 2, 9);
    expect(rect('hut:l3').hu).toBeCloseTo(lodgeWidth(3) / 2, 9);
    expect(rect('hut:l1').hv).toBeCloseTo(LODGE_DEPTH / 2, 9);
    expect(rect('hut:l1').z).toBeCloseTo(0, 9);
    // Veranda: breiter als das Haus, schließt vorn (+z) an der Hauswand an.
    expect(rect('hut:l1:porch').hu).toBeCloseTo((lodgeWidth(1) + LODGE_PORCH_EXTRA_WIDTH) / 2, 9);
    expect(rect('hut:l3:porch').hu).toBeCloseTo((lodgeWidth(3) + LODGE_PORCH_EXTRA_WIDTH) / 2, 9);
    expect(rect('hut:l1:porch').hv).toBeCloseTo(LODGE_PORCH_EXTENT / 2, 9);
    expect(rect('hut:l1:porch').z).toBeCloseTo(LODGE_DEPTH / 2 + LODGE_PORCH_EXTENT / 2, 9);
    expect(rect('hut:s').hu).toBeCloseTo(SUMMIT_WIDTH / 2, 9);
    expect(rect('hut:s').hv).toBeCloseTo(SUMMIT_DEPTH / 2, 9);
    // Terrasse des Gipfelrestaurants: von `hd − SUMMIT_TERRACE_BACK` bis `hd + SUMMIT_TERRACE_FRONT`, breiter als der Bau.
    expect(rect('hut:s:terrace').hu).toBeCloseTo((SUMMIT_WIDTH + SUMMIT_TERRACE_EXTRA_WIDTH) / 2, 9);
    expect(rect('hut:s:terrace').z - rect('hut:s:terrace').hv).toBeCloseTo(SUMMIT_DEPTH / 2 - SUMMIT_TERRACE_BACK, 9);
    expect(rect('hut:s:terrace').z + rect('hut:s:terrace').hv).toBeCloseTo(SUMMIT_DEPTH / 2 + SUMMIT_TERRACE_FRONT, 9);
    expect(rect('garage:g').hu).toBeCloseTo(GARAGE_WIDTH / 2, 9);
    expect(rect('garage:g').hv).toBeCloseTo(GARAGE_DEPTH / 2, 9);
  });
});
