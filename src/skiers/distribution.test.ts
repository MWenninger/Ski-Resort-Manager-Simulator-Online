// Lastverteilung, Zufriedenheit nach Liftauslastung, Verteilung nach Pistenart, Mittelstation.
// Kurze Läufe ohne Browser (je höchstens eine Spielstunde).
import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import type { GameEvent } from '../core/events';
import { createInitialState } from '../core/initial-state';
import { createLiftUsage, START_MOOD, type Difficulty, type GameState, type Lift, type Vec2 } from '../core/state';
import type { Terrain, Zone } from '../core/terrain';
import { createFixtureState, createFixtureTerrain, staticTerrain } from '../core/testing/fixture';
import { createSkiersModule } from './index';
import { pisteLoads } from './load';
import { buildNetwork, PISTE_PREFERENCE } from './network';
import {
  crowdFactor,
  LIFT_FULL_SATURATED,
  LIFT_FULL_THRESHOLD,
  liftFullMoodLoss,
  MOOD_LIFT_FULL_LOSS,
  SKILL_WEIGHTS,
} from './sim';
import { registerModules, runSeconds } from '../testing/helpers';

/** Breiter Hang (4 km): Tal ab z = 600 (Höhe 0), darüber 30 % Steigung Richtung −z, überall bebaubar. */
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

function chair(id: string, x: number, feeder: boolean): Lift {
  return { id, type: 'chair4', bottom: { x, z: 760 }, top: { x, z: -100 }, capacityPerMinute: 40, speed: 5, builtAt: 0, feeder, usage: createLiftUsage(8.5 * 3600) };
}

function piste(id: string, difficulty: Difficulty, points: Vec2[]): GameState['pistes'][number] {
  return { id, difficulty, width: 20, points, builtAt: 0 , condition: 100};
}

describe('Lastverteilung', () => {
  it('gleichwertige blaue Pisten an zwei weit auseinanderliegenden Liften werden ähnlich voll', () => {
    // Lift 1 am Ankunftsort (Zubringer), Lift 2 1,2 km entfernt; je eine gleiche blaue Piste ins Tal. Lifte mit Reserve (3.600 P/h).
    const state = createInitialState(99, { balance: 0, ticketPrice: 60 });
    state.lifts.push(chair('lift-1', 0, true), chair('lift-2', 1200, false));
    state.pistes.push(
      piste('piste-1', 'blue', [{ x: 60, z: -100 }, { x: 150, z: 300 }, { x: 60, z: 740 }]),
      piste('piste-2', 'blue', [{ x: 1260, z: -100 }, { x: 1350, z: 300 }, { x: 1260, z: 740 }]),
    );
    state.nextId = 3;
    const game = new Game(state, wideTerrain());
    game.register(createSkiersModule());
    for (const l of game.state.lifts) l.capacityPerMinute = 60;
    game.state.economy.arrivalsPerHour = 700;
    const sums = { a: 0, b: 0 };
    let samples = 0;
    runSeconds(game, 3600, () => {
      if (game.state.time % 30 !== 0) return;
      const loads = pisteLoads(game.state.guests, game.state.pistes);
      if (game.state.time - 8.5 * 3600 < 1800) return;
      sums.a += loads.get('piste-1') ?? 0;
      sums.b += loads.get('piste-2') ?? 0;
      samples++;
    });
    const a = sums.a / samples;
    const b = sums.b / samples;
    // Ohne Lastverteilung (CROWD_AVOIDANCE 0, wie zuvor) 184 % gegen 70 % (Verhältnis 2,6); mit Lastverteilung 130 % gegen 110 %.
    expect(a).toBeGreaterThan(0.3);
    expect(b).toBeGreaterThan(0.3);
    expect(Math.max(a, b) / Math.min(a, b)).toBeLessThan(1.6);
  });

  it('volle Pisten werden gemieden (crowdFactor)', () => {
    expect(crowdFactor(0)).toBe(1);
    expect(crowdFactor(0.5)).toBeGreaterThan(crowdFactor(1));
    expect(crowdFactor(1)).toBeLessThan(0.3);
    expect(crowdFactor(2)).toBeGreaterThan(0);
  });
});

