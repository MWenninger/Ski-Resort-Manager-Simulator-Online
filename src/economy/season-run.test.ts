// A-Rest: Saison auf dem Berg ohne Browser, über die Spielschleife (game.step).
// Ein Resort aus fünf Liften (4er, 6er, 8er, Gondel mit Mittelstation, Schlepplift), Pisten, Hütten und Parkplatz
// (Kommandos auf generateTerrain, fester Seed). Geprüft: Saisonende am letzten Skitag, Geldverlauf, Gästezahl, Zufriedenheit,
// keine festhängenden Gäste. Im normalen `npm test` läuft die Saison ab dem 119. Tag (die letzten 8 Skitage); die volle Saison
// (mehrere Minuten) läuft nur von Hand.
import { describe, expect, it } from 'vitest';
import { dayNumber, OPEN_SECONDS, CLOSE_SECONDS } from '../core/day';
import type { GameEvent } from '../core/events';
import type { Game } from '../core/game';
import { SEASON_DAYS, seasonDay } from '../core/season';
import type { DaySummary } from '../core/state';
import { buildTestResort } from '../testing/test-resort';
import { MAX_GUESTS } from '../skiers/sim';

/** Ein Spieltag Öffnungszeit in Sekunden; kein Gast darf länger als zwei davon im Gebiet sein (Aufenthalt 1,5 bis 3,5 Stunden). */
const MAX_AGE = 2 * (CLOSE_SECONDS - OPEN_SECONDS);

interface DayRow {
  day: number;
  guestsArrived: number;
  guestsNow: number;
  balance: number;
  loan: number;
  satisfaction: number;
  result: number;
}

interface SeasonRun {
  rows: DayRow[];
  summaries: DaySummary[];
  ended: GameEvent[];
  startBalance: number;
  startLoan: number;
  maxGuests: number;
  maxAge: number;
  seasonDaysPlayed: number;
}

/** Spielt bis zum Saisonende und prüft laufend die Grundregeln. */
function playSeason(game: Game, daysToPlay: number, log: (row: DayRow) => void): SeasonRun {
  const { state } = game;
  state.season.startDay = dayNumber(state.time) - (SEASON_DAYS - daysToPlay);
  const run: SeasonRun = {
    rows: [],
    summaries: [],
    ended: [],
    startBalance: state.economy.balance,
    startLoan: state.economy.loan,
    maxGuests: 0,
    maxAge: 0,
    seasonDaysPlayed: 0,
  };
  game.events.on('seasonEnded', (e) => run.ended.push(e));
  game.events.on('dayEnded', (e) => {
    if (e.type !== 'dayEnded') return;
    const s = e.summary;
    run.summaries.push(s);
    const row: DayRow = {
      day: seasonDay(state.time, state.season.startDay),
      guestsArrived: s.guests,
      guestsNow: state.guests.length,
      balance: s.balance,
      loan: s.loan,
      satisfaction: s.satisfaction ?? -1,
      result: s.result,
    };
    run.rows.push(row);
    log(row);
  });
  let sample = 0;
  while (!state.season.ended) {
    game.step(1);
    // alle 600 Spielsekunden die Gäste prüfen (Anzahl, Alter, Zahlen)
    if (++sample % 600 === 0) {
      const n = state.guests.length;
      run.maxGuests = Math.max(run.maxGuests, n);
      if (!Number.isInteger(n) || n < 0 || n > MAX_GUESTS) throw new Error(`Gästezahl ${n} unzulässig`);
      for (const guest of state.guests) {
        run.maxAge = Math.max(run.maxAge, state.time - guest.arrivedAt);
        if (!Number.isFinite(guest.position.x + guest.position.y + guest.position.z)) throw new Error(`Gast ${guest.id}: Position nicht endlich`);
      }
      if (!Number.isFinite(state.economy.balance)) throw new Error('Kontostand nicht endlich');
      if (state.satisfaction < 0 || state.satisfaction > 100 || Number.isNaN(state.satisfaction)) throw new Error(`Zufriedenheit ${state.satisfaction}`);
    }
  }
  run.seasonDaysPlayed = state.season.totals.days;
  return run;
}

function checkSeason(game: Game, run: SeasonRun, days: number): void {
  const { state } = game;
  // Saisonende genau einmal, am letzten Skitag, Spiel steht, Gebiet ist leer.
  expect(run.ended).toHaveLength(1);
  expect(state.season.ended).toBe(true);
  expect(state.speed).toBe(0);
  expect(state.guests).toHaveLength(0);
  expect(run.seasonDaysPlayed).toBe(days);
  expect(run.summaries).toHaveLength(days);
  expect(seasonDay(state.time, state.season.startDay)).toBe(SEASON_DAYS);
  // Geld: Summe der Tagesergebnisse = Änderung des Kontostands (nach dem Bau wird nicht mehr gebaut).
  const sum = run.summaries.reduce((acc, s) => acc + s.result, 0);
  expect(state.economy.balance - run.startBalance).toBeCloseTo(sum, 2);
  expect(state.season.totals.guests).toBe(run.summaries.reduce((acc, s) => acc + s.guests, 0));
  // Plausibel: Zahlen endlich, Gästezahlen und Zufriedenheit in Grenzen, Tage aufeinanderfolgend.
  run.summaries.forEach((s, i) => {
    expect(Number.isFinite(s.balance) && Number.isFinite(s.result) && Number.isFinite(s.ticketIncome)).toBe(true);
    expect(s.guests).toBeGreaterThanOrEqual(0);
    expect(s.operationCost).toBeGreaterThan(0);
    expect(s.satisfaction ?? -1).toBeGreaterThanOrEqual(0);
    expect(s.satisfaction ?? 101).toBeLessThanOrEqual(100);
    if (i > 0) expect(s.day).toBe(run.summaries[i - 1]!.day + 1);
  });
  expect(run.maxGuests).toBeGreaterThan(0);
  expect(run.maxGuests).toBeLessThanOrEqual(MAX_GUESTS);
  // Niemand hängt fest: kein Gast ist älter als zwei Spieltage (Öffnungszeit).
  expect(run.maxAge).toBeLessThanOrEqual(MAX_AGE);
}

function createSeasonGame(parkingUpgrades: number): Game {
  const resort = buildTestResort({ parkingUpgrades, maxLifts: 5 });
  expect(resort.built.lifts).toBe(5);
  expect(resort.built.pistes).toBeGreaterThanOrEqual(6);
  expect(resort.built.huts).toBeGreaterThanOrEqual(1);
  expect(resort.game.execute({ type: 'borrow', amount: 1_000_000 }).ok).toBe(true);
  return resort.game;
}

describe('Saison auf dem Berg', () => {
  it('die letzten 8 Skitage: Saison endet am letzten Tag, Geldverlauf stimmt, keine festhängenden Gäste', () => {
    const game = createSeasonGame(0);
    const run = playSeason(game, 8, () => undefined);
    checkSeason(game, run, 8);
  }, 300_000);
});
