// Skidorf mit Hotels: Dorfzone, Bauregeln, Ausbaustufen, Start-Hotels, Abriss, Speichern.
import { describe, expect, it } from 'vitest';
import { generateTerrain } from '../terrain';
import { Game } from './game';
import {
  ensureHotels,
  evaluateHotel,
  evaluateHotelUpgrade,
  HOTEL_BED_STEP,
  HOTEL_BUILD_COST,
  HOTEL_DEMOLISH_REASON,
  HOTEL_MAX_BEDS,
  HOTEL_MAX_UPGRADES,
  HOTEL_GAP,
  HOTEL_WIDTH,
  HOTEL_DEPTH,
  hotelsTooClose,
  HOTEL_NIGHT_PRICE,
  HOTEL_START_BEDS,
  HOTEL_START_COUNT,
  HOTEL_UPGRADE_COST,
  hotelDoor,
  hotelFloors,
  hotelOperatingCostPerHour,
  hotelRefund,
  hotelStage,
  isInVillage,
  starterHotelSpots,
  totalBeds,
  VILLAGE_DEPTH,
  VILLAGE_MARGIN,
  VILLAGE_WIDTH,
  villageZone,
} from './hotel';
import { createParking, PARKING_BLOCK_WIDTH, parkingBounds } from './parking';
import { parseSave, saveGame } from './save';
import type { Hotel } from './state';
import { createFixtureGame, createFixtureTerrain, createFixtureState } from './testing/fixture';
import { createMemoryStore, registerModules } from '../testing/helpers';

/** Fixture-Spiel mit Parkplatz bei x = 400 (die Dorfzone liegt dann auf dem flachen Tal der Fixture-Karte). */
function villageGame(): Game {
  const game = createFixtureGame();
  game.state.parking = createParking({ x: 400, z: 300 });
  game.state.economy.balance = 5_000_000;
  registerModules(game, 'resort', 'economy');
  return game;
}

describe('Dorfzone', () => {
  it('ist 600 × 300 m groß, liegt westlich der Parkfläche und überdeckt sie nicht', () => {
    const parking = createParking({ x: 100, z: 1550 });
    const zone = villageZone(parking.position);
    expect(zone.x1 - zone.x0).toBe(VILLAGE_WIDTH);
    expect(zone.z1 - zone.z0).toBe(VILLAGE_DEPTH);
    expect(zone.z0).toBe(1550 - VILLAGE_DEPTH / 2);
    const bounds = parkingBounds({ ...parking, capacity: 2000 });
    // Auch der vollständig ausgebaute Parkplatz bleibt rechts von der Zone.
    expect(zone.x1).toBeLessThan(bounds.x0);
    expect(parking.position.x - zone.x1).toBeGreaterThan((3 / 2) * PARKING_BLOCK_WIDTH);
  });

  it('isInVillage mit Randabstand', () => {
    const zone = villageZone({ x: 0, z: 0 });
    const inner = { x: (zone.x0 + zone.x1) / 2, z: 0 };
    expect(isInVillage(zone, inner)).toBe(true);
    expect(isInVillage(zone, { x: zone.x0 + 10, z: 0 })).toBe(true);
    expect(isInVillage(zone, { x: zone.x0 + 10, z: 0 }, VILLAGE_MARGIN)).toBe(false);
    expect(isInVillage(zone, { x: zone.x1 + 1, z: 0 })).toBe(false);
  });

  it('liegt auf dem echten Berg im flachen, bebaubaren Tal', () => {
    for (const seed of [1, 42, 31337]) {
      const terrain = generateTerrain(seed);
      const zone = villageZone(terrain.arrival);
      for (let x = zone.x0; x <= zone.x1; x += 50) {
        for (let z = zone.z0; z <= zone.z1; z += 50) {
          expect(terrain.contains(x, z)).toBe(true);
          expect(terrain.isBuildable(x, z)).toBe(true);
          expect(terrain.slopeAt(x, z)).toBeLessThan(0.1);
        }
      }
    }
  });
});

