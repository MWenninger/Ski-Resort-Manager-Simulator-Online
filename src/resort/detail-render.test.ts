// Wächter G3: Kleinteile im Nahbereich (Umlenkscheiben, Liftwart, Leuchten, Rauch): Sichtbarkeit nach Abstand, drehende Scheiben,
// höchstens vier Zeichenaufrufe für alle zusammen, Freigabe beim Aufräumen.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { qualityProfile, getSettings } from '../app/settings';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { Hotel, Hut, Lift } from '../core/state';
import { createChimneySmoke } from './chimney-smoke-render';
import { createStationDetailView } from './station-detail-render';

const terrain = createFixtureTerrain();
const baseLift = createFixtureState().lifts[0] as Lift;
const lifts: Lift[] = [
  { ...baseLift, id: 'a', type: 'chair6' },
  { ...baseLift, id: 'b', type: 'drag', bottom: { x: 300, z: 250 }, top: { x: 300, z: -140 } },
];
const hut: Hut = { id: 'h', type: 'lodge', level: 2, position: { x: 60, z: 200 }, builtAt: 0 };
const hotel: Hotel = { id: 'o', name: 'Hotel', position: { x: -80, z: 220 }, beds: 150, builtAt: 0 };

function drawn(scene: THREE.Object3D): number {
  let n = 0;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if ((m.isMesh || (o as THREE.Points).isPoints) && o.visible) n++;
  });
  return n;
}

describe('Kleinteile im Nahbereich', () => {
  const quality = getSettings().quality;
  const enabled = quality !== 'low';

  it('Stationen: nah sichtbar (Scheiben drehen sich), fern unsichtbar; ein Netz je Art, drei Zeichenaufrufe', () => {
    const root = new THREE.Group();
    const view = createStationDetailView(root, terrain);
    view.sync(lifts);
    const x = baseLift.bottom.x;
    view.update(100, x + 20, 20, baseLift.bottom.z);
    if (enabled) {
      const s = view.stats();
      expect(s.wheelsTotal).toBe(4);
      expect(s.wheels).toBeGreaterThanOrEqual(2);
      expect(s.solidVisible).toBe(true);
      expect(s.glowVisible).toBe(true);
      expect(drawn(root)).toBeLessThanOrEqual(3);
      const wheels = root.getObjectByName('lift-wheels') as THREE.InstancedMesh;
      const before = Array.from((wheels.instanceMatrix.array as Float32Array).slice(0, 16));
      view.update(100.7, x + 20, 20, baseLift.bottom.z);
      const after = Array.from((wheels.instanceMatrix.array as Float32Array).slice(0, 16));
      expect(after).not.toEqual(before);
      // Pause (gleiche Anzeigezeit): Scheibe steht still.
      view.update(100.7, x + 20, 20, baseLift.bottom.z);
      expect(Array.from((wheels.instanceMatrix.array as Float32Array).slice(0, 16))).toEqual(after);
    }
    view.update(100, x + 5000, 20, baseLift.bottom.z);
    expect(drawn(root)).toBe(0);
    // Hoch über den Stationen (Strategieansicht): nichts.
    view.update(100, x, qualityProfile(quality).buildingNearRange + 500, baseLift.bottom.z);
    expect(drawn(root)).toBe(0);
    view.dispose();
    expect(root.children).toHaveLength(0);
  });

  it('Rauch: ein Points-Objekt, Obergrenze eingehalten, nur nah', () => {
    const root = new THREE.Group();
    const smoke = createChimneySmoke(root, terrain);
    smoke.sync({ huts: [hut], hotels: [hotel] });
    expect(smoke.stats().chimneys).toBe(3); // Stufe 2: jeder zweite von drei Kaminen, dazu das Hotel
    smoke.update(10, 60, 10, 200);
    if (enabled) {
      expect(smoke.stats().visible).toBe(true);
      expect(smoke.stats().points).toBeLessThanOrEqual(300);
      expect(drawn(root)).toBe(1);
    }
    smoke.update(10, 9000, 10, 9000);
    expect(smoke.stats().points).toBe(0);
    expect(drawn(root)).toBe(0);
    smoke.dispose();
    expect(root.children).toHaveLength(0);
  });
});