describe('Zufriedenheit hängt an der Liftauslastung', () => {
  it('Stimmungsverlust nur bei voller Gesamtauslastung mit Schlange, höchstens MOOD_LIFT_FULL_LOSS je Minute', () => {
    expect(liftFullMoodLoss(0.8, 3600)).toBe(0);
    expect(liftFullMoodLoss(1, 0)).toBe(0);
    expect(liftFullMoodLoss(LIFT_FULL_THRESHOLD, 3600)).toBe(0);
    const half = liftFullMoodLoss((LIFT_FULL_THRESHOLD + LIFT_FULL_SATURATED) / 2, 3600);
    expect(half * 60).toBeCloseTo(MOOD_LIFT_FULL_LOSS / 2, 6);
    expect(liftFullMoodLoss(1, 3600) * 60).toBeCloseTo(MOOD_LIFT_FULL_LOSS, 6);
    expect(MOOD_LIFT_FULL_LOSS).toBeLessThanOrEqual(0.1);
  });

  it('Pistenüberlast allein senkt die Stimmung nicht', () => {
    const state = createFixtureState();
    for (let i = 0; i < 200; i++) {
      state.guests.push({ id: `s${i}`, skill: 'expert', activity: { kind: 'skiing', pisteId: 'piste-2', progress: 0.01 + (i % 50) * 0.001 }, position: { x: 30, y: 0, z: -150 }, arrivedAt: state.time, departAt: state.time + 7200, runs: 0 });
    }
    const game = new Game(state, createFixtureTerrain());
    registerModules(game, 'resort', 'skiers');
    expect(pisteLoads(game.state.guests, game.state.pistes).get('piste-2') ?? 0).toBeGreaterThan(3);
    runSeconds(game, 40);
    for (const guest of game.state.guests) expect(guest.mood ?? START_MOOD).toBeGreaterThanOrEqual(START_MOOD);
    expect(game.state.satisfaction).toBeGreaterThanOrEqual(START_MOOD);
  });

  it('volle Lifte mit Schlange senken die Stimmung nur langsam', () => {
    const state = createFixtureState();
    // Lift war die letzte Stunde voll ausgelastet; 300 Gäste stehen an (15 Minuten Wartezeit).
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.usage = { perMinute: new Array<number>(60).fill(lift.capacityPerMinute), lastMinute: Math.floor(state.time / 60), since: state.time - 7200 };
    for (let i = 0; i < 300; i++) {
      state.guests.push({ id: `q${i}`, skill: 'intermediate', activity: { kind: 'queueing', liftId: 'lift-1', since: state.time }, position: { x: 0, y: 0, z: 260 }, arrivedAt: state.time, departAt: state.time + 7200, runs: 0 });
    }
    const game = new Game(state, createFixtureTerrain());
    registerModules(game, 'resort', 'skiers');
    runSeconds(game, 600);
    const waiting = game.state.guests.filter((g) => g.activity.kind === 'queueing');
    expect(waiting.length).toBeGreaterThan(50);
    const loss = START_MOOD - waiting.reduce((sum, g) => sum + (g.mood ?? START_MOOD), 0) / waiting.length;
    // In 10 Spielminuten höchstens 10 × 0,1 Punkte, aber spürbar.
    expect(loss).toBeGreaterThan(0.1);
    expect(loss).toBeLessThanOrEqual(10 * MOOD_LIFT_FULL_LOSS + 1e-9);
    expect(game.state.satisfaction).toBeGreaterThan(START_MOOD - 1.5);
  });
});

describe('Verteilung nach Pistenart', () => {
  it('bei freien Pisten aller Arten etwa 40 % blau, 40 % rot, 20 % schwarz (Vorlieben × Können)', () => {
    const share: Record<Difficulty, number> = { blue: 0, red: 0, black: 0 };
    for (const [skill, weight] of SKILL_WEIGHTS) {
      const preference = PISTE_PREFERENCE[skill];
      const total = (preference.blue ?? 0) + (preference.red ?? 0) + (preference.black ?? 0);
      for (const d of ['blue', 'red', 'black'] as const) share[d] += (weight * (preference[d] ?? 0)) / total;
    }
    expect(share.blue).toBeCloseTo(0.4, 1);
    expect(share.red).toBeCloseTo(0.4, 1);
    expect(share.black).toBeCloseTo(0.2, 1);
  });

  it('im Lauf: Abfahrten ausgewogen auf blau, rot und schwarz', () => {
    const state = createInitialState(7, { balance: 0, ticketPrice: 60 });
    state.lifts.push(chair('lift-1', 0, true));
    state.pistes.push(
      piste('piste-1', 'blue', [{ x: -60, z: -100 }, { x: -200, z: 300 }, { x: -100, z: 740 }]),
      piste('piste-2', 'red', [{ x: 60, z: -100 }, { x: 200, z: 300 }, { x: 100, z: 740 }]),
      piste('piste-3', 'black', [{ x: 0, z: -30 }, { x: 0, z: 740 }]),
    );
    for (const p of state.pistes) p.width = 45;
    state.nextId = 4;
    const game = new Game(state, wideTerrain());
    game.register(createSkiersModule());
    game.state.economy.arrivalsPerHour = 400;
    const runs: Record<string, number> = {};
    game.events.on('guestFinishedRun', (e: GameEvent & { type: 'guestFinishedRun' }) => {
      runs[e.pisteId] = (runs[e.pisteId] ?? 0) + 1;
    });
    runSeconds(game, 3600);
    const total = (runs['piste-1'] ?? 0) + (runs['piste-2'] ?? 0) + (runs['piste-3'] ?? 0);
    expect(total).toBeGreaterThan(200);
    const blue = (runs['piste-1'] ?? 0) / total;
    const red = (runs['piste-2'] ?? 0) / total;
    const black = (runs['piste-3'] ?? 0) / total;
    // Vorher: rund 56 % blau, 32 % rot, 12 % schwarz.
    expect(blue).toBeLessThan(0.5);
    expect(red).toBeGreaterThan(0.3);
    expect(black).toBeGreaterThan(0.14);
  });
});