describe('Hotel bauen', () => {
  it('baut in der Dorfzone: Kosten, Name, Betten, Ereignis; Konto sinkt um den Baupreis', () => {
    const game = villageGame();
    const before = game.state.economy.balance;
    const position = { x: -100, z: 300 };
    const quote = game.quote({ type: 'buildHotel', position });
    expect(quote).toEqual({ ok: true, cost: HOTEL_BUILD_COST });
    const result = game.execute({ type: 'buildHotel', position, rotation: Math.PI / 2 });
    expect(result.ok).toBe(true);
    expect(game.state.hotels).toHaveLength(1);
    const hotel = game.state.hotels[0] as Hotel;
    expect(hotel.name).toBe('Hotel 1');
    expect(hotel.beds).toBe(HOTEL_START_BEDS);
    expect(hotel.starter).toBeUndefined();
    expect(hotel.rotation).toBeCloseTo(Math.PI / 2);
    expect(game.state.economy.balance).toBe(before - HOTEL_BUILD_COST);
  });

  it('lehnt außerhalb der Dorfzone und am Rand der Zone ab', () => {
    const game = villageGame();
    const terrain = createFixtureTerrain();
    const state = game.state;
    expect(evaluateHotel(terrain, state, { x: 350, z: 300 }).ok).toBe(false);
    expect(evaluateHotel(terrain, state, { x: 350, z: 300 }).reason).toMatch(/Dorfzone/);
    const zone = villageZone(state.parking?.position ?? { x: 0, z: 0 });
    // knapp innerhalb der Zone, aber näher als VILLAGE_MARGIN am Rand
    expect(evaluateHotel(terrain, state, { x: zone.x1 - 5, z: 300 }).ok).toBe(false);
    expect(evaluateHotel(terrain, state, { x: zone.x1 - VILLAGE_MARGIN - 1, z: 300 }).ok).toBe(true);
  });

  it('lehnt Abstände zu Hotels, Stationen, Hütten und Pisten ab', () => {
    const game = villageGame();
    const terrain = createFixtureTerrain();
    const state = game.state;
    expect(game.execute({ type: 'buildHotel', position: { x: -100, z: 300 } }).ok).toBe(true);
    // Gebäude knapp nebeneinander: Breite 36 m plus Lücke
    expect(evaluateHotel(terrain, state, { x: -100 + HOTEL_WIDTH + HOTEL_GAP - 2, z: 300 }).reason).toMatch(/Hotel/);
    expect(evaluateHotel(terrain, state, { x: -100 + HOTEL_WIDTH + HOTEL_GAP + 1, z: 300 }).ok).toBe(true);
    // hintereinander (Tiefe 20 m) steht das nächste schon viel dichter
    expect(evaluateHotel(terrain, state, { x: -100, z: 300 + HOTEL_DEPTH + HOTEL_GAP + 1 }).ok).toBe(true);
    expect(evaluateHotel(terrain, state, { x: -100, z: 300 + HOTEL_DEPTH + HOTEL_GAP - 2 }).ok).toBe(false);
    // mit Drehung um 90° vertauschen sich Breite und Tiefe
    expect(evaluateHotel(terrain, state, { x: -100 + HOTEL_DEPTH + HOTEL_GAP + 1, z: 300 }, Math.PI / 2).reason).toMatch(/Hotel/);
    expect(evaluateHotel(terrain, state, { x: -100, z: 300 + HOTEL_WIDTH + HOTEL_GAP + 1 }, Math.PI / 2).ok).toBe(true);
    // Station des Fixture-Lifts bei (0, 250)
    state.lifts[0] && (state.lifts[0].bottom = { x: -200, z: 300 });
    expect(evaluateHotel(terrain, state, { x: -190, z: 300 }).reason).toMatch(/Station/);
    state.huts.push({ id: 'hut-9', type: 'lodge', level: 1, position: { x: 0, z: 300 }, builtAt: 0 });
    expect(evaluateHotel(terrain, state, { x: 10, z: 300 }).reason).toMatch(/Hütte/);
    state.pistes.push({ id: 'piste-9', points: [{ x: -250, z: 200 }, { x: -250, z: 420 }], difficulty: 'blue', width: 30, builtAt: 0, condition: 100 });
    expect(evaluateHotel(terrain, state, { x: -250, z: 300 }).reason).toMatch(/Piste/);
  });

  it('Lifte und Pisten dürfen nicht durch ein Hotel führen', () => {
    const game = villageGame();
    expect(game.execute({ type: 'buildHotel', position: { x: -100, z: 300 } }).ok).toBe(true);
    const lift = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: -100, z: 320 }, top: { x: -100, z: -50 } });
    expect(lift.ok).toBe(false);
    expect(lift.reason).toMatch(/Hotel/);
    const piste = game.quote({ type: 'buildPiste', points: [{ x: -100, z: 100 }, { x: -100, z: 350 }] });
    expect(piste.ok).toBe(false);
  });

  it('Garagen dürfen nicht auf ein Hotel gebaut werden', () => {
    const game = villageGame();
    expect(game.execute({ type: 'buildHotel', position: { x: -100, z: 300 } }).ok).toBe(true);
    const near = game.quote({ type: 'buildGarage', position: { x: -100, z: 330 } });
    expect(near.ok).toBe(false);
    expect(near.reason).toMatch(/Hotel/);
    expect(game.quote({ type: 'buildGarage', position: { x: -100, z: 380 } }).ok).toBe(true);
  });

  it('ohne Parkplatz kein Skidorf', () => {
    const state = createFixtureState();
    expect(evaluateHotel(createFixtureTerrain(), state, { x: 0, z: 300 }).ok).toBe(false);
  });
});

