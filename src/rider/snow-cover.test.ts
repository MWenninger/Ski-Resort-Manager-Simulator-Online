import { describe, expect, it } from 'vitest';
import { accessRoadPoints, parkingBounds, ROAD_WIDTH } from '../core/parking';
import type { ParkingLot } from '../core/state';
import type { RiderState } from './physics';
import { createRoadMask, onSnow, ROAD_MARGIN } from './snow-cover';

function rider(over: Partial<RiderState> = {}): RiderState {
  return { x: 0, y: 0, z: 0, vx: 8, vy: 0, vz: 0, heading: 0, edge: 0, tuck: false, braking: false, grounded: true, pisteId: null, pisteDistance: null, rock: false, pushing: false, pushPhase: 0, ...over };
}

const lot: ParkingLot = { position: { x: -1500, z: -200 }, capacity: 100 };

describe('Schneedecke: Straße und Parkplatz', () => {
  it('Parkfläche und Anfahrtsstraße sind Straße, daneben und ohne Parkplatz nicht', () => {
    const mask = createRoadMask(() => lot);
    const bounds = parkingBounds(lot);
    expect(mask((bounds.x0 + bounds.x1) / 2, (bounds.z0 + bounds.z1) / 2)).toBe(true);
    const road = accessRoadPoints(lot);
    const mid = road[10]!;
    expect(mask(mid.x, mid.z)).toBe(true);
    expect(mask(mid.x, mid.z + ROAD_WIDTH / 2 + ROAD_MARGIN + 3)).toBe(false);
    expect(mask(mid.x, mid.z - ROAD_WIDTH / 2 - ROAD_MARGIN - 3)).toBe(false);
    expect(mask(0, 1500)).toBe(false);
    expect(createRoadMask(() => undefined)(mid.x, mid.z)).toBe(false);
  });

  it('folgt einem größeren Parkplatz (neue Fläche), ohne bei jedem Aufruf neu zu rechnen', () => {
    let current: ParkingLot = lot;
    const mask = createRoadMask(() => current);
    const outside = parkingBounds({ position: lot.position, capacity: 1000 });
    const far = { x: outside.x0 + 5, z: outside.z0 + 5 };
    expect(mask(far.x, far.z)).toBe(false);
    current = { position: lot.position, capacity: 1000 };
    expect(mask(far.x, far.z)).toBe(true);
  });

  it('onSnow: nur am Boden, nicht auf Fels, nicht auf Straße', () => {
    expect(onSnow(rider(), null)).toBe(true);
    expect(onSnow(rider({ grounded: false }), null)).toBe(false);
    expect(onSnow(rider({ rock: true }), null)).toBe(false);
    expect(onSnow(rider(), () => true)).toBe(false);
    expect(onSnow(rider(), () => false)).toBe(true);
  });
});
