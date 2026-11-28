import { describe, expect, it } from 'vitest';
import { CLOSE_SECONDS, dayNumber, DAY_SECONDS, isOpen, OPEN_SECONDS, secondsOfDay } from '../core/day';
import type { GameEvent } from '../core/events';
import type { Game } from '../core/game';
import { difficultySpec } from '../core/difficulty';
import { loadGame, saveGame, type KeyValueStore } from '../core/save';
import { createFixtureGame } from '../core/testing/fixture';
import { MAX_DAY_HISTORY } from './day';
import { createEconomyModule, LOAN_INTEREST_PER_DAY } from './index';
import { LIFT_OPERATING_COST_PER_HOUR } from '../core/lifts';
import { registerModules, stepUntil } from '../testing/helpers';

function createGame(): Game {
  const game = createFixtureGame();
  registerModules(game, 'skiers', 'economy');
  return game;
}

describe('Skitag: Zeitfenster', () => {
  it('rechnet Tag, Uhrzeit und Öffnung aus der Spielzeit', () => {
    expect(dayNumber(0)).toBe(1);
    expect(dayNumber(DAY_SECONDS + 5)).toBe(2);
    expect(secondsOfDay(DAY_SECONDS + 5)).toBe(5);
    expect(isOpen(OPEN_SECONDS - 1)).toBe(false);
    expect(isOpen(OPEN_SECONDS)).toBe(true);
    expect(isOpen(CLOSE_SECONDS - 1)).toBe(true);
    expect(isOpen(CLOSE_SECONDS)).toBe(false);
  });

  it('ein neues Spiel beginnt am Tag 1 um 8:30', () => {
    expect(createFixtureGame().state.time).toBe(OPEN_SECONDS);
  });
});

describe('Skitag: Ablauf', () => {
  it('lässt nachts keine Gäste ankommen und rechnet keine Betriebskosten', () => {
    const game = createGame();
    game.state.economy.arrivalsPerHour = 300;
    game.state.economy.today.day = 1;
    stepUntil(game, () => game.state.time >= CLOSE_SECONDS + 7200);
    // Die Nacht ist übersprungen: wieder Tag 2, 8:30 oder wenig danach.
    expect(dayNumber(game.state.time)).toBe(2);
    const day1 = game.state.economy.dayHistory[0];
    expect(day1?.day).toBe(1);
    // Betriebskosten für genau 8 Stunden, ein Lift
    expect(day1?.operationCost).toBeCloseTo(8 * LIFT_OPERATING_COST_PER_HOUR.chair4, 0);
  }, 60_000);

  it('Gäste kommen nur in der Öffnungszeit, die Zeit springt bei Betriebsschluss sofort auf 8:30', () => {
    const game = createGame();
    const arrivalTimes: number[] = [];
    game.events.on('guestArrived', () => arrivalTimes.push(game.state.time));
    const events: GameEvent[] = [];
    game.events.on('dayEnded', (e) => events.push(e));
    game.events.on('dayStarted', (e) => events.push(e));
    stepUntil(game, () => events.some((e) => e.type === 'dayStarted'));
    expect(arrivalTimes.length).toBeGreaterThan(0);
    expect(arrivalTimes.every((t) => isOpen(t))).toBe(true);
    expect(game.state.time).toBe(DAY_SECONDS + OPEN_SECONDS);
    expect(events.map((e) => e.type)).toEqual(['dayEnded', 'dayStarted']);
  }, 60_000);

  it('Gäste bleiben über Nacht im Gebiet, das Tagesende ändert nichts an ihrem Aufenthalt', () => {
    const game = createGame();
    game.state.time = CLOSE_SECONDS - 5;
    const base = game.state.time;
    const guest = {
      id: 'g1',
      skill: 'intermediate' as const,
      activity: { kind: 'queueing' as const, liftId: 'lift-1', since: base - 100 },
      position: { x: 0, y: 0, z: 0 },
      arrivedAt: base - 3600,
      departAt: base + 7200,
      runs: 2,
    };
    const eater = {
      ...guest,
      id: 'g2',
      activity: { kind: 'eating' as const, hutId: 'h', target: { x: 0, z: 0 }, until: base + 300, resume: null },
    };
    game.state.guests.push(guest, eater);
    game.state.economy.arrivalsPerHour = 0;
    stepUntil(game, () => game.state.time >= DAY_SECONDS + OPEN_SECONDS);
    expect(game.state.time).toBeGreaterThanOrEqual(DAY_SECONDS + OPEN_SECONDS);
    const ids = game.state.guests.map((g) => g.id);
    expect(ids).toContain('g1');
    expect(ids).toContain('g2');
    const shift = DAY_SECONDS + OPEN_SECONDS - (CLOSE_SECONDS - 5);
    const g1 = game.state.guests.find((g) => g.id === 'g1');
    // Verbleibende Aufenthaltszeit und Wartezeit sind wie vor dem Sprung (bis auf die wenigen Schritte danach).
    expect(g1 && g1.departAt - game.state.time).toBeGreaterThan(7200 - 60);
    expect(g1 && g1.departAt - game.state.time).toBeLessThanOrEqual(7200);
    expect(shift).toBeGreaterThan(0);
  }, 60_000);

  it('Neue Gäste bekommen die volle Aufenthaltsdauer, auch kurz vor Betriebsschluss', () => {
    const game = createGame();
    game.state.time = CLOSE_SECONDS - 600;
    game.state.economy.arrivalsPerHour = 3600;
    game.step(1);
    expect(game.state.guests.length).toBeGreaterThan(0);
    for (const guest of game.state.guests) expect(guest.departAt - guest.arrivedAt).toBeGreaterThan(600);
  });

  it('Tagesbilanz zählt Gäste, Tickets und Betrieb und bleibt auf MAX_DAY_HISTORY Tage begrenzt', () => {
    const game = createGame();
    game.events.emit({ type: 'guestArrived', guestId: 'g' });
    game.state.guests.push({
      id: 'g',
      skill: 'beginner',
      activity: { kind: 'walking', target: { x: 0, z: 0 } },
      position: { x: 0, y: 0, z: 0 },
      arrivedAt: 0,
      departAt: 0,
      runs: 0,
    });
    game.events.emit({ type: 'guestBoardedLift', guestId: 'g', liftId: 'lift-1' });
    const price = game.state.economy.ticketPrice;
    expect(game.state.economy.today.guests).toBe(1);
    expect(game.state.economy.today.ticketIncome).toBe(price);
    for (let day = 0; day < MAX_DAY_HISTORY + 3; day++) {
      game.state.time = day * DAY_SECONDS + CLOSE_SECONDS;
      game.state.economy.today.day = day + 1;
      game.step(1);
    }
    expect(game.state.economy.dayHistory).toHaveLength(MAX_DAY_HISTORY);
    expect(game.state.economy.dayHistory[0]?.day).toBe(4);
  });

  it('ein Spielstand in der Nacht springt auf 8:30', () => {
    const game = createGame();
    game.state.time = 3 * 3600;
    game.step(1);
    expect(game.state.time).toBe(OPEN_SECONDS);
  });
});

