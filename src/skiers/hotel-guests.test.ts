// Hotelgäste: Ankunft am Hotel, Aufteilung Tag-/Hotelgäste, Betten- und Parkplatzgrenze, Abreise über das Hotel,
// Übernachtungs-Einnahme bei Betriebsschluss, Speichern und Laden.
import { describe, expect, it } from 'vitest';
import { CLOSE_SECONDS, DAY_SECONDS, OPEN_SECONDS } from '../core/day';
import type { GameEvent } from '../core/events';
import { Game } from '../core/game';
import { ensureHotels, HOTEL_DEPTH, HOTEL_DOOR_OFFSET, HOTEL_NIGHT_PRICE, hotelDoor, lodgedGuestCount } from '../core/hotel';
import { createParking, GUESTS_PER_CAR, PARKING_FEE, parkingGuestCount } from '../core/parking';
import type { Guest, Hotel } from '../core/state';
import { createFixtureGame, createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createEconomyModule } from '../economy';
import { createSkiersModule } from './index';
import { expectResumeEqual, newGame, recordEvents, registerModules, runSeconds } from '../testing/helpers';

/** Nur die Gäste-Simulation, Parkplatz bei x = 400 und die drei Start-Hotels; Anteil der Hotelgäste und Andrang von Hand. */
function setup(options: { share: number; arrivalsPerHour: number }): { game: Game; events: GameEvent[]; hotels: Hotel[] } {
  const game = createFixtureGame();
  game.state.parking = createParking({ x: 400, z: 300 });
  ensureHotels(game.state, game.terrain);
  game.register(createSkiersModule());
  game.state.economy.arrivalsPerHour = options.arrivalsPerHour;
  game.state.economy.overnightShare = options.share;
  const events = recordEvents(game);
  return { game, events, hotels: game.state.hotels };
}

describe('Hotelgäste: Ankunft', () => {
  it('erscheinen am Hotel (nicht auf dem Parkplatz) und gehen zu Fuß zur Talstation', () => {
    const { game, events, hotels } = setup({ share: 1, arrivalsPerHour: 600 });
    runSeconds(game, 30);
    const guests = game.state.guests;
    expect(guests.length).toBeGreaterThan(0);
    for (const guest of guests) {
      expect(guest.hotelId).toBeDefined();
      const hotel = hotels.find((h) => h.id === guest.hotelId) as Hotel;
      const door = hotelDoor(hotel);
      // Startpunkt der Bewegung: am Eingang des eigenen Hotels (± 8 m in x, ± 3 m in z)
      const start = guest.activity.kind === 'walking' ? (guest.activity.from ?? guest.position) : guest.position;
      expect(Math.abs(start.x - door.x)).toBeLessThanOrEqual(8.001);
      expect(Math.abs(start.z - door.z)).toBeLessThanOrEqual(3.001);
    }
    const walking = guests.find((g) => g.activity.kind === 'walking');
    expect(walking?.activity.kind === 'walking' && Math.hypot(walking.activity.target.x - 0, walking.activity.target.z - 250)).toBeLessThan(30);
    expect(events.filter((e) => e.type === 'guestArrived' && e.hotelId !== undefined).length).toBe(guests.length);
    runSeconds(game, 1500);
    expect(events.some((e) => e.type === 'guestBoardedLift')).toBe(true);
  });

  it('ist das Hotel gedreht, erscheinen die Gäste trotzdem vor der Front und nicht im Gebäude', () => {
    const { game, hotels } = setup({ share: 1, arrivalsPerHour: 900 });
    for (const hotel of hotels) hotel.rotation = Math.PI / 2;
    runSeconds(game, 120);
    expect(game.state.guests.length).toBeGreaterThan(10);
    for (const guest of game.state.guests) {
      const hotel = hotels.find((h) => h.id === guest.hotelId) as Hotel;
      const start = guest.activity.kind === 'walking' ? (guest.activity.from ?? guest.position) : guest.position;
      // Front zeigt nach +x: um die Tür (`HOTEL_DEPTH / 2 + HOTEL_DOOR_OFFSET` vor der Mitte) höchstens 3 m davor/dahinter, also vor dem Gebäude; seitlich höchstens 8 m
      const front = HOTEL_DEPTH / 2 + HOTEL_DOOR_OFFSET;
      expect(start.x - hotel.position.x).toBeGreaterThanOrEqual(front - 3.1);
      expect(start.x - hotel.position.x).toBeGreaterThan(HOTEL_DEPTH / 2);
      expect(start.x - hotel.position.x).toBeLessThanOrEqual(front + 3.1);
      expect(Math.abs(start.z - hotel.position.z)).toBeLessThanOrEqual(8.1);
    }
  });

  it('die Hälfte der Gäste sind Hotelgäste (gleichmäßig, ohne Würfeln)', () => {
    const { game } = setup({ share: 0.5, arrivalsPerHour: 360 });
    runSeconds(game, 1800);
    const total = game.state.guests.length;
    expect(total).toBeGreaterThan(100);
    const lodged = lodgedGuestCount(game.state.guests);
    expect(Math.abs(lodged / total - 0.5)).toBeLessThan(0.03);
    expect(game.state.lodgingCarry ?? 0).toBeGreaterThanOrEqual(0);
    expect(game.state.lodgingCarry ?? 0).toBeLessThan(1);
  });

  it('ohne Hotelanteil (Anteil 0) bleibt alles wie bisher: nur Tagesgäste, kein lodgingCarry', () => {
    const { game } = setup({ share: 0, arrivalsPerHour: 360 });
    runSeconds(game, 600);
    expect(game.state.guests.length).toBeGreaterThan(0);
    expect(lodgedGuestCount(game.state.guests)).toBe(0);
    expect(game.state.lodgingCarry).toBeUndefined();
  });

  it('ohne Hotels im Spielstand ignoriert die Simulation den Hotelanteil', () => {
    const game = createFixtureGame();
    game.state.parking = createParking({ x: 400, z: 300 });
    game.register(createSkiersModule());
    game.state.economy.arrivalsPerHour = 360;
    game.state.economy.overnightShare = 0.5;
    runSeconds(game, 600);
    expect(game.state.guests.length).toBeGreaterThan(0);
    expect(lodgedGuestCount(game.state.guests)).toBe(0);
  });
});

