// Text (`networkSignature`) und Zahlen (`networkHash`) des Netzschlüssels reagieren auf
// dieselben Eingaben, und zwar auf jede einzelne.
import { describe, expect, it } from 'vitest';
import { createFixtureState } from '../core/testing/fixture';
import type { GameState, Lift } from '../core/state';
import { networkHash, networkSignature } from './network';

type Mutation = readonly [name: string, mutate: (state: GameState) => void];

/** Zustand mit einer Gondel samt Mittelstation, damit auch deren Eingaben veränderbar sind. */
function base(): GameState {
  const state = createFixtureState();
  const first = state.lifts[0] as Lift;
  state.lifts.push({ ...first, id: 'lift-9', type: 'gondola', bottom: { x: 100, z: 250 }, middle: { x: 100, z: 50 }, top: { x: 100, z: -150 } });
  state.pistes.push({ id: 'piste-9', points: [{ x: 100, z: -150 }, { x: 110, z: 0 }, { x: 100, z: 240 }], difficulty: 'blue', width: 20, builtAt: 0, condition: 100 });
  return state;
}

const lift = (state: GameState): Lift => state.lifts[1] as Lift;

const MUTATIONS: readonly Mutation[] = [
  ['Lift-Id', (s) => void (s.lifts[0] = { ...(s.lifts[0] as Lift), id: 'lift-x' })],
  ['Lifttyp', (s) => void (s.lifts[0] = { ...(s.lifts[0] as Lift), type: 'chair6' })],
  ['Talstation x', (s) => void (lift(s).bottom = { ...lift(s).bottom, x: 120 })],
  ['Talstation z', (s) => void (lift(s).bottom = { ...lift(s).bottom, z: 260 })],
  ['Bergstation x', (s) => void (lift(s).top = { ...lift(s).top, x: 120 })],
  ['Bergstation z', (s) => void (lift(s).top = { ...lift(s).top, z: -160 })],
  ['Mittelstation x', (s) => void (lift(s).middle = { x: 120, z: 50 })],
  ['Mittelstation z', (s) => void (lift(s).middle = { x: 100, z: 60 })],
  ['Mittelstation entfernt', (s) => void (s.lifts[1] = (({ middle: _middle, ...rest }) => rest)(lift(s)))],
  ['Talfahrt gesperrt', (s) => void (lift(s).descentAllowed = false)],
  ['Pisten-Id', (s) => void (s.pistes[1] = { ...(s.pistes[1] as GameState['pistes'][number]), id: 'piste-x' })],
  ['Pistenbreite', (s) => void ((s.pistes[1] as GameState['pistes'][number]).width = 25)],
  ['Pistenpunkt x', (s) => void ((s.pistes[1] as GameState['pistes'][number]).points[1] = { x: 130, z: 0 })],
  ['Pistenpunkt z', (s) => void ((s.pistes[1] as GameState['pistes'][number]).points[1] = { x: 110, z: 20 })],
  ['Zahl der Pistenpunkte', (s) => void (s.pistes[1] as GameState['pistes'][number]).points.push({ x: 100, z: 250 })],
  ['Pistenpunkt vertauscht', (s) => void (s.pistes[1] as GameState['pistes'][number]).points.reverse()],
  ['Lift entfernt', (s) => void s.lifts.pop()],
  ['Piste entfernt', (s) => void s.pistes.pop()],
];

describe('Netzschlüssel: Text und Zahlen aus denselben Eingaben', () => {
  it('gleiche Eingaben ergeben gleichen Text und gleiche Zahlen', () => {
    expect(networkSignature(base())).toBe(networkSignature(base()));
    expect(networkHash(base())).toEqual(networkHash(base()));
  });

  for (const [name, mutate] of MUTATIONS) {
    it(`Änderung „${name}“ ändert Text und Zahlen`, () => {
      const after = base();
      mutate(after);
      expect(networkSignature(after), 'Text').not.toBe(networkSignature(base()));
      expect(networkHash(after), 'Zahlen').not.toEqual(networkHash(base()));
    });
  }

  it('Revision des Geländes ändert beide; der abgerissene Bau nur den Text (Zahlen kennen ihn nicht)', () => {
    expect(networkSignature(base(), undefined, 1)).not.toBe(networkSignature(base(), undefined, 0));
    expect(networkHash(base(), 1)).not.toEqual(networkHash(base(), 0));
    expect(networkSignature(base(), 'lift-1')).not.toBe(networkSignature(base()));
  });
});