describe('Bankkredit', () => {
  it('nimmt Kredit auf und erhöht Konto und Schuld', () => {
    const game = createGame();
    const start = game.state.economy.balance;
    expect(game.execute({ type: 'borrow', amount: 500_000 })).toEqual({ ok: true });
    expect(game.state.economy.balance).toBe(start + 500_000);
    expect(game.state.economy.loan).toBe(500_000);
    // Kredit ist keine Einnahme
    expect(game.state.economy.totalIncome).toBe(0);
  });

  it('lehnt Kredit über dem Rahmen und ungültige Beträge ab', () => {
    const game = createGame();
    expect(game.execute({ type: 'borrow', amount: difficultySpec(game.state).loanLimit })).toEqual({ ok: true });
    expect(game.execute({ type: 'borrow', amount: 1 }).ok).toBe(false);
    expect(game.execute({ type: 'borrow', amount: -5 }).ok).toBe(false);
    expect(game.execute({ type: 'repay', amount: Number.NaN }).ok).toBe(false);
  });

  it('tilgt höchstens die Restschuld und nur mit genug Geld', () => {
    const game = createGame();
    game.execute({ type: 'borrow', amount: 100_000 });
    expect(game.execute({ type: 'repay', amount: 200_000 }).ok).toBe(false);
    expect(game.execute({ type: 'repay', amount: 40_000 })).toEqual({ ok: true });
    expect(game.state.economy.loan).toBe(60_000);
    game.state.economy.balance = 10_000;
    const result = game.execute({ type: 'repay', amount: 60_000 });
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/^Nicht genug Geld/) });
    expect(game.state.economy.loan).toBe(60_000);
  });

  it('bucht Zinsen pro Tag bei Betriebsschluss als Ausgabe', () => {
    const game = createGame();
    game.execute({ type: 'borrow', amount: 1_000_000 });
    const before = game.state.economy.balance;
    game.state.time = CLOSE_SECONDS;
    game.step(1);
    const interest = 1_000_000 * LOAN_INTEREST_PER_DAY;
    const summary = game.state.economy.dayHistory[0];
    expect(summary?.interest).toBe(interest);
    expect(summary?.loan).toBe(1_000_000);
    expect(game.state.economy.balance).toBe(before - interest);
    expect(game.state.economy.totalExpenses).toBe(interest);
  });
});

describe('Spielstand mit Tag und Kredit', () => {
  it('speichert und lädt Schuld und Tagesbilanzen', () => {
    const data = new Map<string, string>();
    const store: KeyValueStore = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
      key: (i) => [...data.keys()][i] ?? null,
      get length() {
        return data.size;
      },
    };
    const game = createGame();
    game.execute({ type: 'borrow', amount: 100_000 });
    game.state.time = CLOSE_SECONDS;
    game.step(1);
    saveGame(store, 's', 's', 'x', game.state, 0);
    const loaded = loadGame(store, 's');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.state.economy.loan).toBe(100_000);
      expect(loaded.state.economy.dayHistory).toHaveLength(1);
    }
  });
});

describe('Auslastung nach dem Nachtsprung', () => {
  it('die Zählung der Einstiege beginnt am neuen Skitag von vorn', () => {
    const game = createFixtureGame();
    game.register(createEconomyModule());
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.usage.perMinute[5] = 40;
    game.state.time = CLOSE_SECONDS - 2;
    let started = false;
    game.events.on('dayStarted', () => {
      started = true;
    });
    for (let i = 0; i < 10 && !started; i++) game.step(1);
    expect(started).toBe(true);
    expect(lift.usage.since).toBe(game.state.time);
    expect(lift.usage.perMinute.every((n) => n === 0)).toBe(true);
    expect(lift.usage.lastMinute).toBe(Math.floor(game.state.time / 60));
  });
});
