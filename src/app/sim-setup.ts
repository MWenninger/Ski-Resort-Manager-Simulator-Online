// Aufbau der Simulation ohne Darstellung: Module, Startzustand und die gemeinsame Startfolge
// (Gelände, Parkplatz, Start-Hotels, Spiel, Module). Zieht weder `three` noch eine Ansicht herein;
// die Spielsitzung (`session.ts`) und die Test-Hilfe (`testing/test-resort.ts`) benutzen dieselbe Folge.
import { DEFAULT_DIFFICULTY, DIFFICULTIES, type GameDifficulty } from '../core/difficulty';
import { Game, type SimModule } from '../core/game';
import { ensureHotels } from '../core/hotel';
import { ensureParking } from '../core/parking';
import { createInitialState } from '../core/initial-state';
import { type GameState } from '../core/state';
import type { Terrain } from '../core/terrain';
import { syncTerrain } from '../core/terrain-edits';
import { createEconomyModule, DEFAULT_TICKET_PRICE } from '../economy';
import { createResortModule } from '../resort';
import { createSkiersModule } from '../skiers';
import { generateTerrain } from '../terrain';

/** Simulationsmodule in Tick-Reihenfolge: erst Anlagen, dann Gäste, dann Buchungen. */
export function createSimModules(): SimModule[] {
  return [createResortModule(), createSkiersModule(), createEconomyModule()];
}

export function createNewGameState(seed: number, difficulty: GameDifficulty = DEFAULT_DIFFICULTY): GameState {
  return createInitialState(seed, { balance: DIFFICULTIES[difficulty].startBalance, ticketPrice: DEFAULT_TICKET_PRICE }, difficulty);
}

export interface StartGameOptions {
  /** Start-Hotels im Skidorf anlegen; Standard `true`. Tests ohne Hotels übergeben `false`. */
  hotels?: boolean;
  /** Fertiges Gelände zum Seed des Zustands statt neu zu erzeugen (nur Tests: zwischengespeicherter Berg, `testing/mountain.ts`). */
  terrain?: Terrain;
}

/**
 * Startfolge eines Spiels aus einem Zustand (neues Spiel oder geladener Spielstand): Gelände aus dem Seed, Änderungsschicht
 * (Terraforming) übernehmen, bevor irgendetwas Höhen abfragt, Parkplatz am Ankunftspunkt anlegen, Start-Hotels, dann
 * `Game` anlegen und alle Simulationsmodule anmelden.
 */
export function startGame(state: GameState, options: StartGameOptions = {}): { game: Game; terrain: Terrain } {
  const { hotels = true } = options;
  const terrain = options.terrain ?? generateTerrain(state.seed);
  syncTerrain(terrain, state);
  ensureParking(state, terrain);
  if (hotels) ensureHotels(state, terrain);
  const game = new Game(state, terrain);
  for (const module of createSimModules()) game.register(module);
  return { game, terrain };
}