describe('Mittelstation teilt die Kapazität', () => {
  it('oberhalb der Mittelstation fahren nie mehr Gäste, als die Gondel-Kapazität erlaubt', () => {
    const state = createFixtureState();
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.type = 'gondola';
    lift.middle = { x: 0, z: 50 };
    // Piste von der Bergstation bis zur Mittelstation: dort steigen Gäste wieder ein (eigene Schlange).
    state.pistes.push({ id: 'piste-5', difficulty: 'red', width: 30, points: [{ x: -30, z: -150 }, { x: -40, z: 40 }], builtAt: 0 , condition: 100});
    const game = new Game(state, createFixtureTerrain());
    game.register(createSkiersModule());
    game.state.economy.arrivalsPerHour = 3000;
    const net = buildNetwork(game.state, game.terrain);
    const info = net.liftById.get('lift-1');
    const section = net.liftById.get('lift-1:middle');
    if (!info || !section || info.middleProgress === null) throw new Error('Netz ohne Mittelstation');
    const middleAt = info.middleProgress;
    const spacingMeters = (lift.speed * 60) / lift.capacityPerMinute;
    const allowed = Math.floor(section.cableLength / spacingMeters) + 2;
    let most = 0;
    let middleBoarded = 0;
    game.events.on('guestBoardedLift', (e) => {
      const guest = game.state.guests.find((g) => g.id === e.guestId);
      if (guest?.activity.kind === 'riding' && guest.activity.liftId === 'lift-1:middle') middleBoarded++;
    });
    runSeconds(game, 2400, () => {
      let above = 0;
      for (const g of game.state.guests) {
        const a = g.activity;
        if (a.kind !== 'riding') continue;
        if (a.liftId === 'lift-1:middle' || (a.liftId === 'lift-1' && a.progress >= middleAt)) above++;
      }
      most = Math.max(most, above);
    });
    // Es steigen tatsächlich Gäste an der Mitte ein, aber oben wird es nicht dichter als die Kapazität.
    expect(middleBoarded).toBeGreaterThan(5);
    expect(most).toBeLessThanOrEqual(allowed);
  });
});

describe('8er-Sessellift', () => {
  it('Gäste befahren einen 8er und er fördert mehr als ein 4er', () => {
    const ridden = (type: 'chair4' | 'chair8'): number => {
      const state = createInitialState(7, { balance: 0, ticketPrice: 60 });
      const lift = chair('lift-1', 0, true);
      lift.type = type;
      lift.capacityPerMinute = type === 'chair8' ? 80 : 40;
      state.lifts.push(lift);
      state.pistes.push(piste('piste-1', 'blue', [{ x: 60, z: -100 }, { x: 150, z: 300 }, { x: 60, z: 740 }]));
      state.nextId = 2;
      const game = new Game(state, wideTerrain());
      game.register(createSkiersModule());
      game.state.economy.arrivalsPerHour = 1500;
      let boardings = 0;
      game.events.on('guestBoardedLift', () => boardings++);
      runSeconds(game, 3600);
      return boardings;
    };
    const eight = ridden('chair8');
    expect(eight).toBeGreaterThan(100);
    expect(eight).toBeGreaterThan(ridden('chair4'));
  }, 60_000);
});
