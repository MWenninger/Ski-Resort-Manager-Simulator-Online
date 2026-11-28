import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../core/events';
import { Game } from '../core/game';
import { hutSeats, hutSpend, hutStayRange } from '../core/huts';
import { parseSave, saveGame } from '../core/save';
import type { GameState, HutType } from '../core/state';
import { createFixtureGame, createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createSkiersModule } from './index';
import { createMemoryStore, recordEvents, runSeconds } from '../testing/helpers';

const HOUR = 3600;
/** Zeitlimit der Läufe (ms): die Simulation braucht bei belastetem Rechner länger als die 5 s Standard. */
const LONG = 90_000;

/** Spiel mit einer Hütte des Typs und der Stufe neben der Piste; die Uhr steht auf `startHours` (Uhrzeit am ersten Tag). */
function setup(type: HutType, startHours: number, arrivalsPerHour = 600, level = 1): { game: Game; events: GameEvent[] } {
  const game = createFixtureGame();
  game.register(createSkiersModule());
  game.state.economy.arrivalsPerHour = arrivalsPerHour;
  game.state.time = startHours * HOUR;
  game.state.huts.push({ id: 'hut-5', type, level, position: { x: 105, z: 0 }, builtAt: 0 });
  const events = recordEvents(game);
  return { game, events };
}

function visits(events: GameEvent[]): { income: number }[] {
  return events.flatMap((e) => (e.type === 'hutVisited' ? [{ income: e.income }] : []));
}

/** Gäste, die gerade bei der Hütte einkehren (auch auf dem Weg zum Platz). */
function eatingAt(game: Game, hutId: string): number {
  return game.state.guests.filter((g) => g.activity.kind === 'eating' && g.activity.hutId === hutId).length;
}

/** Setzt `count` Gäste an die Hütte `hut-5`, die dort bis `time + stay(i)` essen (Hütte „besetzt“ ohne den Andrang abzuwarten). */
function seatGuests(game: Game, count: number, stay: (i: number) => number): void {
  for (let i = 0; i < count; i++) {
    game.state.guests.push({
      id: `guest-${9000 + i}`,
      skill: 'intermediate',
      activity: { kind: 'eating', hutId: 'hut-5', target: { x: 111, z: 0 }, until: game.state.time + stay(i), resume: null },
      position: { x: 111, y: 0, z: 0 },
      arrivedAt: game.state.time,
      departAt: game.state.time + 6 * HOUR,
      runs: 0,
      ate: true,
    });
  }
}

/** Läuft `seconds` Sekunden und liefert die größte gleichzeitige Belegung der Hütte `hut-5`. */
function peakEating(game: Game, seconds: number): number {
  let peak = 0;
  for (let i = 0; i < seconds; i++) {
    game.step(1);
    peak = Math.max(peak, eatingAt(game, 'hut-5'));
  }
  return peak;
}

describe('Hüttentypen: Gäste', () => {
  it('jeder Typ bucht seine Ausgabe je Gast', () => {
    for (const type of ['lodge', 'summit'] as const) {
      const { game, events } = setup(type, 9);
      runSeconds(game, 1.5 * HOUR);
      const list = visits(events);
      expect(list.length, type).toBeGreaterThan(3);
      for (const visit of list) expect(visit.income, type).toBe(hutSpend(type));
    }
  }, LONG);

  it('Aufenthalt liegt im Bereich des Typs (Berghütte kürzer als Gipfelrestaurant)', () => {
    for (const type of ['lodge', 'summit'] as const) {
      const { game } = setup(type, 9);
      const [from, to] = hutStayRange(type);
      const stays = new Map<string, number>();
      for (let i = 0; i < 2 * HOUR; i++) {
        game.step(1);
        for (const guest of game.state.guests) {
          const a = guest.activity;
          // Im ersten Schritt nach der Ankunft an der Hütte steht das Ende fest: Aufenthalt = Ende − jetzt.
          if (a.kind === 'eating' && a.until !== null && !stays.has(guest.id)) stays.set(guest.id, a.until - game.state.time);
        }
      }
      expect(stays.size, type).toBeGreaterThan(3);
      for (const stay of stays.values()) {
        expect(stay, type).toBeGreaterThanOrEqual(from - 1);
        expect(stay, type).toBeLessThanOrEqual(to + 1);
      }
    }
    expect(hutStayRange('lodge')[1]).toBeLessThanOrEqual(hutStayRange('summit')[1]);
  }, LONG);

  it('Berghütte kennt keine Uhrzeit-Sperre: sie nimmt Gäste auch vormittags', () => {
    const { game, events } = setup('lodge', 8.5);
    runSeconds(game, 2 * HOUR);
    expect(visits(events).length).toBeGreaterThan(3);
  }, LONG);
});

