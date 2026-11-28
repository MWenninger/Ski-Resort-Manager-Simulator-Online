import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../core/events';
import { Game } from '../core/game';
import { createParking, GUESTS_PER_CAR, PARKING_BLOCK_DEPTH, PARKING_FEE } from '../core/parking';
import { createFixtureGame } from '../core/testing/fixture';
import { createEconomyModule } from '../economy';
import { createSkiersModule } from './index';
import { buildNetwork } from './network';
import { guestPosition } from './sim';
import { recordEvents, runSeconds } from '../testing/helpers';

function setup(arrivalsPerHour: number): { game: Game; events: GameEvent[] } {
  const game = createFixtureGame();
  game.state.parking = createParking({ x: 0, z: 400 });
  game.register(createSkiersModule());
  game.state.economy.arrivalsPerHour = arrivalsPerHour;
  const events = recordEvents(game);
  return { game, events };
}

describe('Gäste und Parkplatz', () => {
  it('kommen auf dem Parkplatz an und gehen geradeaus zur Talstation', () => {
    const { game, events } = setup(300);
    runSeconds(game, 40);
    const arrived = events.filter((e) => e.type === 'guestArrived');
    expect(arrived.length).toBeGreaterThan(0);
    const radius = PARKING_BLOCK_DEPTH / 2;
    const first = game.state.guests[0];
    expect(first).toBeDefined();
    // Die Talstation liegt weit vom Parkplatz (z = 250): Gäste verlassen die Parkfläche Richtung Berg, ohne Wegpunkte.
    const net = buildNetwork(game.state, game.terrain);
    expect(game.state.guests.some((g) => guestPosition(game.terrain, net, g, game.state.time).z < 400 - radius)).toBe(true);
    runSeconds(game, 600);
    expect(events.some((e) => e.type === 'guestBoardedLift')).toBe(true);
  });

  it('ohne Zubringer-Lift kommen keine Gäste', () => {
    const { game, events } = setup(300);
    for (const lift of game.state.lifts) lift.feeder = false;
    runSeconds(game, 300);
    expect(events.filter((e) => e.type === 'guestArrived')).toHaveLength(0);
    expect(game.state.guests).toHaveLength(0);
  });

  it('bei vollem Parkplatz kommen keine weiteren Gäste, und die Zufriedenheit sinkt leicht', () => {
    const { game, events } = setup(3000);
    game.state.parking = { position: { x: 0, z: 400 }, capacity: 5 };
    // Ankünfte schneller als Abfahrten; Lift abschalten, damit niemand weggeht.
    const limit = 5 * GUESTS_PER_CAR;
    const before = game.state.satisfaction;
    runSeconds(game, 200);
    expect(game.state.guests.length).toBeLessThanOrEqual(limit);
    expect(game.state.guests.length).toBe(limit);
    expect(events.some((e) => e.type === 'guestTurnedAway')).toBe(true);
    expect(game.state.satisfaction).toBeLessThan(before);
  });

  it('Parkgebühr: 6 € je Auto (ein Auto je 3 Gäste), als eigener Buchungsgrund', () => {
    const { game } = setup(300);
    game.register(createEconomyModule());
    game.state.economy.arrivalsPerHour = 300;
    const bookings: { amount: number; reason: string }[] = [];
    game.events.on('moneyChanged', (e) => bookings.push({ amount: e.delta, reason: e.reason }));
    runSeconds(game, 180);
    const arrived = game.state.economy.today.guests;
    const fees = bookings.filter((b) => b.reason === 'parking');
    expect(arrived).toBeGreaterThan(8);
    expect(fees.every((b) => b.amount === PARKING_FEE)).toBe(true);
    expect(fees.length).toBe(Math.floor(arrived / GUESTS_PER_CAR));
    expect(game.state.economy.today.parkingIncome).toBe(fees.length * PARKING_FEE);
  });
});
