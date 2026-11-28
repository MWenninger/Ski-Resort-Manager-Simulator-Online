// Wirkung des Pistenzustands auf Abfahrten, Pistenwahl und Stimmung der Gäste.
import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import { MOOD_BAD_PISTE_LOSS, MOOD_WORN_PISTE_LOSS, WEAR_PER_RUN } from '../core/piste-condition';
import { START_MOOD, type Guest } from '../core/state';
import { createFixtureState, createFixtureTerrain, staticTerrain } from '../core/testing/fixture';
import { createInitialState } from '../core/initial-state';
import { createLiftUsage, type Difficulty, type Lift, type Vec2 } from '../core/state';
import type { Terrain, Zone } from '../core/terrain';
import { createSkiersModule } from './index';
import { registerModules } from '../testing/helpers';

function skiingGuest(id: string, pisteId: string, progress: number): Guest {
  return { id, skill: 'expert', activity: { kind: 'skiing', pisteId, progress }, position: { x: 30, y: 0, z: -150 }, arrivedAt: 0, departAt: 1e9, runs: 0 };
}

function fixtureGame(guests: Guest[]): Game {
  const state = createFixtureState();
  for (const guest of guests) {
    guest.arrivedAt = state.time;
    guest.departAt = state.time + 7200;
  }
  state.guests.push(...guests);
  const game = new Game(state, createFixtureTerrain());
  registerModules(game, 'resort', 'skiers');
  return game;
}

describe('Verschleiß durch Abfahrten', () => {
  it('jede beendete Abfahrt senkt den Zustand der Piste um WEAR_PER_RUN (Breite 30 m)', () => {
    const guests = Array.from({ length: 10 }, (_, i) => skiingGuest(`g${i}`, 'piste-2', 0.999));
    const game = fixtureGame(guests);
    const piste = game.state.pistes.find((p) => p.id === 'piste-2');
    if (!piste) throw new Error('piste-2 fehlt');
    let finished = 0;
    game.events.on('guestFinishedRun', () => finished++);
    for (let i = 0; i < 5; i++) game.step(1);
    expect(finished).toBe(10);
    expect(piste.condition).toBeCloseTo(100 - 10 * WEAR_PER_RUN, 9);
  });

  it('eine schmale Piste nutzt sich bei gleicher Belegung schneller ab als eine breite', () => {
    const game = fixtureGame([]);
    const base = game.state.pistes.find((p) => p.id === 'piste-2');
    if (!base) throw new Error('piste-2 fehlt');
    base.width = 15;
    game.state.guests.push(...Array.from({ length: 10 }, (_, i) => skiingGuest(`n${i}`, 'piste-2', 0.999)));
    for (const guest of game.state.guests) guest.departAt = game.state.time + 7200;
    for (let i = 0; i < 5; i++) game.step(1);
    expect(base.condition).toBeCloseTo(100 - 10 * WEAR_PER_RUN * 2, 9);
  });
});

describe('Stimmung auf schlechten Pisten', () => {
  /**
   * Inzwischen wird der Stimmungsverlust der Abfahrt als Summe über die gefahrene Zeit am Ende der Abfahrt verbucht.
   * Gemessen wird die Stimmung nach der ganzen Abfahrt und deren Dauer.
   */
  function runMood(condition: number): { mood: number; seconds: number } {
    // Ein Gast allein: andere Abfahrten würden die Piste schon vor seinem Ende abnutzen.
    const game = fixtureGame([skiingGuest('m0', 'piste-2', 0.01)]);
    const piste = game.state.pistes.find((p) => p.id === 'piste-2');
    if (!piste) throw new Error('piste-2 fehlt');
    piste.condition = condition;
    game.step(1);
    const first = game.state.guests[0];
    if (first?.activity.kind !== 'skiing' || first.activity.since === undefined || first.activity.until === undefined) throw new Error('Gast fährt nicht');
    const seconds = first.activity.until - first.activity.since;
    for (let i = 0; i < 2000 && game.state.guests[0]?.activity.kind === 'skiing'; i++) game.step(1);
    expect(game.state.guests[0]?.activity.kind).not.toBe('skiing');
    return { mood: game.state.guests[0]?.mood ?? START_MOOD, seconds };
  }

  it('schlecht (unter 40): MOOD_BAD_PISTE_LOSS Punkte je Minute; abgenutzt: MOOD_WORN_PISTE_LOSS; gut: keine Änderung', () => {
    const good = runMood(100);
    expect(runMood(70).mood).toBe(good.mood);
    // Der Zustand ändert sich während der Abfahrt nicht (Verschleiß wird erst am Ende gebucht), die Dauer ist gleich.
    const worn = runMood(55);
    const bad = runMood(10);
    expect(worn.seconds).toBeCloseTo(good.seconds, 6);
    expect(good.mood - worn.mood).toBeCloseTo((MOOD_WORN_PISTE_LOSS * good.seconds) / 60, 6);
    expect(good.mood - bad.mood).toBeCloseTo((MOOD_BAD_PISTE_LOSS * good.seconds) / 60, 6);
  });
});

