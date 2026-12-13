// Reine Hilfen der Darstellung ohne eigenen Test: Verbindungslinie, Parkplatz-Beschriftung und die Stellplätze der Autos.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GUESTS_PER_CAR, createParking, parkingBlocks, PARKING_BLOCK_SPACES } from '../core/parking';
import type { Vec2 } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { connectionPolyline } from '../render/connection-render';
import { createParkingVisual } from './parking-render';
import { parkingLabelText } from './parking-label';

describe('connectionPolyline', () => {
  it('weit auseinander liegende Punkte: gerade Linie von … nach …', () => {
    const from: Vec2 = { x: 0, z: 0 };
    const to: Vec2 = { x: 30, z: 40 };
    expect(connectionPolyline({ from, to })).toEqual([from, to]);
  });

  it('(fast) gleiche Punkte: kleiner geschlossener Kreis um den Punkt `to`', () => {
    const to: Vec2 = { x: 10, z: 20 };
    const circle = connectionPolyline({ from: { x: 10.5, z: 20 }, to });
    expect(circle.length).toBeGreaterThan(8);
    expect(circle[0]?.x).toBeCloseTo(circle[circle.length - 1]?.x ?? NaN, 9);
    expect(circle[0]?.z).toBeCloseTo(circle[circle.length - 1]?.z ?? NaN, 9);
    const radius = Math.hypot((circle[0]?.x ?? 0) - to.x, (circle[0]?.z ?? 0) - to.z);
    expect(radius).toBeGreaterThan(1);
    for (const p of circle) expect(Math.hypot(p.x - to.x, p.z - to.z)).toBeCloseTo(radius, 6);
  });

  it('genau auf dem Grenzwert (Radius des Kreises) bleibt es eine Gerade', () => {
    const circle = connectionPolyline({ from: { x: 0, z: 0 }, to: { x: 0.1, z: 0 } });
    const radius = Math.hypot((circle[0]?.x ?? 0) - 0.1, circle[0]?.z ?? 0);
    expect(connectionPolyline({ from: { x: 0, z: 0 }, to: { x: radius, z: 0 } })).toHaveLength(2);
    expect(connectionPolyline({ from: { x: 0, z: 0 }, to: { x: radius - 0.01, z: 0 } }).length).toBeGreaterThan(2);
  });
});

describe('parkingLabelText', () => {
  it('belegte Autos (ein Auto je GUESTS_PER_CAR Gäste, aufgerundet) durch vorhandene Plätze', () => {
    const parking = { capacity: 200 };
    expect(parkingLabelText(parking, 0)).toBe('Parkplatz 0/200');
    expect(parkingLabelText(parking, 1)).toBe('Parkplatz 1/200');
    expect(parkingLabelText(parking, GUESTS_PER_CAR)).toBe('Parkplatz 1/200');
    expect(parkingLabelText(parking, GUESTS_PER_CAR + 1)).toBe('Parkplatz 2/200');
  });

  it('mehr Gäste als Plätze zeigen höchstens die volle Belegung', () => {
    expect(parkingLabelText({ capacity: 100 }, 10_000)).toBe('Parkplatz 100/100');
  });
});

describe('Parkplatz: Stellplätze der Autos (parkingSlots über die Darstellung)', () => {
  function carSlots(capacity: number): { x: number; z: number }[] {
    const parent = new THREE.Group();
    const visual = createParkingVisual(parent, createFixtureTerrain());
    const parking = { ...createParking({ x: 0, z: 400 }), capacity };
    visual.update(parking, capacity * GUESTS_PER_CAR);
    // Die Autos liegen je Parkblock in einem Instanz-Mesh (Zellen in Belegungsreihenfolge, W1L-c).
    const cellMeshes: THREE.InstancedMesh[] = [];
    parent.traverse((o) => {
      if (o.name === 'parking-cars') cellMeshes.push(o as THREE.InstancedMesh);
    });
    const slots: { x: number; z: number }[] = [];
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    let total = 0;
    for (const cars of cellMeshes) {
      total += cars.instanceMatrix.count;
      for (let i = 0; i < cars.count; i++) {
        cars.getMatrixAt(i, matrix);
        position.setFromMatrixPosition(matrix);
        slots.push({ x: position.x, z: position.z });
      }
    }
    expect(total).toBe(capacity);
    visual.dispose();
    return slots;
  }

  it('je Platz ein Auto, alle auf der Parkfläche und keine zwei auf demselben Platz', () => {
    for (const capacity of [100, 250, 400]) {
      const slots = carSlots(capacity);
      expect(slots).toHaveLength(capacity);
      const blocks = parkingBlocks({ position: { x: 0, z: 400 }, capacity });
      for (const slot of slots) {
        expect(blocks.some((b) => slot.x > b.x0 && slot.x < b.x1 && slot.z > b.z0 && slot.z < b.z1), `${slot.x}/${slot.z}`).toBe(true);
      }
      expect(new Set(slots.map((s) => `${s.x}/${s.z}`)).size).toBe(capacity);
    }
  });

  it('die Plätze füllen Block für Block (der erste Block ist voll, bevor der zweite beginnt)', () => {
    const slots = carSlots(250);
    const blocks = parkingBlocks({ position: { x: 0, z: 400 }, capacity: 250 });
    const inBlock = (index: number): number => {
      const b = blocks[index];
      return b ? slots.filter((s) => s.x > b.x0 && s.x < b.x1 && s.z > b.z0 && s.z < b.z1).length : 0;
    };
    expect(inBlock(0)).toBe(PARKING_BLOCK_SPACES);
    expect(inBlock(1)).toBe(PARKING_BLOCK_SPACES);
    expect(inBlock(2)).toBe(50);
  });
});
