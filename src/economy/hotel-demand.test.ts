// Andrang mit Hotels: Betten-Bremse, Aufteilung in Tages- und Hotelgäste, Abwärtskompatibilität ohne Hotels.
import { describe, expect, it } from 'vitest';
import { LODGING_SHARE, totalBeds } from '../core/hotel';
import { AVERAGE_STAY_HOURS, createParking, parkingGuestLimit } from '../core/parking';
import type { Hotel } from '../core/state';
import { createFixtureGame } from '../core/testing/fixture';
import { arrivalsLimits, MAX_ARRIVALS_PER_HOUR, targetArrivalsPerHour } from './demand';
import { arrivalsLine, arrivalsRows } from '../ui/arrivals-text';

function hotel(id: string, beds: number): Hotel {
  return { id, name: id, position: { x: -100, z: 300 }, beds, builtAt: 0 };
}

/** Fixture mit viel Angebot: der Andrang (`demand`) liegt weit über Parkplatz und Betten. */
function plentyState() {
  const game = createFixtureGame();
  const state = game.state;
  const lift = state.lifts[0];
  const piste = state.pistes[0];
  if (!lift || !piste) throw new Error('Fixture unvollständig');
  lift.capacityPerMinute = 100;
  state.economy.ticketPrice = 60;
  state.satisfaction = 100;
  state.pistes.length = 0;
  for (const [i, difficulty] of (['blue', 'blue', 'red', 'red', 'black'] as const).entries()) {
    state.pistes.push({ ...piste, id: `piste-p${i}`, difficulty, points: [{ x: 30 + i, z: -150 }, { x: 60, z: 0 }, { x: 30, z: 240 }] });
  }
  return state;
}

describe('arrivalsLimits ohne Hotels (wie vor der Einführung der Hotels)', () => {
  it('keine Betten-Grenze, kein Hotelanteil, Parkplatz bremst allein', () => {
    const state = plentyState();
    const open = arrivalsLimits(state);
    expect(open.bedsLimit).toBe(Infinity);
    expect(open.overnightShare).toBe(0);
    state.parking = createParking({ x: 400, z: 300 });
    const limits = arrivalsLimits(state);
    expect(limits.parkingLimit).toBeCloseTo(parkingGuestLimit(state.parking) / AVERAGE_STAY_HOURS, 9);
    expect(limits.target).toBeCloseTo(Math.min(limits.demand, limits.parkingLimit, MAX_ARRIVALS_PER_HOUR), 9);
    expect(limits.overnightShare).toBe(0);
    expect(limits.limiters).toEqual(['parking']);
  });
});

describe('arrivalsLimits mit Hotels', () => {
  it('Hotelgäste sind LODGING_SHARE der Nachfrage; Betten bremsen nur ihren Anteil', () => {
    const state = plentyState();
    state.parking = createParking({ x: 400, z: 300 });
    state.hotels.push(hotel('h1', 100), hotel('h2', 100), hotel('h3', 100));
    const limits = arrivalsLimits(state);
    expect(limits.bedsLimit).toBeCloseTo(300 / AVERAGE_STAY_HOURS, 9);
    const day = Math.min(limits.demand * (1 - LODGING_SHARE), limits.parkingLimit);
    const night = Math.min(limits.demand * LODGING_SHARE, limits.bedsLimit);
    expect(limits.target).toBeCloseTo(Math.min(MAX_ARRIVALS_PER_HOUR, day + night), 9);
    expect(limits.overnightShare).toBeCloseTo(night / (day + night), 9);
    expect(targetArrivalsPerHour(state)).toBe(limits.target);
  });

  it('fehlen Betten, heißt die Bremse „Betten“ und der Andrang sinkt; mit mehr Betten steigt er wieder', () => {
    const state = plentyState();
    state.parking = createParking({ x: 400, z: 300 });
    state.parking.capacity = 2000; // Parkplatz bremst nicht
    state.hotels.push(hotel('h1', 100));
    const few = arrivalsLimits(state);
    expect(few.limiters).toEqual(['beds']);
    expect(few.target).toBeLessThan(few.demand);
    state.hotels.push(hotel('h2', 200), hotel('h3', 200));
    const many = arrivalsLimits(state);
    expect(many.target).toBeGreaterThan(few.target);
    expect(totalBeds(state.hotels)).toBe(500);
  });

  it('ist der Parkplatz der Engpass, bleibt er die genannte Bremse; Hotelgäste stützen den Andrang', () => {
    const state = plentyState();
    state.parking = createParking({ x: 400, z: 300 });
    state.parking.capacity = 10;
    state.hotels.push(hotel('h1', 200), hotel('h2', 200), hotel('h3', 200));
    const limits = arrivalsLimits(state);
    expect(limits.limiters).toEqual(['parking']);
    // Mit Hotels kommen mehr Gäste als der winzige Parkplatz allein erlauben würde.
    const parkOnly = parkingGuestLimit(state.parking) / AVERAGE_STAY_HOURS;
    expect(limits.target).toBeGreaterThan(parkOnly);
  });

  it('Anzeige: Zeile „begrenzt durch: Betten“ und Tabellenzeile', () => {
    const state = plentyState();
    state.parking = createParking({ x: 400, z: 300 });
    state.parking.capacity = 2000;
    state.hotels.push(hotel('h1', 100));
    const limits = arrivalsLimits(state);
    const line = arrivalsLine(limits);
    expect(line.visible).toBe(true);
    expect(line.value).toBe('Betten');
    expect(line.title).toMatch(/Hotels/);
    const rows = arrivalsRows(limits);
    const beds = rows.find((r) => r.label === 'Betten (Hotelgäste)');
    expect(beds?.limiting).toBe(true);
    expect(rows.some((r) => r.label === 'Parkplatz (Tagesgäste)')).toBe(true);
    // ohne Hotels keine Zeile
    state.hotels.length = 0;
    expect(arrivalsRows(arrivalsLimits(state)).some((r) => r.label.startsWith('Betten'))).toBe(false);
  });
});