describe('Pistenwahl nach Zustand', () => {
  /** Breiter Hang wie in distribution.test.ts, ein Lift, zwei gleiche blaue Pisten nebeneinander. */
  function wideTerrain(): Terrain {
    const size = 4000;
    const half = size / 2;
    const clamp = (v: number): number => Math.max(-half, Math.min(half, v));
    const heightAt = (_x: number, z: number): number => (clamp(z) >= 600 ? 0 : (600 - clamp(z)) * 0.3);
    const contains = (x: number, z: number): boolean => Math.abs(x) <= half && Math.abs(z) <= half;
    return staticTerrain({
      width: size,
      depth: size,
      minHeight: 0,
      maxHeight: heightAt(0, -half),
      treeLine: 300,
      arrival: { x: 0, z: 900 },
      heightAt,
      slopeAt: (_x, z) => (clamp(z) >= 600 ? 0 : 0.3),
      zoneAt: (x, z): Zone => (heightAt(x, z) < 5 ? 'valley' : 'meadow'),
      isBuildable: contains,
      contains,
    });
  }

  it('die schlechte Piste wird über viele Gäste deutlich seltener gewählt', () => {
    const state = createInitialState(7, { balance: 0, ticketPrice: 60 });
    const lift: Lift = { id: 'lift-1', type: 'chair4', bottom: { x: 0, z: 760 }, top: { x: 0, z: -100 }, capacityPerMinute: 60, speed: 5, builtAt: 0, feeder: true, usage: createLiftUsage(8.5 * 3600) };
    state.lifts.push(lift);
    const line = (x: number): Vec2[] => [{ x, z: -100 }, { x: x + 90, z: 300 }, { x, z: 740 }];
    const diff: Difficulty = 'blue';
    // Sehr breit und kurz belegt: kaum Verschleiß während des Laufs, der Zustand bleibt fast, wie gesetzt.
    state.pistes.push(
      { id: 'piste-1', difficulty: diff, width: 400, points: line(60), builtAt: 0, condition: 100 },
      { id: 'piste-2', difficulty: diff, width: 400, points: line(120), builtAt: 0, condition: 10 },
    );
    state.nextId = 3;
    const game = new Game(state, wideTerrain());
    game.register(createSkiersModule());
    game.state.economy.arrivalsPerHour = 600;
    const runs = { 'piste-1': 0, 'piste-2': 0 } as Record<string, number>;
    game.events.on('guestFinishedRun', (e) => {
      runs[e.pisteId] = (runs[e.pisteId] ?? 0) + 1;
    });
    for (let i = 0; i < 3600; i++) game.step(1);
    const good = runs['piste-1'] ?? 0;
    const bad = runs['piste-2'] ?? 0;
    expect(good + bad).toBeGreaterThan(200);
    // Gewichtsverhältnis 1 : 0,46 (ohne Belegung); mit Lastverteilung gleicht sich etwas an.
    expect(good).toBeGreaterThan(bad * 1.3);
    expect(bad).toBeGreaterThan(0);
  }, 60_000);
});
