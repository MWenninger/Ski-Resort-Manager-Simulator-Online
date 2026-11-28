// Gemeinsame Test-Hilfen (Schicht „testing“): Speicher im Arbeitsspeicher, Spiel vorspulen, Ereignisse aufzeichnen,
// Module anmelden und der Test „Speichern und Laden mitten im Lauf gleicht dem ununterbrochenen Lauf“.
// Kein `three`, kein DOM. Node-spezifisches (Umgebungsvariablen, Dateien) steht in `testing/node.ts`.
import { expect } from 'vitest';
import type { GameEvent } from '../core/events';
import { Game, type SimModule } from '../core/game';
import { createMemoryStore, parseSave, saveGame, type KeyValueStore } from '../core/save';
import type { GameState } from '../core/state';
import type { Terrain } from '../core/terrain';
import { createSimModules } from '../app/sim-setup';

// ---------------------------------------------------------------------------------------------------------------------
// Speicher

/** Speicher im Arbeitsspeicher (Ersatz für `localStorage`); derselbe wie im Spiel, wenn der Browser den Speicher sperrt. */
export { createMemoryStore };

/** Speicher, der nach `full = true` beim Schreiben wirft wie ein voller `localStorage` (QuotaExceededError). */
export interface FullableStore extends KeyValueStore {
  /** true = `setItem` wirft. */
  full: boolean;
}

export function createFullableStore(): FullableStore {
  const inner = createMemoryStore();
  const store: FullableStore = {
    full: false,
    getItem: (key) => inner.getItem(key),
    setItem: (key, value) => {
      if (store.full) throw new Error('QuotaExceededError');
      inner.setItem(key, value);
    },
    removeItem: (key) => inner.removeItem(key),
    key: (index) => inner.key(index),
    get length() {
      return inner.length;
    },
  };
  return store;
}

// ---------------------------------------------------------------------------------------------------------------------
// Spiel vorspulen und beobachten

/** Spiel um `seconds` Sekunden voranbringen (ein Schritt je Spielsekunde); `each` läuft nach jedem Schritt. */
export function runSeconds(game: Game, seconds: number, each?: () => void): void {
  for (let i = 0; i < seconds; i++) {
    game.step(1);
    each?.();
  }
}

/** Spiel bis zur Spielzeit `time` (Sekunden seit Spielbeginn) voranbringen; tut nichts, wenn sie schon erreicht ist. */
export function runUntil(game: Game, time: number): void {
  while (game.state.time < time) game.step(1);
}

/** Schritt für Schritt, bis `done()` gilt, höchstens `maxSteps` Schritte (Schutz vor Endlosschleife). */
export function stepUntil(game: Game, done: () => boolean, maxSteps = 200_000): void {
  for (let i = 0; i < maxSteps && !done(); i++) game.step(1);
}

/** Alle Ereignisse des Spiels ab jetzt in einer Liste sammeln (die Liste wächst mit). */
export function recordEvents(game: Game): GameEvent[] {
  const events: GameEvent[] = [];
  game.events.onAny((event) => events.push(event));
  return events;
}

/** Anzahl der Ereignisse einer Art. */
export function countEvents(events: readonly GameEvent[], type: GameEvent['type']): number {
  return events.filter((event) => event.type === type).length;
}

// ---------------------------------------------------------------------------------------------------------------------
// Module

export type SimModuleName = 'resort' | 'skiers' | 'economy';

/** Reihenfolge wie in `createSimModules` (`app/sim-setup.ts`); die Hilfen unten halten sie ein, egal in welcher Folge sie die Namen bekommen. */
const MODULE_ORDER: readonly SimModuleName[] = ['resort', 'skiers', 'economy'];

/**
 * Meldet die genannten Simulationsmodule beim Spiel an, immer in Tick-Reihenfolge (resort → skiers → economy).
 * Ohne Namen alle drei. Die Reihenfolge kommt aus `createSimModules`, nicht aus einer eigenen Kopie.
 */
export function registerModules(game: Game, ...names: SimModuleName[]): void {
  const wanted = new Set<SimModuleName>(names.length > 0 ? names : MODULE_ORDER);
  const modules: SimModule[] = createSimModules();
  MODULE_ORDER.forEach((name, index) => {
    const module = modules[index];
    if (wanted.has(name) && module) game.register(module);
  });
}

