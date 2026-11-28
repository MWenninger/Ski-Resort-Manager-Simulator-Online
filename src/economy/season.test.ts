import { describe, expect, it } from 'vitest';
import { CLOSE_SECONDS, DAY_SECONDS, OPEN_SECONDS } from '../core/day';
import type { GameEvent } from '../core/events';
import type { Game } from '../core/game';
import { GAME_SECONDS_PER_REAL_SECOND } from '../core/loop';
import { loadGame, saveGame } from '../core/save';
import { buildSeasonSummary, currentSeasonDay, dateOfSeasonDay, formatDate, SEASON_DAYS, seasonDayOfDay } from '../core/season';
import { createLiftUsage } from '../core/state';
import { createFixtureGame } from '../core/testing/fixture';
import { createMemoryStore, registerModules, stepUntil } from '../testing/helpers';

function createGame(): Game {
  const game = createFixtureGame();
  registerModules(game, 'skiers', 'economy');
  return game;
}

/** Setzt das Spiel so, dass heute der letzte Saisontag ist. */
function startOnLastDay(game: Game): void {
  game.state.season.startDay = 1 - (SEASON_DAYS - 1);
}

describe('Kalender', () => {
  it('Saison hat 60 Tage vom 1. Januar bis 29. Februar', () => {
    expect(SEASON_DAYS).toBe(60);
    expect(formatDate(1)).toBe('Mo 1. Jan');
    expect(formatDate(3)).toBe('Mi 3. Jan');
    expect(formatDate(31)).toBe('Mi 31. Jan');
    expect(formatDate(32)).toBe('Do 1. Feb');
    expect(formatDate(60)).toBe('Do 29. Feb');
    expect(formatDate(99)).toBe('Do 29. Feb'); // außerhalb: auf den Rand gesetzt
    expect(dateOfSeasonDay(SEASON_DAYS)).toMatchObject({ day: 29, month: 'Feb' });
  });

  it('rechnet den Saisontag aus Zeit und Starttag', () => {
    expect(currentSeasonDay({ time: OPEN_SECONDS, season: { number: 1, startDay: 1, ended: false, totals: createFixtureGame().state.season.totals } })).toBe(1);
    expect(seasonDayOfDay(1, 1)).toBe(1);
    expect(seasonDayOfDay(61, 61)).toBe(1);
    // ein Tag der Vorsaison, gesehen aus Saison 2
    expect(seasonDayOfDay(5, 61)).toBe(5);
  });
});

describe('Zeitskala', () => {
  it('ein Skitag dauert bei 1× etwa 2 Minuten, bei 10× etwa 12 Sekunden', () => {
    const daySeconds = CLOSE_SECONDS - OPEN_SECONDS;
    expect(daySeconds / GAME_SECONDS_PER_REAL_SECOND).toBeCloseTo(120, -1);
    expect(daySeconds / (GAME_SECONDS_PER_REAL_SECOND * 10)).toBeCloseTo(12, 0);
  });
});