describe('Hütten: Sitzplätze', () => {
  const SEATS = hutSeats('lodge', 1);

  it('eine volle Hütte nimmt niemanden mehr auf: Gäste fahren vorbei, niemand kehrt ein, kein Umsatz', () => {
    const { game, events } = setup('lodge', 9, 900, 1);
    seatGuests(game, SEATS, () => 3 * HOUR);
    expect(eatingAt(game, 'hut-5')).toBe(SEATS);
    let others = 0;
    for (let i = 0; i < 2 * HOUR; i++) {
      game.step(1);
      expect(eatingAt(game, 'hut-5')).toBe(SEATS);
      others += game.state.guests.filter((g) => g.activity.kind === 'eating' && !g.id.startsWith('guest-9')).length;
    }
    expect(others).toBe(0);
    expect(visits(events)).toHaveLength(0);
    // Es waren genug Gäste unterwegs, die sonst eingekehrt wären.
    expect(game.state.guests.filter((g) => g.runs >= 1).length).toBeGreaterThan(10);
  }, LONG);

  it('Gegenprobe: mit freien Plätzen kehren dieselben Gäste ein, nie über die Plätze hinaus', () => {
    const { game, events } = setup('lodge', 9, 900, 1);
    seatGuests(game, SEATS - 5, () => 3 * HOUR);
    const peak = peakEating(game, 2 * HOUR);
    expect(peak).toBeGreaterThan(SEATS - 5);
    expect(peak).toBeLessThanOrEqual(SEATS);
    expect(visits(events).length).toBeGreaterThan(0);
  }, LONG);

  it('der Ausbau gilt sofort: aus der vollen Hütte wird eine mit freien Plätzen', () => {
    const { game, events } = setup('lodge', 9, 900, 1);
    seatGuests(game, SEATS, () => 3 * HOUR);
    runSeconds(game, 0.5 * HOUR);
    expect(visits(events)).toHaveLength(0);
    const hut = game.state.huts[0];
    if (!hut) throw new Error('Hütte fehlt');
    hut.level = 2;
    const peak = peakEating(game, 1.5 * HOUR);
    expect(peak).toBeGreaterThan(SEATS);
    expect(peak).toBeLessThanOrEqual(hutSeats('lodge', 2));
    expect(visits(events).length).toBeGreaterThan(0);
  }, LONG);

  it('frei werdende Plätze werden wieder vergeben (Zähler zählt beim Ende der Einkehr herunter)', () => {
    const { game, events } = setup('lodge', 9, 900, 1);
    // Alle Plätze belegt, die Gäste gehen gestaffelt in den ersten 20 Minuten.
    seatGuests(game, SEATS, (i) => 60 + i * 30);
    runSeconds(game, 2 * HOUR);
    expect(visits(events).length).toBeGreaterThan(5);
  }, LONG);

  it('Gipfelrestaurant: 120 Plätze', () => {
    const { game, events } = setup('summit', 9, 900);
    seatGuests(game, hutSeats('summit', 1), () => 3 * HOUR);
    runSeconds(game, 1.5 * HOUR);
    expect(visits(events)).toHaveLength(0);
  }, LONG);
});

describe('Hütten: Speichern und Laden', () => {

  function game(state: GameState): Game {
    const g = new Game(state, createFixtureTerrain());
    g.register(createSkiersModule());
    return g;
  }

  it('mit fast voller Hütte gespeichert läuft das geladene Spiel bitgleich weiter (Zähler wird neu aufgebaut)', () => {
    const start = createFixtureState();
    start.economy.arrivalsPerHour = 900;
    start.time = 9 * HOUR;
    start.huts.push({ id: 'hut-5', type: 'lodge', level: 1, position: { x: 105, z: 0 }, builtAt: 0 });
    const uninterrupted = game(structuredClone(start));
    const interrupted = game(structuredClone(start));
    // Hütte voll besetzt, die Gäste gehen gestaffelt; gespeichert wird, solange sie noch voll (oder gerade wieder frei) ist.
    seatGuests(uninterrupted, hutSeats('lodge', 1), (i) => 1500 + i * 45);
    seatGuests(interrupted, hutSeats('lodge', 1), (i) => 1500 + i * 45);
    runSeconds(interrupted, 1800 + 7);
    expect(eatingAt(interrupted, 'hut-5')).toBeGreaterThan(0);
    expect(eatingAt(interrupted, 'hut-5')).toBeLessThan(hutSeats('lodge', 1));
    const saveAt = interrupted.state.time;

    const store = createMemoryStore();
    expect(saveGame(store, 'hut', 'hut', 'Hütte', interrupted.state, 0).ok).toBe(true);
    const raw = store.getItem('ski-sim:save:hut');
    if (raw === null) throw new Error('Spielstand fehlt');
    const loaded = parseSave(raw);
    if (!loaded.ok) throw new Error(loaded.reason);
    expect(loaded.state.huts[0]).toMatchObject({ type: 'lodge', level: 1 });
    const resumed = game(loaded.state);

    while (uninterrupted.state.time < saveAt) uninterrupted.step(1);
    const endAt = saveAt + HOUR;
    while (uninterrupted.state.time < endAt) uninterrupted.step(1);
    while (resumed.state.time < endAt) resumed.step(1);

    expect(resumed.state.rngState).toBe(uninterrupted.state.rngState);
    expect(resumed.state.guests).toEqual(uninterrupted.state.guests);
    expect(resumed.state).toEqual(uninterrupted.state);
  }, LONG);
});