describe('Ausbaustufen', () => {
  it('je Stufe +HOTEL_BED_STEP Betten und zwei Stockwerke mehr, höchstens zwei Stufen (300 Betten), Preis je Stufe', () => {
    const game = villageGame();
    game.execute({ type: 'buildHotel', position: { x: -100, z: 300 } });
    const hotel = game.state.hotels[0] as Hotel;
    const id = hotel.id;
    expect(hotelFloors(hotel)).toBe(2);
    for (let stage = 1; stage <= HOTEL_MAX_UPGRADES; stage++) {
      const before = game.state.economy.balance;
      expect(game.quote({ type: 'upgradeHotel', hotelId: id })).toEqual({ ok: true, cost: HOTEL_UPGRADE_COST });
      expect(game.execute({ type: 'upgradeHotel', hotelId: id }).ok).toBe(true);
      expect(hotel.beds).toBe(HOTEL_START_BEDS + stage * HOTEL_BED_STEP);
      expect(hotelStage(hotel)).toBe(stage);
      expect(hotelFloors(hotel)).toBe(2 + 2 * stage);
      expect(game.state.economy.balance).toBe(before - HOTEL_UPGRADE_COST);
    }
    expect(hotel.beds).toBe(HOTEL_MAX_BEDS);
    expect(HOTEL_MAX_BEDS).toBe(300);
    expect(HOTEL_MAX_UPGRADES).toBe(2);
    const full = game.quote({ type: 'upgradeHotel', hotelId: id });
    expect(full.ok).toBe(false);
    expect(full.reason).toMatch(/ausgebaut/);
    expect(game.execute({ type: 'upgradeHotel', hotelId: id }).ok).toBe(false);
    expect(evaluateHotelUpgrade(game.state, 'hotel-nope').ok).toBe(false);
  });

  it('ohne genug Geld kein Ausbau', () => {
    const game = villageGame();
    game.execute({ type: 'buildHotel', position: { x: -100, z: 300 } });
    game.state.economy.balance = 1000;
    const result = game.execute({ type: 'upgradeHotel', hotelId: (game.state.hotels[0] as Hotel).id });
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/^Nicht genug Geld/) });
  });

  it('Betten, Betrieb und Wert', () => {
    const hotels = [{ beds: 100 }, { beds: 150 }];
    expect(totalBeds(hotels)).toBe(250);
    // 2 Hotels × 60 € + 250 Betten × 0,50 €
    expect(hotelOperatingCostPerHour(hotels)).toBeCloseTo(2 * 60 + 250 * 0.5, 9);
    expect(HOTEL_NIGHT_PRICE).toBe(80);
  });
});

