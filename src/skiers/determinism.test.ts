import { describe, expect, it } from 'vitest';
import { DAY_SECONDS, OPEN_SECONDS } from '../core/day';
import type { Game } from '../core/game';
import { createParking } from '../core/parking';
import type { GameState } from '../core/state';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { expectResumeEqual, newGame, roundTripState, runUntil } from '../testing/helpers';

/** Spiel aus einem Zustand mit Gästen und Wirtschaft auf dem Fixture-Hang. */
function createGame(state: GameState): Game {
  return newGame(state, createFixtureTerrain(), 'skiers', 'economy');
}

/** Fixture mit Parkplatz, damit Gäste ankommen und Parkgebühr zahlen. */
function createStartState(): GameState {
  const state = createFixtureState();
  state.parking = createParking({ x: 0, z: 400 });
  return state;
}

describe('Speichern und Laden ändert den Verlauf nicht', () => {
  it('nach Speichern und Laden mitten am Tag läuft das Spiel genauso weiter wie ohne Unterbrechung', () => {
    const { uninterrupted } = expectResumeEqual({
      build: () => createGame(createStartState()),
      resume: createGame,
      // Mitten am ersten Skitag speichern, absichtlich nicht auf einer runden Sekundenzahl.
      saveAt: OPEN_SECONDS + 2 * 3600 + 7,
      // Weiter bis in den zweiten Skitag (über Betriebsschluss, Tagesabrechnung und Nacht).
      endAt: DAY_SECONDS + OPEN_SECONDS + 3600,
      beforeSave: (interrupted) => {
        expect(interrupted.state.guests.length).toBeGreaterThan(0);
        // Ein Bruchteil einer Ankunft steht aus und muss den Speicherstand überleben.
        expect(interrupted.state.arrivalCarry ?? 0).toBeGreaterThan(0);
      },
    });
    expect(uninterrupted.state.season.totals.guests).toBeGreaterThan(0);
  }, 30_000);

  it('ältere Spielstände ohne arrivalCarry laden und laufen weiter (fehlt = 0)', () => {
    const game = createGame(createStartState());
    runUntil(game, OPEN_SECONDS + 600);
    const { arrivalCarry: _carry, ...withoutCarry } = game.state;
    const loaded = roundTripState(withoutCarry, 'alt');
    expect(loaded.arrivalCarry).toBeUndefined();
    const resumed = createGame(loaded);
    runUntil(resumed, OPEN_SECONDS + 1200);
    expect(resumed.state.arrivalCarry).toBeGreaterThanOrEqual(0);
    expect(resumed.state.arrivalCarry).toBeLessThan(1);
  });
});