/** Spiel aus Zustand und Gelände; ohne Modulnamen mit allen drei Modulen (siehe `registerModules`). */
export function newGame(state: GameState, terrain: Terrain, ...names: SimModuleName[]): Game {
  const game = new Game(state, terrain);
  registerModules(game, ...names);
  return game;
}

// ---------------------------------------------------------------------------------------------------------------------
// Speichern und Laden

/** Zustand speichern und aus dem Text wieder einlesen (wie ein Spielstand auf dem Weg durch `localStorage`). */
export function roundTripState(state: GameState, slot = 'test'): GameState {
  const store = createMemoryStore();
  const saved = saveGame(store, slot, slot, 'Test', state, 0);
  if (!saved.ok) throw new Error(`Speichern fehlgeschlagen: ${saved.reason}`);
  const raw = store.getItem(`ski-sim:save:${slot}`);
  if (raw === null) throw new Error('Spielstand fehlt');
  const loaded = parseSave(raw);
  if (!loaded.ok) throw new Error(loaded.reason);
  return loaded.state;
}

export interface ResumeOptions {
  /** Baut ein frisches Spiel; zweimal aufgerufen, beide Spiele müssen gleich anfangen. */
  build: () => Game;
  /** Spiel aus einem geladenen Zustand (neues Gelände, Module anmelden). */
  resume: (state: GameState) => Game;
  /** Spielzeit, zu der gespeichert wird (absichtlich oft keine runde Sekundenzahl). */
  saveAt: number;
  /** Spielzeit, bis zu der beide Spiele danach laufen. */
  endAt: number;
  /** Prüfungen am unterbrochenen Spiel vor dem Speichern (zum Beispiel „es gibt Gäste“). */
  beforeSave?: (interrupted: Game) => void;
  /**
   * `false`: Kein eigenes Vergleichsspiel; das unterbrochene Spiel läuft nach dem Speichern selbst weiter und gilt als
   * ununterbrochen (spart die Rechenzeit bis `saveAt` bei teuren Aufbauten). Standard `true`.
   */
  independentReference?: boolean;
  /** Zusätzlich alle so viele Spielsekunden (nur mit `independentReference: false`) beide Zustände vergleichen. */
  compareEvery?: number;
}

export interface ResumeResult {
  /** Das ununterbrochene Spiel (bei `independentReference: false` das unterbrochene, das weiterläuft). */
  uninterrupted: Game;
  /** Das aus dem Spielstand geladene und weitergelaufene Spiel. */
  resumed: Game;
}

/**
 * Speichern und Laden mitten im Lauf ändert den Verlauf nicht: baut zwei gleiche Spiele, lässt das eine bis `saveAt`
 * laufen, speichert, lädt in ein neues Spiel und lässt beides bis `endAt` laufen. Zeit, Zufallszustand, Kontostand,
 * Gäste und der ganze Zustand müssen gleich sein. Gibt beide Spiele für weitere Prüfungen zurück.
 */
export function expectResumeEqual(options: ResumeOptions): ResumeResult {
  const { build, resume, saveAt, endAt, beforeSave, independentReference = true, compareEvery } = options;
  const interrupted = build();
  const reference = independentReference ? build() : interrupted;
  if (independentReference) expect(JSON.stringify(interrupted.state), 'beide Spiele müssen gleich anfangen').toBe(JSON.stringify(reference.state));

  runUntil(interrupted, saveAt);
  beforeSave?.(interrupted);
  const resumed = resume(roundTripState(interrupted.state));

  if (independentReference) {
    runUntil(reference, endAt);
    runUntil(resumed, endAt);
  } else {
    while (interrupted.state.time < endAt) {
      interrupted.step(1);
      resumed.step(1);
      if (compareEvery !== undefined && interrupted.state.time % compareEvery === 0) {
        expect(JSON.stringify(resumed.state)).toBe(JSON.stringify(interrupted.state));
      }
    }
  }

  expect(resumed.state.time).toBe(reference.state.time);
  expect(resumed.state.rngState).toBe(reference.state.rngState);
  expect(resumed.state.economy.balance).toBe(reference.state.economy.balance);
  expect(resumed.state.guests).toEqual(reference.state.guests);
  expect(JSON.stringify(resumed.state)).toBe(JSON.stringify(reference.state));
  return { uninterrupted: reference, resumed };
}
