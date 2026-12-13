// W1L-c: Zellen, Stellplätze und Stufenwahl der Parkplatz-Autos (rein).
import { describe, expect, it } from 'vitest';
import { PARKING_BLOCK_SPACES, createParking, parkingBlocks } from '../core/parking';
import { CAR_DETAIL_HYSTERESIS, carCells, carDetailFor, distanceToBox, parkingSlots, visibleInCell } from './parking-cars';

const at = (capacity: number) => ({ ...createParking({ x: 0, z: 400 }), capacity });

describe('carCells', () => {
  it('ein Parkblock je Zelle, 100 Stellplätze je Block, Nummern lückenlos', () => {
    for (const capacity of [100, 300, 2000]) {
      const cells = carCells(at(capacity));
      expect(cells).toHaveLength(capacity / PARKING_BLOCK_SPACES);
      let next = 0;
      for (const cell of cells) {
        expect(cell.first).toBe(next);
        expect(cell.count).toBe(PARKING_BLOCK_SPACES);
        next += cell.count;
      }
      expect(next).toBe(capacity);
    }
  });

  it('Stellplätze liegen im Rechteck ihrer Zelle und entsprechen den Parkblöcken', () => {
    const parking = at(250);
    const blocks = parkingBlocks(parking);
    carCells(parking).forEach((cell, k) => {
      expect(cell.rect).toEqual(blocks[k]);
      for (const slot of cell.slots) {
        expect(slot.x).toBeGreaterThan(cell.rect.x0);
        expect(slot.x).toBeLessThan(cell.rect.x1);
        expect(slot.z).toBeGreaterThan(cell.rect.z0);
        expect(slot.z).toBeLessThan(cell.rect.z1);
      }
    });
  });

  it('unvollständiger letzter Block: nur die vorhandenen Plätze', () => {
    const cells = carCells(at(130));
    expect(cells.map((c) => c.count)).toEqual([100, 30]);
    expect(parkingSlots(at(130))).toHaveLength(130);
  });

  it('keine zwei Autos auf demselben Platz', () => {
    const slots = parkingSlots(at(2000));
    expect(new Set(slots.map((s) => `${s.x}/${s.z}`)).size).toBe(2000);
  });
});

describe('visibleInCell', () => {
  const cell = { first: 100, count: 100 };
  it('die ersten Autos stehen zuerst: Zellen füllen sich der Reihe nach', () => {
    expect(visibleInCell(cell, 0)).toBe(0);
    expect(visibleInCell(cell, 100)).toBe(0);
    expect(visibleInCell(cell, 130)).toBe(30);
    expect(visibleInCell(cell, 200)).toBe(100);
    expect(visibleInCell(cell, 5000)).toBe(100);
  });

  it('Summe über alle Zellen ist die Zahl der geparkten Autos', () => {
    const cells = carCells(at(1000));
    for (const shown of [0, 1, 99, 100, 101, 555, 1000]) {
      expect(cells.reduce((sum, c) => sum + visibleInCell(c, shown), 0)).toBe(shown);
    }
  });
});

describe('Abstand und Stufe', () => {
  const box = { x0: 0, x1: 10, y0: 0, y1: 2, z0: 0, z1: 10 };
  it('distanceToBox: innen 0, seitlich und diagonal', () => {
    expect(distanceToBox({ x: 5, y: 1, z: 5 }, box)).toBe(0);
    expect(distanceToBox({ x: 13, y: 1, z: 5 }, box)).toBe(3);
    expect(distanceToBox({ x: 13, y: 6, z: 14 }, box)).toBeCloseTo(Math.hypot(3, 4, 4), 9);
  });

  it('carDetailFor: nah unter der Reichweite, Rückkehr zu fern erst mit Hysterese', () => {
    expect(carDetailFor(100, 200, 'far')).toBe('near');
    expect(carDetailFor(250, 200, 'far')).toBe('far');
    expect(carDetailFor(200 * CAR_DETAIL_HYSTERESIS - 1, 200, 'near')).toBe('near');
    expect(carDetailFor(200 * CAR_DETAIL_HYSTERESIS + 1, 200, 'near')).toBe('far');
    expect(carDetailFor(205, 200, 'far')).toBe('far');
  });
});