describe('Betten und Parkplatz', () => {
  it('Betten voll: Hotelgäste kommen nicht (bedsFull, Zufriedenheit sinkt), Tagesgäste kommen weiter', () => {
    const { game, events, hotels } = setup({ share: 0.5, arrivalsPerHour: 1200 });
    for (const hotel of hotels) hotel.beds = 5;
    const before = game.state.satisfaction;
    runSeconds(game, 900);
    expect(lodgedGuestCount(game.state.guests)).toBeLessThanOrEqual(15);
    expect(lodgedGuestCount(game.state.guests)).toBe(15);
    expect(parkingGuestCount(game.state.guests)).toBeGreaterThan(30);
    expect(events.some((e) => e.type === 'guestTurnedAway' && e.reason === 'bedsFull')).toBe(true);
    expect(events.some((e) => e.type === 'guestTurnedAway' && e.reason === 'parkingFull')).toBe(false);
    expect(game.state.satisfaction).toBeLessThan(before);
  });

  it('der Parkplatz zählt nur Tagesgäste: Hotelgäste belegen keinen Platz', () => {
    const { game, events } = setup({ share: 0.5, arrivalsPerHour: 1500 });
    game.state.parking = { position: { x: 400, z: 300 }, capacity: 5 };
    for (const hotel of game.state.hotels) hotel.beds = 200;
    runSeconds(game, 900);
    const limit = 5 * GUESTS_PER_CAR;
    expect(parkingGuestCount(game.state.guests)).toBe(limit);
    // Hotelgäste kommen unabhängig vom vollen Parkplatz weiter
    expect(lodgedGuestCount(game.state.guests)).toBeGreaterThan(limit);
    expect(events.some((e) => e.type === 'guestTurnedAway' && e.reason === 'parkingFull')).toBe(true);
    expect(events.some((e) => e.type === 'guestTurnedAway' && e.reason === 'bedsFull')).toBe(false);
  });

  it('wählt das Hotel mit den meisten freien Betten (verteilt die Gäste)', () => {
    const { game, hotels } = setup({ share: 1, arrivalsPerHour: 900 });
    for (const hotel of hotels) hotel.beds = 100;
    runSeconds(game, 600);
    const counts = hotels.map((h) => game.state.guests.filter((g) => g.hotelId === h.id).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(counts.every((n) => n > 0)).toBe(true);
  });
});

describe('Hotelgäste: Abreise', () => {
  it('reisen über ihr Hotel ab (Ziel = Eingang des eigenen Hotels) und verschwinden dort', () => {
    const { game, events, hotels } = setup({ share: 1, arrivalsPerHour: 120 });
    runSeconds(game, 120);
    for (const guest of game.state.guests) guest.departAt = game.state.time;
    game.state.economy.arrivalsPerHour = 0;
    const seen = new Set<string>();
    for (let i = 0; i < 4000 && game.state.guests.length > 0; i++) {
      game.step(1);
      for (const guest of game.state.guests) {
        if (guest.activity.kind !== 'leaving' || seen.has(guest.id)) continue;
        seen.add(guest.id);
        const hotel = hotels.find((h) => h.id === guest.hotelId) as Hotel;
        const door = hotelDoor(hotel);
        expect(guest.activity.target).toEqual({ x: door.x, z: door.z });
      }
    }
    expect(seen.size).toBeGreaterThan(0);
    expect(game.state.guests).toHaveLength(0);
    expect(events.some((e) => e.type === 'guestLeft')).toBe(true);
  }, 30_000);

  it('ist das Hotel abgerissen, geht der Gast über den Parkplatz', () => {
    const { game } = setup({ share: 1, arrivalsPerHour: 120 });
    runSeconds(game, 120);
    const guest = game.state.guests[0] as Guest;
    expect(guest.hotelId).toBeDefined();
    const parking = game.state.parking?.position;
    game.state.hotels.length = 0;
    guest.departAt = game.state.time;
    game.state.economy.arrivalsPerHour = 0;
    let target: { x: number; z: number } | null = null;
    for (let i = 0; i < 4000 && !target; i++) {
      game.step(1);
      if (guest.activity.kind === 'leaving') target = guest.activity.target;
    }
    expect(target).toEqual(parking && { x: parking.x, z: parking.z });
  }, 30_000);
});

describe('Hotelgäste: Wirtschaft', () => {
  /** Spiel mit Wirtschaft (Andrang aus dem Angebot) und Hotels. */
  function economyGame(): Game {
    const game = createFixtureGame();
    game.state.parking = createParking({ x: 400, z: 300 });
    ensureHotels(game.state, game.terrain);
    registerModules(game, 'skiers', 'economy');
    return game;
  }

  it('Hotelgäste zahlen keine Parkgebühr: sie kommt nur von den Tagesgästen', () => {
    const game = economyGame();
    let day = 0;
    let hotel = 0;
    game.events.on('guestArrived', (e) => (e.hotelId !== undefined ? hotel++ : day++));
    while (game.state.time < OPEN_SECONDS + 3 * 3600) game.step(1);
    expect(hotel).toBeGreaterThan(20);
    expect(day).toBeGreaterThan(20);
    const income = game.state.economy.today.parkingIncome ?? 0;
    expect(income).toBe(PARKING_FEE * Math.floor(day / GUESTS_PER_CAR));
  }, 30_000);

  it('Betriebsschluss bucht 80 € je belegtem Bett: ein volles 100-Betten-Hotel bringt 8.000 €', () => {
    const state = createFixtureState();
    state.parking = createParking({ x: 400, z: 300 });
    state.hotels.push({ id: 'hotel-1', name: 'Hotel 1', position: { x: -100, z: 300 }, beds: 100, builtAt: 0 });
    for (let i = 0; i < 100; i++) {
      state.guests.push({
        id: `guest-${i}`,
        skill: 'beginner',
        activity: { kind: 'queueing', liftId: 'lift-1', since: 0 },
        position: { x: 0, y: 0, z: 250 },
        arrivedAt: 0,
        departAt: 1e9,
        runs: 0,
        hotelId: 'hotel-1',
      });
    }
    // 7 Tagesgäste daneben zahlen nichts
    for (let i = 0; i < 7; i++) {
      state.guests.push({ id: `guest-d${i}`, skill: 'beginner', activity: { kind: 'queueing', liftId: 'lift-1', since: 0 }, position: { x: 0, y: 0, z: 250 }, arrivedAt: 0, departAt: 1e9, runs: 0 });
    }
    state.time = CLOSE_SECONDS - 3;
    const game = new Game(state, createFixtureTerrain());
    game.register(createEconomyModule());
    const balance = state.economy.balance;
    const before = state.economy.totalIncome;
    for (let i = 0; i < 6; i++) game.step(1);
    expect(state.economy.dayHistory).toHaveLength(1);
    const summary = state.economy.dayHistory[0];
    expect(summary?.hotelIncome).toBe(100 * HOTEL_NIGHT_PRICE);
    expect(summary?.hotelIncome).toBe(8000);
    expect(state.economy.totalIncome - before).toBe(8000);
    expect(summary?.result).toBe(8000 - (summary?.operationCost ?? 0) - (summary?.interest ?? 0));
    expect(state.season.totals.hotelIncome).toBe(8000);
    expect(state.economy.balance).toBeGreaterThan(balance);
  });

  it('ohne Hotelgäste keine Buchung bei Betriebsschluss', () => {
    const state = createFixtureState();
    state.time = CLOSE_SECONDS - 3;
    const game = new Game(state, createFixtureTerrain());
    game.register(createEconomyModule());
    for (let i = 0; i < 6; i++) game.step(1);
    expect(state.economy.dayHistory[0]?.hotelIncome).toBeUndefined();
  });

  it('Hotelbetrieb kostet Betriebskosten nur im Skitag', () => {
    const state = createFixtureState();
    state.hotels.push({ id: 'hotel-1', name: 'Hotel 1', position: { x: -100, z: 300 }, beds: 100, builtAt: 0 });
    state.time = OPEN_SECONDS + 10;
    const game = new Game(state, createFixtureTerrain());
    game.register(createEconomyModule());
    const withHotel = state.economy.balance;
    for (let i = 0; i < 3600; i++) game.step(1);
    const cost = withHotel - state.economy.balance;
    const baseline = createFixtureState();
    baseline.time = OPEN_SECONDS + 10;
    const control = new Game(baseline, createFixtureTerrain());
    control.register(createEconomyModule());
    for (let i = 0; i < 3600; i++) control.step(1);
    const extra = cost - (withHotel - baseline.economy.balance);
    // 60 € + 100 Betten × 0,50 € je Stunde, mal Schwierigkeitsfaktor der Fixture (leicht)
    expect(extra).toBeGreaterThan(100);
    expect(extra).toBeLessThan(130);
  });
});

describe('Hotelgäste: Speichern und Laden', () => {
  function startState() {
    const state = createFixtureState();
    state.parking = createParking({ x: 400, z: 300 });
    ensureHotels(state, createFixtureTerrain());
    return state;
  }
  function createGame(state: ReturnType<typeof startState>): Game {
    return newGame(state, createFixtureTerrain(), 'skiers', 'economy');
  }

  it('Laden mitten am Tag läuft genauso weiter wie ohne Unterbrechung (mit Hotelgästen und Nachtsprung)', () => {
    const { resumed } = expectResumeEqual({
      build: () => createGame(startState()),
      resume: createGame,
      saveAt: OPEN_SECONDS + 2 * 3600 + 11,
      endAt: DAY_SECONDS + OPEN_SECONDS + 3600,
      beforeSave: (interrupted) => {
        expect(lodgedGuestCount(interrupted.state.guests)).toBeGreaterThan(0);
        expect(interrupted.state.lodgingCarry).toBeDefined();
      },
    });
    expect(resumed.state.economy.dayHistory[0]?.hotelIncome).toBeGreaterThan(0);
  }, 60_000);
});

describe('Hotelgäste ohne Hotels', () => {
  it('Gäste mit `hotelId` zählen auch dann nicht als Tagesgäste, wenn es kein Hotel mehr gibt', () => {
    const { game } = setup({ share: 1, arrivalsPerHour: 600 });
    runSeconds(game, 60);
    const lodged = game.state.guests.filter((g) => g.hotelId !== undefined).length;
    expect(lodged).toBeGreaterThan(0);
    // Kein Hotel mehr (gibt es im echten Spiel nicht: Start-Hotels lassen sich nicht abreißen), Parkplatz nur für einen Bruchteil der Gäste.
    game.state.hotels = [];
    game.state.parking = { ...createParking({ x: 400, z: 300 }), capacity: 1 };
    expect(lodged).toBeGreaterThan(GUESTS_PER_CAR);
    const before = parkingGuestCount(game.state.guests);
    runSeconds(game, 60);
    // Die Hotelgäste belegen den Parkplatz nicht: es kommen Tagesgäste bis zur Grenze, nicht null.
    expect(parkingGuestCount(game.state.guests)).toBeGreaterThan(before);
  });
});