describe('Saisonende', () => {
  it('hält nach dem letzten Skitag an, meldet die Bilanz und springt nicht in den nächsten Morgen', () => {
    const game = createGame();
    startOnLastDay(game);
    const ended: GameEvent[] = [];
    game.events.on('seasonEnded', (e) => ended.push(e));
    stepUntil(game, () => game.state.season.ended);
    expect(game.state.season.ended).toBe(true);
    expect(ended).toHaveLength(1);
    expect(game.state.speed).toBe(0);
    expect(game.state.guests).toHaveLength(0);
    const day = Math.floor(game.state.time / DAY_SECONDS);
    expect(day).toBe(0);
    const summary = buildSeasonSummary(game.state);
    expect(summary.days).toBe(1);
    expect(summary.finalCapital).toBe(game.state.economy.balance - game.state.economy.loan);
    // Danach tut ein Schritt nichts mehr.
    const time = game.state.time;
    game.step(1);
    expect(game.state.time).toBe(time);
  }, 60_000);

  it('summiert die Saison aus den Skitagen', () => {
    const game = createGame();
    game.state.economy.arrivalsPerHour = 200;
    stepUntil(game, () => game.state.economy.dayHistory.length >= 2);
    const t = game.state.season.totals;
    const history = game.state.economy.dayHistory;
    expect(t.days).toBe(2);
    expect(t.guests).toBe(history.reduce((sum, d) => sum + d.guests, 0));
    expect(t.operationCost).toBeCloseTo(history.reduce((sum, d) => sum + d.operationCost, 0), 5);
    const summary = buildSeasonSummary(game.state);
    expect(summary.profit).toBeCloseTo(history.reduce((sum, d) => sum + d.result, 0), 5);
  }, 120_000);

  it('startNextSeason geht nur nach dem Saisonende', () => {
    const game = createGame();
    expect(game.execute({ type: 'startNextSeason' }).ok).toBe(false);
  });

  it('startNextSeason: Datum zurück auf 1. Januar, Saison 2, Geld und Gebiet bleiben, neue Statistik', () => {
    const game = createGame();
    startOnLastDay(game);
    stepUntil(game, () => game.state.season.ended);
    const balance = game.state.economy.balance;
    const lifts = game.state.lifts.length;
    const started: GameEvent[] = [];
    game.events.on('seasonStarted', (e) => started.push(e));
    expect(game.execute({ type: 'startNextSeason' }).ok).toBe(true);
    const { state } = game;
    expect(started).toHaveLength(1);
    expect(state.season.number).toBe(2);
    expect(state.season.ended).toBe(false);
    expect(state.season.totals.days).toBe(0);
    expect(currentSeasonDay(state)).toBe(1);
    expect(formatDate(currentSeasonDay(state))).toBe('Mo 1. Jan');
    expect(state.time % DAY_SECONDS).toBe(OPEN_SECONDS);
    expect(state.economy.balance).toBe(balance);
    expect(state.lifts).toHaveLength(lifts);
    // Die Simulation läuft wieder; über Nacht werden keine Betriebskosten nachgebucht.
    stepUntil(game, () => state.time >= state.season.startDay * DAY_SECONDS + OPEN_SECONDS - DAY_SECONDS + 3600, 5000);
    const cost = state.economy.today.operationCost;
    expect(cost).toBeLessThan(2000);
  }, 60_000);
});

describe('Gäste beim Saisonwechsel', () => {
  it('startNextSeason verschiebt die Zeitstempel eines vorhandenen Gastes mit dem Nachtsprung', () => {
    const game = createGame();
    startOnLastDay(game);
    stepUntil(game, () => game.state.season.ended);
    const { state } = game;
    const before = state.time;
    state.guests.push({
      id: 'guest-9200', skill: 'intermediate', activity: { kind: 'queueing', liftId: state.lifts[0]!.id, since: before - 60 },
      position: { x: 0, y: 0, z: 0 }, arrivedAt: before - 600, departAt: before + 3600, runs: 0, wake: before + 10,
    });
    expect(game.execute({ type: 'startNextSeason' }).ok).toBe(true);
    const jump = state.time - before;
    expect(jump).toBeGreaterThan(0);
    const guest = state.guests.find((g) => g.id === 'guest-9200')!;
    expect(guest.arrivedAt).toBe(before - 600 + jump);
    expect(guest.departAt).toBe(before + 3600 + jump);
    expect(guest.wake).toBe(before + 10 + jump);
    expect(guest.activity.kind === 'queueing' && guest.activity.since).toBe(before - 60 + jump);
  }, 60_000);
});

describe('Liftzählung beim Saisonwechsel', () => {
  it('startNextSeason setzt Lift- und Pistenzählung zurück wie der Tageswechsel', () => {
    const game = createGame();
    startOnLastDay(game);
    stepUntil(game, () => game.state.season.ended);
    const { state } = game;
    // Alte Zählung aus der Vorsaison, die sonst die erste Stunde der neuen Saison verfälscht.
    for (const lift of state.lifts) lift.usage.perMinute[5] = 40;
    for (const piste of state.pistes) piste.usage = { perMinute: new Array<number>(60).fill(7), lastMinute: 3, since: 0 };
    game.execute({ type: 'startNextSeason' });
    for (const lift of state.lifts) expect(lift.usage).toEqual(createLiftUsage(state.time));
    for (const piste of state.pistes) expect(piste.usage).toEqual(createLiftUsage(state.time));
  }, 60_000);
});

describe('Saison im Spielstand', () => {
  it('speichert Saison und Saisontag in den Metadaten', () => {
    const store = createMemoryStore();
    const state = createFixtureGame().state;
    state.time = 2 * DAY_SECONDS + OPEN_SECONDS;
    const saved = saveGame(store, 's', 's', 'S', state, 0);
    expect(saved.ok && saved.meta).toMatchObject({ season: 1, seasonDay: 3 });
    expect(loadGame(store, 's').ok).toBe(true);
  });
});
