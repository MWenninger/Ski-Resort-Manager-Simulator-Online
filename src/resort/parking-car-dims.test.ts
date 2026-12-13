// Wächter W2b: Die Auto-Hindernisse des Fahrmodus (`rider/obstacle-source-render.ts`) haben die Maße des gezeichneten Autos.
// Die Konstanten `CAR_WIDTH`/`CAR_LENGTH`/`CAR_HEIGHT` in `parking-cars.ts` sind die eine Quelle; das gebaute Modell muss in sie passen.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAR_HEIGHT, CAR_LENGTH, CAR_WIDTH } from './parking-cars';
import { buildCarBoxGeometry, buildCarGeometry } from './parking-render';

function size(geometry: THREE.BufferGeometry): THREE.Vector3 {
  geometry.computeBoundingBox();
  return geometry.boundingBox!.getSize(new THREE.Vector3());
}

describe('Auto: Maße der Zeichnung gleich den Maßen des Hindernisses', () => {
  it('das volle Modell ist CAR_WIDTH breit, CAR_LENGTH lang und CAR_HEIGHT hoch', () => {
    const s = size(buildCarGeometry());
    expect(s.x).toBeCloseTo(CAR_WIDTH, 1);
    expect(s.z).toBeCloseTo(CAR_LENGTH, 1);
    expect(s.y).toBeCloseTo(CAR_HEIGHT, 1);
  });

  it('der ferne Quader hat dieselben Maße', () => {
    const s = size(buildCarBoxGeometry(buildCarGeometry()));
    expect(s.x).toBeCloseTo(CAR_WIDTH, 1);
    expect(s.z).toBeCloseTo(CAR_LENGTH, 1);
    expect(s.y).toBeCloseTo(CAR_HEIGHT, 1);
  });
});
