import { describe, expect, it } from 'vitest';
import { AVERAGE_STAY_HOURS, createParking, GUESTS_PER_CAR } from '../core/parking';
import { createFixtureGame } from '../core/testing/fixture';
import { arrivalsLimits, LIFT_ARRIVALS_FACTOR, MAX_ARRIVALS_PER_HOUR, targetArrivalsPerHour } from './demand';

function fixture() {
  const game = createFixtureGame();
  const lift = game.state.lifts[0];
  const piste = game.state.pistes[0];
  if (!lift || !piste) throw new Error('Fixture unvollständig');
  game.state.economy.ticketPrice = 60;
  game.state.satisfaction = 75;
  return { state: game.state, lift, piste };
}

describe('arrivalsLimits: Aufschlüsselung', () => {
  it('liefert denselben Zielwert wie targetArrivalsPerHour und die engste Menge als Basis', () => {
    const { state, lift } = fixture();
    const limits = arrivalsLimits(state);
    expect(limits.target).toBe(targetArrivalsPerHour(state));
    expect(limits.base).toBeCloseTo(Math.min(limits.liftLimit, limits.pisteLimit, limits.feederLimit), 9);
    expect(limits.liftLimit).toBeCloseTo(LIFT_ARRIVALS_FACTOR * lift.capacityPerMinute * 60, 9);
    expect(limits.demand).toBeCloseTo(
      limits.base * limits.factors.variety * limits.factors.price * limits.factors.satisfaction * limits.factors.condition * limits.factors.difficulty,
      9,
    );
    expect(limits.target).toBeCloseTo(limits.demand, 9);
    expect(limits.parkingLimit).toBe(Infinity);
    expect(limits.hasFeeder).toBe(true);
  });

  it('nennt die Pistenlänge, wenn Lifte reichlich da sind, die Liftkapazität im umgekehrten Fall', () => {
    const { state, lift, piste } = fixture();
    state.satisfaction = 100;
    state.pistes.length = 0;
    state.pistes.push({ ...piste, difficulty: 'blue' });
    lift.capacityPerMinute = 200;
    const pisteBound = arrivalsLimits(state);
    expect(pisteBound.bottleneck).toBe('piste');
    expect(pisteBound.limiters[0]).toBe('piste');
    lift.capacityPerMinute = 1;
    for (let i = 0; i < 5; i++) state.pistes.push({ ...piste, id: `piste-x${i}`, difficulty: 'blue' });
    const liftBound = arrivalsLimits(state);
    expect(liftBound.bottleneck === 'lift' || liftBound.bottleneck === 'feeder').toBe(true);
    expect(liftBound.limiters[0]).toBe(liftBound.bottleneck);
  });

  it('meldet Faktoren unter 0,9, der kleinste zuerst, aber nicht den Schwierigkeitsgrad', () => {
    const { state, lift, piste } = fixture();
    // Mengen ausgeglichen machen, damit keine Mengen-Bremse zählt: Lift/Zubringer groß, Piste groß
    lift.capacityPerMinute = 100;
    piste.width = 300;
    state.economy.ticketPrice = 180; // Preisfaktor etwa 0,18
    state.satisfaction = 20; // Faktor 0,56
    state.difficulty = 'hard';
    const limits = arrivalsLimits(state);
    const weak = limits.limiters.filter((l) => l !== 'lift' && l !== 'piste' && l !== 'feeder');
    expect(weak[0]).toBe('price');
    expect(weak).toContain('satisfaction');
    expect(limits.limiters).not.toContain('difficulty' as never);
    expect(limits.factors.difficulty).toBeLessThan(1);
  });

  it('ist 0 mit Grund „kein Zubringer“, wenn es keinen Zubringer-Lift gibt', () => {
    const { state, lift } = fixture();
    lift.feeder = false;
    const limits = arrivalsLimits(state);
    expect(limits.target).toBe(0);
    expect(limits.hasFeeder).toBe(false);
    expect(limits.limiters).toEqual(['noFeeder']);
  });

  it('nennt den Parkplatz, wenn er den Andrang kappt', () => {
    const { state } = fixture();
    state.parking = createParking({ x: 0, z: 400 });
    state.parking.capacity = 5;
    const limits = arrivalsLimits(state);
    expect(limits.target).toBeCloseTo((5 * GUESTS_PER_CAR) / AVERAGE_STAY_HOURS, 9);
    expect(limits.parkingLimit).toBeCloseTo(limits.target, 9);
    expect(limits.limiters).toEqual(['parking']);
  });
});

describe('arrivalsLimits: Höchstandrang 2400', () => {
  it('begrenzt auf MAX_ARRIVALS_PER_HOUR und nennt ihn als Bremse', () => {
    const { state, lift, piste } = fixture();
    expect(MAX_ARRIVALS_PER_HOUR).toBe(2400);
    lift.capacityPerMinute = 100_000;
    piste.width = 100_000;
    state.satisfaction = 100;
    const limits = arrivalsLimits(state);
    expect(limits.demand).toBeGreaterThan(MAX_ARRIVALS_PER_HOUR);
    expect(limits.target).toBe(MAX_ARRIVALS_PER_HOUR);
    expect(limits.limiters).toEqual(['max']);
  });

  it('liegt der Parkplatz noch unter dem Höchstandrang, ist er die Bremse', () => {
    const { state, lift, piste } = fixture();
    lift.capacityPerMinute = 100_000;
    piste.width = 100_000;
    state.parking = createParking({ x: 0, z: 400 });
    state.parking.capacity = 100;
    const limits = arrivalsLimits(state);
    expect(limits.parkingLimit).toBeLessThan(MAX_ARRIVALS_PER_HOUR);
    expect(limits.limiters).toEqual(['parking']);
  });
});
