import { describe, expect, it } from 'vitest';
import {
  createParking,
  ensureParking,
  evaluateParkingUpgrade,
  GUESTS_PER_CAR,
  isParkingFull,
  parkedCars,
  PARKING_MAX_CAPACITY,
  PARKING_START_CAPACITY,
  PARKING_UPGRADE_COST,
  PARKING_UPGRADE_STEP,
  parkingGuestLimit,
  parkingBlockCount,
  parkingBlocks,
  distanceToParking,
  PARKING_BLOCK_DEPTH,
  PARKING_BLOCK_WIDTH,
} from './parking';
import { loadGame, saveGame } from './save';
import type { GameState, Guest } from './state';
import { createFixtureState, createFixtureTerrain } from './testing/fixture';
import { createMemoryStore } from '../testing/helpers';
import { testMountain } from '../testing/mountain';
import { createLand, ownsPoint } from './land';

function guest(id: string): Guest {
  return { id, skill: 'beginner', activity: { kind: 'leaving', target: { x: 0, z: 0 } }, position: { x: 0, y: 0, z: 0 }, arrivedAt: 0, departAt: 1e9, runs: 0 };
}

describe('Parkplatz', () => {
  it('legt ihn am Ankunftspunkt an (neues Spiel und Alt-Spielstand), ohne einen vorhandenen zu ersetzen', () => {
    const terrain = createFixtureTerrain();
    const state = createFixtureState();
    expect(state.parking).toBeUndefined();
    ensureParking(state, terrain);
    expect(state.parking).toEqual({ position: terrain.arrival, capacity: PARKING_START_CAPACITY });
    state.parking = createParking({ x: 5, z: 6 });
    state.parking.capacity = 300;
    ensureParking(state, terrain);
    expect(state.parking.capacity).toBe(300);
  });

  it('ist voll, wenn die Gäste alle Plätze belegen (ein Auto je GUESTS_PER_CAR Gäste)', () => {
    const state = createFixtureState();
    state.parking = createParking({ x: 0, z: 400 });
    const limit = parkingGuestLimit(state.parking);
    expect(limit).toBe(PARKING_START_CAPACITY * GUESTS_PER_CAR);
    for (let i = 0; i < limit - 1; i++) state.guests.push(guest(`g${i}`));
    expect(isParkingFull(state)).toBe(false);
    state.guests.push(guest('last'));
    expect(isParkingFull(state)).toBe(true);
    expect(parkedCars(state.guests.length)).toBe(PARKING_START_CAPACITY);
  });

  it('ohne Parkplatz gibt es keine Grenze', () => {
    const state = createFixtureState();
    for (let i = 0; i < 1000; i++) state.guests.push(guest(`g${i}`));
    expect(isParkingFull(state)).toBe(false);
  });

  it('Ausbau: Stufe, Preis und Obergrenze', () => {
    const state = createFixtureState();
    expect(evaluateParkingUpgrade(state).ok).toBe(false);
    state.parking = createParking({ x: 0, z: 400 });
    expect(evaluateParkingUpgrade(state)).toEqual({ ok: true, cost: PARKING_UPGRADE_COST });
    state.parking.capacity = PARKING_MAX_CAPACITY;
    expect(evaluateParkingUpgrade(state).ok).toBe(false);
    expect(PARKING_UPGRADE_STEP).toBe(100);
  });

  it('Ausbau: nicht über Stationen, Hütten und Garagen hinweg', () => {
    const state = createFixtureState();
    state.parking = createParking({ x: 0, z: 400 });
    const fresh = parkingBlocks({ position: state.parking.position, capacity: state.parking.capacity + PARKING_UPGRADE_STEP }).slice(
      parkingBlocks(state.parking).length,
    );
    const block = fresh[0];
    if (!block) throw new Error('kein neuer Block');
    const inside = { x: (block.x0 + block.x1) / 2, z: (block.z0 + block.z1) / 2 };
    expect(evaluateParkingUpgrade({ ...state, huts: [{ id: 'hut-1', type: 'lodge', level: 1, position: inside, builtAt: 0 }], garages: [], lifts: [] }).ok).toBe(false);
    expect(evaluateParkingUpgrade({ ...state, huts: [], garages: [{ id: 'garage-1', name: 'Garage 1', position: inside, cats: 0, builtAt: 0 }], lifts: [] }).ok).toBe(false);
    // Eine Hütte weit weg stört nicht.
    expect(evaluateParkingUpgrade({ ...state, huts: [{ id: 'hut-1', type: 'lodge', level: 1, position: { x: 0, z: -900 }, builtAt: 0 }], garages: [], lifts: [] }).ok).toBe(true);
  });

  it('die Fläche besteht aus Rechtecken zu je 100 Plätzen und wächst in Reihen zu drei auf der vom Berg abgewandten Seite', () => {
    const position = { x: 0, z: 1000 };
    expect(parkingBlockCount(100)).toBe(1);
    expect(parkingBlockCount(101)).toBe(2);
    const blocks = parkingBlocks({ position, capacity: 400 });
    expect(blocks).toHaveLength(4);
    // Block 0 mittig auf der Position, Block 1 rechts, Block 2 links, Block 3 eine Reihe weiter weg vom Berg (+z).
    expect(blocks[0]).toEqual({ x0: -PARKING_BLOCK_WIDTH / 2, z0: 1000 - PARKING_BLOCK_DEPTH / 2, x1: PARKING_BLOCK_WIDTH / 2, z1: 1000 + PARKING_BLOCK_DEPTH / 2 });
    expect(blocks[1]?.x0).toBe(PARKING_BLOCK_WIDTH / 2);
    expect(blocks[2]?.x1).toBe(-PARKING_BLOCK_WIDTH / 2);
    expect(blocks[3]?.z0).toBe(blocks[0]?.z1);
    // Nichts wächst zum Berg hin (z kleiner als der erste Block).
    expect(Math.min(...blocks.map((b) => b.z0))).toBe(blocks[0]?.z0);
    // Die größte Ausbaustufe (2000 Plätze) bleibt in der Karte (Ankunft bei z = 1550, Karte bis 2000).
    const max = parkingBlocks({ position: { x: 0, z: 1550 }, capacity: PARKING_MAX_CAPACITY });
    expect(max).toHaveLength(20);
    expect(Math.max(...max.map((b) => b.z1))).toBeLessThan(2000);
  });

  it('Stufe für Stufe bis 2.000 Plätze: jeder Ausbau ist erlaubt, die neuen Blöcke liegen auf der Karte und auf eigenem Land', () => {
    for (const seed of [1, 12345]) {
      const terrain = testMountain(seed);
      const land = createLand();
      const state = createFixtureState();
      state.parking = createParking(terrain.arrival);
      let stages = 0;
      while (state.parking.capacity < PARKING_MAX_CAPACITY) {
        expect(evaluateParkingUpgrade(state), `Seed ${seed}, ${state.parking.capacity} Plätze`).toEqual({ ok: true, cost: PARKING_UPGRADE_COST });
        state.parking.capacity += PARKING_UPGRADE_STEP;
        stages += 1;
      }
      expect(stages).toBe((PARKING_MAX_CAPACITY - PARKING_START_CAPACITY) / PARKING_UPGRADE_STEP);
      expect(evaluateParkingUpgrade(state).ok).toBe(false);
      for (const block of parkingBlocks(state.parking)) {
        for (const corner of [
          { x: block.x0, z: block.z0 },
          { x: block.x1, z: block.z0 },
          { x: block.x0, z: block.z1 },
          { x: block.x1, z: block.z1 },
        ]) {
          expect(terrain.contains(corner.x, corner.z), `Seed ${seed}: Ecke ${corner.x}/${corner.z} außerhalb der Karte`).toBe(true);
          expect(ownsPoint(land, corner.x, corner.z), `Seed ${seed}: Ecke ${corner.x}/${corner.z} nicht auf eigenem Land`).toBe(true);
        }
      }
    }
  });

  it('Abstand zur Fläche: 0 darauf, sonst bis zur nächsten Kante', () => {
    const parking = { position: { x: 0, z: 1000 }, capacity: 200 };
    expect(distanceToParking(parking, { x: 0, z: 1000 })).toBe(0);
    expect(distanceToParking(parking, { x: 0, z: 1000 - PARKING_BLOCK_DEPTH / 2 - 20 })).toBeCloseTo(20, 6);
  });
});

describe('Parkplatz im Spielstand', () => {
  it('ohne Parkplatz im Zustand entsteht er beim Start der Sitzung', () => {
    const state: GameState = createFixtureState();
    delete state.parking;
    ensureParking(state, createFixtureTerrain());
    const lot = (s: GameState): GameState['parking'] => s.parking;
    expect(lot(state)?.capacity).toBe(PARKING_START_CAPACITY);
  });

  it('Der Parkplatz überlebt Speichern und Laden', () => {
    const store = createMemoryStore();
    const state = createFixtureState();
    state.parking = createParking({ x: 1, z: 2 });
    saveGame(store, 's', 's', 'S', state, 0);
    const loaded = loadGame(store, 's');
    expect(loaded.ok && loaded.state.parking).toEqual(state.parking);
  });
});
