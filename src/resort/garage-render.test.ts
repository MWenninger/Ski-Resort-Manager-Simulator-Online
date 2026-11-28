// Die Garage wird in `resort` mit eigenen Maßen gezeichnet; die Rodung der Bäume (`terrain/trees.ts`) legt ihren Radius
// unabhängig fest. Dieser Test hält beide zusammen (wie `hut-models.test.ts` es für Hütten tut).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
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
  it('die Halle (mit Vergrößerung) liegt innerhalb des Rodungsradius und füllt ihn zu mindestens 70 %', () => {
    const resources = createGarageResources();
    const visual = createGarageVisual(garage, createFixtureTerrain(), resources);
    const scale = visual.group.scale.x;
    resources.hall.computeBoundingBox();
    const box = resources.hall.boundingBox as THREE.Box3;
    const reach = Math.max(Math.hypot(box.min.x, box.min.z), Math.hypot(box.max.x, box.min.z), Math.hypot(box.min.x, box.max.z), Math.hypot(box.max.x, box.max.z)) * scale;
    const { lo, hi } = measuredClearingRadius();
    expect(lo).toBeGreaterThan(0);
    expect(Number.isFinite(hi)).toBe(true);
    // Der Radius R liegt zwischen lo und hi (Baumabstand ~ 1 m): die weiteste Ecke passt hinein, der Radius ist nicht viel größer.
    expect(reach).toBeLessThanOrEqual(hi);
    expect(lo / reach).toBeLessThanOrEqual(1.4);
    visual.dispose();
    resources.dispose();
  });

  it('die Halle ist rund 40 × 20 m groß (Vergrößerung 2,2 gegen den Entwurf 18 × 9 m)', () => {
    const resources = createGarageResources();
    const visual = createGarageVisual(garage, createFixtureTerrain(), resources);
    expect(visual.group.scale.x).toBeCloseTo(2.2, 9);
    resources.hall.computeBoundingBox();
    const size = (resources.hall.boundingBox as THREE.Box3).getSize(new THREE.Vector3());
    expect(size.x * visual.group.scale.x).toBeGreaterThan(36);
    expect(size.x * visual.group.scale.x).toBeLessThan(44);
    expect(size.z * visual.group.scale.z).toBeGreaterThan(18);
    expect(size.z * visual.group.scale.z).toBeLessThan(24);
    visual.dispose();
    resources.dispose();
  });

  it('je freiem Platz Tor und Glas (2 Teile), je belegtem offenes Tor, Raupe und Fenster (3 Teile); neu aufgebaut wird nur bei Änderung', () => {
    const resources = createGarageResources();
    const visual = createGarageVisual(garage, createFixtureTerrain(), resources);
    const bays = visual.group.children[2] as THREE.Group;
    expect(bays).toBeInstanceOf(THREE.Group);
    visual.update({ ...garage, cats: 0 });
    expect(bays.children).toHaveLength(8);
    visual.update({ ...garage, cats: 2 });
    expect(bays.children).toHaveLength(10);
    const first = bays.children[0];
    visual.update({ ...garage, cats: 2 });
    expect(bays.children[0]).toBe(first);
    visual.update({ ...garage, cats: 4 });
    expect(bays.children).toHaveLength(12);
    visual.dispose();
    resources.dispose();
  });
});
