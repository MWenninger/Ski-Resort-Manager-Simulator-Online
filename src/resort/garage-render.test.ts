// Die Garage wird in `resort` mit eigenen Maßen gezeichnet; die Rodung der Bäume (`terrain/trees.ts`) legt ihren Radius
// unabhängig fest. Dieser Test hält beide zusammen (wie `hut-models.test.ts` es für Hütten tut).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GARAGE_DEPTH, GARAGE_PIER, GARAGE_WIDTH, garageBayWidth } from '../core/building-dims';
import type { Garage } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { computeClearing, placeTrees, TreeIndex } from '../terrain/trees';
import { createGarageResources, createGarageVisual } from './garage-render';

const garage: Garage = { id: 'garage-1', name: 'Garage 1', position: { x: 100, z: 90 }, cats: 0, builtAt: 0 };

/** Rodungsradius der Garage, aus den Bäumen des Fixture-Geländes gemessen: zwischen dem weitesten gerodeten und dem nächsten stehenden Baum. */
function measuredClearingRadius(): { lo: number; hi: number } {
  const trees = placeTrees(createFixtureTerrain(), 7);
  const cleared = computeClearing(trees, new TreeIndex(trees), [], [], undefined, [], [garage]);
  let lo = 0;
  let hi = Infinity;
  for (let k = 0; k < trees.count; k++) {
    const d = Math.hypot((trees.x[k] ?? 0) - garage.position.x, (trees.z[k] ?? 0) - garage.position.z);
    if (cleared[k] === 1) lo = Math.max(lo, d);
    else hi = Math.min(hi, d);
  }
  return { lo, hi };
}

describe('Garage: Modell und Rodung', () => {
  it('Halle und Raupen vor den Toren liegen innerhalb des Rodungsradius, der nicht viel größer ist', () => {
    const resources = createGarageResources();
    const visual = createGarageVisual(garage, createFixtureTerrain(), resources);
    const scale = visual.group.scale.x;
    resources.hall.computeBoundingBox();
    const box = resources.hall.boundingBox as THREE.Box3;
    const hallReach = Math.max(Math.hypot(box.min.x, box.min.z), Math.hypot(box.max.x, box.min.z), Math.hypot(box.min.x, box.max.z), Math.hypot(box.max.x, box.max.z));
    // Raupen vor den vier Toren (äußerstes Tor, Front der Raupe): sie dürfen ebenfalls nicht in Bäumen stehen.
    resources.cat.computeBoundingBox();
    const cat = resources.cat.boundingBox as THREE.Box3;
    const outerBayX = GARAGE_WIDTH / 2 - GARAGE_PIER - garageBayWidth() / 2;
    const catReach = Math.hypot(outerBayX + cat.max.x, GARAGE_DEPTH / 2 + 3.3 + cat.max.z);
    const reach = Math.max(hallReach, catReach) * scale;
    const { lo, hi } = measuredClearingRadius();
    expect(lo).toBeGreaterThan(0);
    expect(Number.isFinite(hi)).toBe(true);
    // Der Radius R liegt zwischen lo und hi (Baumabstand ~ 1 m): die weiteste Ecke passt hinein, der Rand ist höchstens rund 5 m breit.
    expect(reach).toBeLessThanOrEqual(hi);
    expect(lo - reach).toBeLessThanOrEqual(5);
    visual.dispose();
    resources.dispose();
  });

  it('die Halle ist rund 22 × 10 m groß (Skala 1,0: der Entwurf ist die echte Größe)', () => {
    const resources = createGarageResources();
    const visual = createGarageVisual(garage, createFixtureTerrain(), resources);
    expect(visual.group.scale.x).toBeCloseTo(1, 9);
    resources.hall.computeBoundingBox();
    const size = (resources.hall.boundingBox as THREE.Box3).getSize(new THREE.Vector3());
    expect(size.x * visual.group.scale.x).toBeGreaterThan(21);
    expect(size.x * visual.group.scale.x).toBeLessThan(25);
    expect(size.z * visual.group.scale.z).toBeGreaterThan(9);
    expect(size.z * visual.group.scale.z).toBeLessThan(12);
    visual.dispose();
    resources.dispose();
  });

  it('alle Tore und Raupen sind zwei Meshes (Festes, Glas); je freiem Platz Tor und Glas, je belegtem offenes Tor, Raupe und Fenster; neu aufgebaut wird nur bei Änderung', () => {
    const resources = createGarageResources();
    const visual = createGarageVisual(garage, createFixtureTerrain(), resources);
    const bays = visual.group.children[2] as THREE.Group;
    expect(bays).toBeInstanceOf(THREE.Group);
    const vertices = (g: THREE.BufferGeometry): number => g.getAttribute('position').count;
    const part = (name: string): THREE.Mesh => bays.children.find((c) => c.name === name) as THREE.Mesh;
    visual.update({ ...garage, cats: 0 });
    expect(bays.children).toHaveLength(2);
    expect(vertices(part('garage-bays-solid').geometry)).toBe(4 * vertices(resources.doorClosed));
    expect(vertices(part('garage-bays-glass').geometry)).toBe(4 * vertices(resources.doorClosedGlass));
    visual.update({ ...garage, cats: 2 });
    expect(bays.children).toHaveLength(2);
    expect(vertices(part('garage-bays-solid').geometry)).toBe(2 * vertices(resources.doorClosed) + 2 * vertices(resources.doorOpen) + 2 * vertices(resources.cat));
    expect(vertices(part('garage-bays-glass').geometry)).toBe(2 * vertices(resources.doorClosedGlass) + 2 * vertices(resources.catGlass));
    const first = bays.children[0];
    visual.update({ ...garage, cats: 2 });
    expect(bays.children[0]).toBe(first);
    visual.update({ ...garage, cats: 4 });
    expect(vertices(part('garage-bays-solid').geometry)).toBe(4 * vertices(resources.doorOpen) + 4 * vertices(resources.cat));
    expect(vertices(part('garage-bays-glass').geometry)).toBe(4 * vertices(resources.catGlass));
    // Glas wirft keinen Schatten, Festes schon.
    expect(part('garage-bays-glass').userData.noShadow).toBe(true);
    expect(part('garage-bays-solid').castShadow).toBe(true);
    visual.dispose();
    resources.dispose();
  });
});
