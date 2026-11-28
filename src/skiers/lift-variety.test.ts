// Abwechslung bei der Liftwahl : der zuletzt gefahrene Lift (`Guest.lastLiftId`) wiegt nur
// REPEAT_LIFT_WEIGHT, wenn mehr als ein Lift zur Wahl steht; ein einziger Lift bleibt immer wählbar.
import { describe, expect, it } from 'vitest';
import { createLiftUsage, type Guest, type Lift, type Piste } from '../core/state';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { runSeconds } from '../testing/helpers';
import { Game } from '../core/game';
import { createSkiersModule } from './index';
import { buildNetwork } from './network';
import { createData } from './guest-sim/data';
import { liftOptions } from './guest-sim/choice';
import { REPEAT_LIFT_WEIGHT } from './guest-sim/tuning';

const terrain = createFixtureTerrain();

function lift(id: string, x: number): Lift {
  return { id, type: 'chair4', bottom: { x, z: 300 }, top: { x, z: -300 }, capacityPerMinute: 40, speed: 5, builtAt: 0, feeder: true, usage: createLiftUsage(0) };
}

function piste(id: string, x: number): Piste {
  return { id, points: [{ x: x + 30, z: -300 }, { x: x + 30, z: 280 }], difficulty: 'red', width: 30, builtAt: 0, condition: 100 };
}

function guest(extra: Partial<Guest> = {}): Guest {
  return { id: 'g-1', skill: 'intermediate', activity: { kind: 'walking', target: { x: 0, z: 300 } }, position: { x: 0, y: 0, z: 300 }, arrivedAt: 0, departAt: 1e9, runs: 1, ...extra };
}

function twoLiftState() {
  const state = createFixtureState();
  state.lifts = [lift('lift-a', -100), lift('lift-b', 100)];
  state.pistes = [piste('piste-a', -100), piste('piste-b', 100)];
  return state;
}

describe('Liftwahl: Abwechslung', () => {
  it('der zuletzt gefahrene Lift wiegt REPEAT_LIFT_WEIGHT, der andere unverändert', () => {
    const data = createData(buildNetwork(twoLiftState(), terrain));
    const candidates = data.net.lifts.map((info) => ({ info, length: 100 }));
    const weightOf = (g: Guest, id: string): number => liftOptions(data, g, candidates, () => 1, 1, true).find((o) => o.item.info.lift.id === id)?.weight ?? 0;
    const fresh = guest();
    const repeat = guest({ lastLiftId: 'lift-a' });
    expect(REPEAT_LIFT_WEIGHT).toBeLessThan(1);
    expect(weightOf(repeat, 'lift-a')).toBeCloseTo(weightOf(fresh, 'lift-a') * REPEAT_LIFT_WEIGHT);
    expect(weightOf(repeat, 'lift-b')).toBeCloseTo(weightOf(fresh, 'lift-b'));
  });

  it('ein einziger Lift wird nie abgewertet', () => {
    const data = createData(buildNetwork(twoLiftState(), terrain));
    const only = data.net.lifts.filter((info) => info.lift.id === 'lift-a').map((info) => ({ info, length: 100 }));
    const fresh = liftOptions(data, guest(), only, () => 1, 1, true);
    const repeat = liftOptions(data, guest({ lastLiftId: 'lift-a' }), only, () => 1, 1, true);
    expect(repeat).toHaveLength(1);
    expect(repeat[0]?.weight).toBeCloseTo(fresh[0]?.weight ?? 0);
  });

  it('im Lauf merken sich Gäste den zuletzt gefahrenen Lift (echte Lift-Id)', () => {
    const game = new Game(twoLiftState(), terrain);
    game.register(createSkiersModule());
    game.state.economy.arrivalsPerHour = 600;
    runSeconds(game, 1800);
    const rode = game.state.guests.filter((g) => g.lastLiftId !== undefined);
    expect(rode.length).toBeGreaterThan(0);
    expect(rode.every((g) => g.lastLiftId === 'lift-a' || g.lastLiftId === 'lift-b')).toBe(true);
  });
});