describe('Start-Hotels', () => {
  it('drei Hotels zu je HOTEL_START_BEDS Betten in der Dorfzone, nahe am Parkplatz, ohne Kosten', () => {
    for (const seed of [1, 7, 12345, 99999]) {
      const terrain = generateTerrain(seed);
      const state = createFixtureState();
      state.parking = createParking(terrain.arrival);
      const balance = state.economy.balance;
      ensureHotels(state, terrain);
      expect(state.hotels).toHaveLength(HOTEL_START_COUNT);
      expect(totalBeds(state.hotels)).toBe(HOTEL_START_COUNT * HOTEL_START_BEDS);
      const zone = villageZone(terrain.arrival);
      for (const hotel of state.hotels) {
        expect(hotel.starter).toBe(true);
        expect(hotel.beds).toBe(HOTEL_START_BEDS);
        expect(isInVillage(zone, hotel.position, VILLAGE_MARGIN)).toBe(true);
        expect(terrain.isBuildable(hotel.position.x, hotel.position.z)).toBe(true);
        // im baumfreien Bereich um den Ankunftsort (320 m) liegen sie mit ihrer Mitte
        expect(Math.hypot(hotel.position.x - terrain.arrival.x, hotel.position.z - terrain.arrival.z)).toBeLessThan(320);
      }
      const ids = new Set(state.hotels.map((h) => h.id));
      expect(ids.size).toBe(3);
      for (let i = 0; i < state.hotels.length; i++) {
        for (let j = i + 1; j < state.hotels.length; j++) {
          const a = state.hotels[i] as Hotel;
          const b = state.hotels[j] as Hotel;
          expect(hotelsTooClose(a, b)).toBe(false);
        }
      }
      expect(state.economy.balance).toBe(balance);
      // zweiter Aufruf legt nichts nach
      ensureHotels(state, terrain);
      expect(state.hotels).toHaveLength(3);
    }
  });

  it('ist ein Startplatz nicht baubar, weicht das Hotel in z auf den nächsten baubaren Platz aus', () => {
    const base = createFixtureTerrain();
    const parking = createParking(base.arrival);
    const spots = starterHotelSpots(villageZone(parking.position));
    const blockedRow = spots[0]?.z ?? 0;
    // Nur ein Streifen um den ersten Startplatz (|dz| < 20) ist nicht baubar: der Kandidat mit dz = +30 ist der erste erlaubte.
    const terrain = { ...base, isBuildable: (x: number, z: number) => base.isBuildable(x, z) && !(x === spots[0]?.x && Math.abs(z - blockedRow) < 20) };
    const state = createFixtureState();
    state.parking = parking;
    ensureHotels(state, terrain);
    expect(state.hotels).toHaveLength(HOTEL_START_COUNT);
    const first = state.hotels[0] as Hotel;
    expect(first.position.x).toBe(spots[0]?.x);
    expect(first.position.z).toBe(blockedRow + 30);
    expect(terrain.isBuildable(first.position.x, first.position.z)).toBe(true);
  });

  it('A1-19 (Ist-Verhalten): findet kein Kandidat baubaren Grund, bleibt das Hotel am Startplatz (keine Ablehnung, keine Verschiebung)', () => {
    const base = createFixtureTerrain();
    const parking = createParking(base.arrival);
    const spots = starterHotelSpots(villageZone(parking.position));
    const state = createFixtureState();
    state.parking = parking;
    ensureHotels(state, { ...base, isBuildable: () => false });
    expect(state.hotels).toHaveLength(HOTEL_START_COUNT);
    expect(state.hotels.map((h) => h.position)).toEqual(spots.slice(0, HOTEL_START_COUNT));
  });

  it('ohne Parkplatz entstehen keine Hotels', () => {
    const state = createFixtureState();
    ensureHotels(state, createFixtureTerrain());
    expect(state.hotels).toHaveLength(0);
  });

  it('der Eingang liegt vor der Front und dreht mit dem Hotel', () => {
    const hotel = { position: { x: 10, z: 20 } };
    const door = hotelDoor(hotel);
    expect(door.x).toBeCloseTo(10, 6);
    expect(door.z).toBeGreaterThan(20);
    const turned = hotelDoor({ ...hotel, rotation: Math.PI / 2 });
    expect(turned.x).toBeGreaterThan(10);
    expect(turned.z).toBeCloseTo(20, 6);
  });
});

