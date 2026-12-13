// Obergrenze der Zeichenaufrufe der Lifte. Ein Lift besteht aus Station (1), Seil (1), Stationsglas (1), Stützen (je Abschnitt
// ein Mesh je Stufe, nur eines sichtbar; stehen alle Abschnitte fern bzw. mittel, zeichnet ein Sammelmesh den ganzen Lift) und
// Fahrzeugen (je Stufe ein InstancedMesh, nah zusätzlich Glas). Der Test hält fest, wie viele Meshes sichtbar sind und wie viele
// Schatten werfen können, damit die Zahl nicht unbemerkt wächst.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { LiftType } from '../core/state';
import { createLiftResources, createLiftVisual, type VehicleView } from './lift-render';

const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];

/** Obergrenzen je Lifttyp bei Kamera fern (alles fern): Station, Stationsglas, Seil, 1 Pylonenmesh, 1 Fahrzeugmesh. */
const FAR_MAX = 5;
/** Obergrenze sichtbarer Meshes bei Kamera nah (Schlepplift hat kein Fahrzeugglas). */
const NEAR_MAX: Readonly<Record<LiftType, number>> = { drag: 9, chair4: 11, chair6: 12, chair8: 12, gondola: 12 };
/** Schattenwerfer, die gleichzeitig sichtbar sein können: Station plus nahe Stützen und nahe Fahrzeuge. */
const SHADOW_MAX_FAR = 1;

function castingVisible(group: THREE.Group): number {
  let count = 0;
  group.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh && mesh.visible && mesh.castShadow) count++;
  });
  return count;
}

describe('Zeichenaufrufe der Lifte', () => {
  const terrain = createFixtureTerrain();
  const base = createFixtureState().lifts[0];
  if (!base) throw new Error('Fixture ohne Lift');
  const viewAt = (position: THREE.Vector3): VehicleView => ({ cameraPosition: position, projectionScaleY: 2, viewportHeightPx: 900, detail: { near: 250, mid: 1200 } });

  for (const type of TYPES) {
    it(`${type}: ferner Lift ≤ ${FAR_MAX} sichtbare Meshes, naher Lift ≤ ${NEAR_MAX[type]}, Schattenwerfer fern ≤ ${SHADOW_MAX_FAR}`, () => {
      const resources = createLiftResources();
      const lift = type === 'gondola' ? { ...base, type, middle: { x: 0, z: 50 } } : { ...base, type };
      const visual = createLiftVisual(lift, terrain, resources);
      // Schatten werden wie in view.ts gesetzt: nichts wirft, was `noShadow` trägt.
      visual.group.traverse((child) => {
        child.castShadow = child.userData.noShadow !== true;
      });
      visual.update(500, viewAt(new THREE.Vector3(5000, 3000, 5000)));
      expect(visual.group.children.filter((c) => c.visible).length, `${type} fern`).toBeLessThanOrEqual(FAR_MAX);
      expect(castingVisible(visual.group), `${type} Schatten fern`).toBeLessThanOrEqual(SHADOW_MAX_FAR);
      visual.update(500, viewAt(new THREE.Vector3(base.bottom.x + 100, 30, base.bottom.z)));
      expect(visual.group.children.filter((c) => c.visible).length, `${type} nah`).toBeLessThanOrEqual(NEAR_MAX[type]);
      visual.dispose();
      resources.dispose();
    });
  }

  it('lange Lifte: ferne Stützen kosten einen Aufruf für den ganzen Lift, nicht einen je Abschnitt', () => {
    const resources = createLiftResources();
    const lift = { ...base, type: 'chair4' as const, bottom: { x: 0, z: 150 }, top: { x: 0, z: -800 } };
    const visual = createLiftVisual(lift, terrain, resources);
    const pylonMeshes = visual.group.children.filter((c) => c.name.startsWith('pylons-'));
    visual.update(500, viewAt(new THREE.Vector3(9000, 3000, 9000)));
    const visible = pylonMeshes.filter((c) => c.visible);
    expect(pylonMeshes.length).toBeGreaterThan(3 * 2);
    expect(visible).toHaveLength(1);
    expect(visible[0]?.name).toBe('pylons-far');
    visual.dispose();
    resources.dispose();
  });
});
