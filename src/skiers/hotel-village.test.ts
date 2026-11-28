// Skidorf auf dem echten Berg: Start-Hotels, Hotelgäste fahren Ski, Übernachtungs-Einnahme bei Betriebsschluss.
import { describe, expect, it } from 'vitest';
import { OPEN_SECONDS } from '../core/day';
import { ensureHotels, HOTEL_NIGHT_PRICE, HOTEL_START_BEDS, HOTEL_START_COUNT, lodgedGuestCount, occupiedBeds, totalBeds } from '../core/hotel';
import { buildTestResort } from '../testing/test-resort';

describe('Skidorf auf dem Berg', () => {
  it('Hotelgäste kommen von den Hotels, fahren Lift und Piste und bringen am Tagesende Einnahmen', () => {
    const { game, terrain, built } = buildTestResort({ sharedMountain: true, maxLifts: 2, maxHuts: 1 });
    expect(built.lifts).toBeGreaterThan(0);
    ensureHotels(game.state, terrain);
    const beds = HOTEL_START_COUNT * HOTEL_START_BEDS;
    expect(totalBeds(game.state.hotels)).toBe(beds);
    let hotelRides = 0;
    let hotelRuns = 0;
    const lodged = new Set<string>();
    game.events.on('guestArrived', (e) => e.hotelId !== undefined && lodged.add(e.guestId));
    game.events.on('guestBoardedLift', (e) => lodged.has(e.guestId) && hotelRides++);
    game.events.on('guestFinishedRun', (e) => lodged.has(e.guestId) && hotelRuns++);
    // bis kurz vor Betriebsschluss
    while (game.state.time < OPEN_SECONDS + 7.5 * 3600) game.step(1);
    expect(lodged.size).toBeGreaterThan(30);
    expect(hotelRides).toBeGreaterThan(0);
    expect(hotelRuns).toBeGreaterThan(0);
    // die Betten bleiben nie überbelegt
    expect(occupiedBeds(game.state.hotels, game.state.guests)).toBeLessThanOrEqual(totalBeds(game.state.hotels));
    expect(lodgedGuestCount(game.state.guests)).toBeLessThanOrEqual(beds);
    const sleeping = lodgedGuestCount(game.state.guests);
    while (game.state.economy.dayHistory.length === 0) game.step(1);
    const summary = game.state.economy.dayHistory[0];
    expect(summary?.hotelIncome ?? 0).toBeGreaterThan(0);
    expect(summary?.hotelIncome ?? 0).toBeLessThanOrEqual(beds * HOTEL_NIGHT_PRICE);
    expect((summary?.hotelIncome ?? 0) % HOTEL_NIGHT_PRICE).toBe(0);
    expect(sleeping).toBeGreaterThan(0);
  }, 120_000);
});