describe('Hotel abreißen', () => {
  it('Start-Hotels lassen sich nicht abreißen, nur ausbauen', () => {
    const game = villageGame();
    ensureHotels(game.state, game.terrain);
    const starter = game.state.hotels[0] as Hotel;
    const quote = game.quote({ type: 'demolish', targetId: starter.id });
    expect(quote).toEqual({ ok: false, cost: 0, reason: HOTEL_DEMOLISH_REASON });
    expect(game.execute({ type: 'demolish', targetId: starter.id }).ok).toBe(false);
    expect(game.state.hotels).toHaveLength(HOTEL_START_COUNT);
  });

  it('gebaute Hotels: ein Viertel des Wertes (Bau und Ausbau) kommt zurück', () => {
    const game = villageGame();
    game.execute({ type: 'buildHotel', position: { x: -100, z: 300 } });
    const hotel = game.state.hotels[0] as Hotel;
    game.execute({ type: 'upgradeHotel', hotelId: hotel.id });
    const value = HOTEL_BUILD_COST + HOTEL_UPGRADE_COST;
    expect(hotelRefund(hotel)).toBe(Math.round(value * 0.25));
    const before = game.state.economy.balance;
    expect(game.quote({ type: 'demolish', targetId: hotel.id })).toEqual({ ok: true, cost: -hotelRefund(hotel) });
    expect(game.execute({ type: 'demolish', targetId: hotel.id }).ok).toBe(true);
    expect(game.state.hotels).toHaveLength(0);
    expect(game.state.economy.balance).toBe(before + hotelRefund(hotel));
  });

  it('Hotels lassen sich umbenennen', () => {
    const game = villageGame();
    game.execute({ type: 'buildHotel', position: { x: -100, z: 300 } });
    const hotel = game.state.hotels[0] as Hotel;
    expect(game.execute({ type: 'renameObject', id: hotel.id, name: 'Alpenblick' }).ok).toBe(true);
    expect(hotel.name).toBe('Alpenblick');
  });
});

describe('Speichern und Laden mit Hotels', () => {
  it('Hotels und Betten bleiben beim Rundlauf erhalten; Spielstände ohne hotels werden abgelehnt', () => {
    const game = villageGame();
    ensureHotels(game.state, game.terrain);
    game.execute({ type: 'upgradeHotel', hotelId: (game.state.hotels[0] as Hotel).id });
    const store = createMemoryStore();
    expect(saveGame(store, 'h', 'h', 'H', game.state, 0).ok).toBe(true);
    const raw = store.getItem('ski-sim:save:h');
    if (raw === null) throw new Error('Spielstand fehlt');
    const loaded = parseSave(raw);
    if (!loaded.ok) throw new Error(loaded.reason);
    expect(loaded.state.hotels).toEqual(game.state.hotels);
    expect(totalBeds(loaded.state.hotels)).toBe(HOTEL_START_COUNT * HOTEL_START_BEDS + HOTEL_BED_STEP);
    const parsed = JSON.parse(raw) as { state: Record<string, unknown> };
    delete parsed.state['hotels'];
    expect(parseSave(JSON.stringify(parsed)).ok).toBe(false);
  });
});
