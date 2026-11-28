// Neuer Spielstand (aus `state.ts` ausgelagert): hält `state.ts` frei von Laufzeit-Importen.
import { OPEN_SECONDS } from './day';
import { DEFAULT_DIFFICULTY, type GameDifficulty } from './difficulty';
import { createLand } from './land';
import { createDayAccumulator, createSeason, START_MOOD, STATE_VERSION, type GameState, type InitialEconomy } from './state';

/** Neuer, leerer Spielstand für einen Seed. Startwerte der Wirtschaft kommen aus `src/economy/`. */
export function createInitialState(seed: number, economy: InitialEconomy, difficulty: GameDifficulty = DEFAULT_DIFFICULTY): GameState {
  return {
    version: STATE_VERSION,
    seed,
    difficulty,
    rngState: seed ^ 0x5f3759df,
    // Neues Spiel: Tag 1, 8:30 Uhr (OPEN_SECONDS in day.ts)
    time: OPEN_SECONDS,
    speed: 1,
    nextId: 1,
    lifts: [],
    pistes: [],
    huts: [],
    garages: [],
    hotels: [],
    guests: [],
    satisfaction: START_MOOD,
    season: createSeason(1, 1),
    economy: {
      balance: economy.balance,
      ticketPrice: economy.ticketPrice,
      arrivalsPerHour: 0,
      history: [],
      totalIncome: 0,
      totalExpenses: 0,
      loan: 0,
      today: createDayAccumulator(1),
      dayHistory: [],
    },
    terrain: { revision: 0, deltas: {} },
    land: createLand(),
  };
}
