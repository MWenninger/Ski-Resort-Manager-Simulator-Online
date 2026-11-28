// Talweg der Heimgehenden in der Simulation: Aufbau wie im Referenz-Spielstand auf dem Testberg
// (Gondel aus dem Tal, Sessel am Berg, dessen Piste mitten am Berg endet, keine Piste ins Tal).
import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import type { GameEvent } from '../core/events';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createLiftUsage, type Guest, type Lift, type Piste, type SkillLevel, type Vec2 } from '../core/state';
import { isInValley } from '../core/connect';
import { descentId } from '../core/lift-ids';
import { EXIT_SEARCH_WINDOW } from './sim';
import { newGame, roundTripState, recordEvents, registerModules } from '../testing/helpers';

const terrain = createFixtureTerrain();
const GONDOLA = 'lift-90';
const DOWN = descentId(GONDOLA);
const CHAIR = 'lift-91';
const CHAIR2 = 'lift-94';
const CHAIR_BOTTOM: Vec2 = { x: -300, z: -100 };
const CHAIR_RUN_END: Vec2 = { x: -300, z: -80 };

function lift(id: string, type: Lift['type'], bottom: Vec2, top: Vec2, capacityPerMinute: number, extra: Partial<Lift> = {}): Lift {
  return { id, type, bottom: { ...bottom }, top: { ...top }, capacityPerMinute, speed: 5, builtAt: 0, feeder: false, usage: createLiftUsage(0), ...extra };
}

function piste(id: string, points: Vec2[], difficulty: Piste['difficulty'] = 'red'): Piste {
  return { id, points, difficulty, width: 30, builtAt: 0, condition: 100 };
}

interface Options {
  descentAllowed?: boolean;
  valleyRun?: boolean;
  secondChair?: boolean;
  chairCapacity?: number;
}

/** Gondel vom Tal (z 300) bis z −400, Sessel von z −100 bis z −400 (Bergstation 60 m neben der Gondel), Piste zurück zum Sessel. */
function setup(opts: Options = {}): { game: Game; events: GameEvent[] } {
  const state = createFixtureState();
  state.lifts = [
    lift(GONDOLA, 'gondola', { x: 0, z: 300 }, { x: 0, z: -400 }, 20, { feeder: true, ...(opts.descentAllowed === false ? { descentAllowed: false } : {}) }),
    lift(CHAIR, 'chair6', CHAIR_BOTTOM, { x: -60, z: -400 }, opts.chairCapacity ?? 20),
  ];
  state.pistes = [piste('piste-92', [{ x: -100, z: -380 }, { x: -250, z: -250 }, CHAIR_RUN_END])];
  if (opts.secondChair) state.lifts.push(lift(CHAIR2, 'chair6', { x: -240, z: -130 }, { x: -40, z: -400 }, 20));
  if (opts.valleyRun) state.pistes.push(piste('piste-93', [{ x: -80, z: -390 }, { x: -150, z: -50 }, { x: -200, z: 250 }]));
  state.nextId = 100;
  state.economy.arrivalsPerHour = 0;
  const game = new Game(state, terrain);
  registerModules(game, 'resort', 'skiers');
  const events = recordEvents(game);
  return { game, events };
}

let nextGuest = 7000;

/** Heimgehender (Aufenthalt vorbei) am Ende der Sessel-Piste, kurz vor der Sessel-Talstation. */
function homeBound(game: Game, skill: SkillLevel = 'intermediate', offset = 0): Guest {
  const now = game.state.time;
  const guest: Guest = {
    id: `guest-${nextGuest++}`,
    skill,
    activity: { kind: 'skiing', pisteId: 'piste-92', progress: 0.97, since: now, until: now + 3 + offset },
    position: { x: CHAIR_RUN_END.x, y: terrain.heightAt(CHAIR_RUN_END.x, CHAIR_RUN_END.z), z: CHAIR_RUN_END.z },
    arrivedAt: now - 3 * 3600,
    departAt: now - 60,
    runs: 4,
    lastPisteId: 'piste-92',
  };
  game.state.guests.push(guest);
  return guest;
}

/** Abschnitte der Aktivität (Art und Lift) eines Gasts, bis er geht oder `seconds` vorbei sind. */
function trace(game: Game, guest: Guest, seconds: number): { steps: string[]; leavingFrom: Vec2[]; goneAfter: number } {
  const steps: string[] = [];
  const leavingFrom: Vec2[] = [];
  let last = '';
  for (let i = 1; i <= seconds; i++) {
    game.step(1);
    if (!game.state.guests.includes(guest)) return { steps, leavingFrom, goneAfter: i };
    const a = guest.activity;
    const key = a.kind === 'queueing' || a.kind === 'riding' ? `${a.kind}:${a.liftId}` : a.kind === 'skiing' ? `skiing:${a.pisteId}` : a.kind;
    const label = a.kind === 'leaving' || a.kind === 'walking' ? `${key}@${a.from?.x},${a.from?.z}` : key;
    if (label !== last) {
      steps.push(key);
      last = label;
      if (a.kind === 'leaving' && a.from) leavingFrom.push(a.from);
    }
  }
  return { steps, leavingFrom, goneAfter: Infinity };
}

describe('Talweg der Heimgehenden', () => {
  it('Heimgehender an der Sessel-Talstation fährt Sessel, geht zur Gondel-Bergstation und fährt talwärts', () => {
    const { game } = setup();
    const guest = homeBound(game);
    const { steps, leavingFrom, goneAfter } = trace(game, guest, 3 * 3600);
    // Ohne Schlange steigt er im selben Schritt ein, in dem er sich anstellt (die Schlange taucht im Verlauf nicht auf).
    expect(steps).toEqual(['skiing:piste-92', 'walking', `riding:${CHAIR}`, 'walking', `riding:${DOWN}`, 'leaving']);
    expect(leavingFrom.length).toBeGreaterThan(0);
    for (const from of leavingFrom) expect(isInValley(terrain, from)).toBe(true);
    // Sessel gut 1 Min., Fußweg 60 m, Gondel gut 2 Min., Fußweg aus dem Tal: deutlich unter einer Stunde.
    expect(goneAfter).toBeLessThan(3600);
  });

  it('gesperrte Talfahrt: alter gerader Fußweg vom Pistenende als letzter Rückfall', () => {
    const { game } = setup({ descentAllowed: false });
    const guest = homeBound(game);
    const { steps, leavingFrom, goneAfter } = trace(game, guest, 3 * 3600);
    expect(steps).toEqual(['skiing:piste-92', 'leaving']);
    expect(isInValley(terrain, leavingFrom[0] ?? { x: 0, z: 0 })).toBe(false);
    expect(goneAfter).toBeLessThan(3 * 3600);
  });

  it('mit passender Talpiste fährt er die Piste statt der Gondel', () => {
    const { game } = setup({ valleyRun: true });
    const guest = homeBound(game);
    const { steps, leavingFrom, goneAfter } = trace(game, guest, 3 * 3600);
    expect(steps.some((s) => s.endsWith(DOWN))).toBe(false);
    expect(steps).toContain('skiing:piste-93');
    for (const from of leavingFrom) expect(isInValley(terrain, from)).toBe(true);
    expect(goneAfter).toBeLessThan(3 * 3600);
  });

  it('Anfänger mit nur schwarzer Talpiste nimmt die Gondel', () => {
    const { game } = setup({ valleyRun: true });
    const black = game.state.pistes.find((p) => p.id === 'piste-93');
    if (!black) throw new Error('keine Talpiste');
    black.difficulty = 'black';
    // Die Sessel-Piste blau, damit der Anfänger überhaupt eine passende hat.
    const blue = game.state.pistes.find((p) => p.id === 'piste-92');
    if (blue) blue.difficulty = 'blue';
    const guest = homeBound(game, 'beginner');
    const { steps, goneAfter } = trace(game, guest, 3 * 3600);
    expect(steps).toContain(`riding:${DOWN}`);
    expect(steps).not.toContain('skiing:piste-93');
    expect(goneAfter).toBeLessThan(3600);
  });

  it('Aufgeben am Sessel: geht heim, meidet diese Schlange und nimmt den anderen Sessel', () => {
    const { game, events } = setup({ secondChair: true });
    const now = game.state.time;
    const guest: Guest = {
      id: `guest-${nextGuest++}`,
      skill: 'intermediate',
      activity: { kind: 'queueing', liftId: CHAIR, since: now - 30 * 60 - 5 },
      position: { x: CHAIR_BOTTOM.x, y: terrain.heightAt(CHAIR_BOTTOM.x, CHAIR_BOTTOM.z), z: CHAIR_BOTTOM.z - 10 },
      arrivedAt: now - 3600,
      departAt: now + 3600,
      runs: 2,
    };
    game.state.guests.push(guest);
    // Die Weckzeit (30 Min. nach dem Anstellen) ist vorbei: Aufgeben noch vor dem Einstieg in diesem Schritt.
    game.step(1);
    expect(events.some((e) => e.type === 'guestGaveUp' && e.guestId === guest.id && e.reason === 'wait')).toBe(true);
    expect(guest.departAt).toBeLessThanOrEqual(game.state.time);
    const a = guest.activity;
    expect(a.kind === 'queueing' && a.liftId === CHAIR).toBe(false);
    const { steps } = trace(game, guest, 3600);
    expect(steps.some((s) => s === `queueing:${CHAIR}`)).toBe(false);
    expect(a.kind === 'walking' || (a.kind === 'queueing' && a.liftId === CHAIR2)).toBe(true);
    expect(steps).toContain(`riding:${CHAIR2}`);
    expect(steps).toContain(`riding:${DOWN}`);
  });

  /** Lässt alle Gäste laufen, bis keiner mehr da ist; zählt je Gast die Wechsel der Aktivität und die Talfahrten. */
  function runAll(game: Game, guests: readonly Guest[]): { maxChanges: number; descended: number } {
    const changes = new Map<Guest, number>();
    const lastKey = new Map<Guest, string>();
    const descended = new Set<Guest>();
    for (let i = 0; i < EXIT_SEARCH_WINDOW + 3600 && game.state.guests.length > 0; i++) {
      game.step(1);
      for (const g of game.state.guests) {
        const a = g.activity;
        const key = `${a.kind}:${a.kind === 'queueing' || a.kind === 'riding' ? a.liftId : a.kind === 'skiing' ? a.pisteId : ''}`;
        if (a.kind === 'riding' && a.liftId === DOWN) descended.add(g);
        if (lastKey.get(g) !== key) {
          lastKey.set(g, key);
          changes.set(g, (changes.get(g) ?? 0) + 1);
        }
      }
    }
    expect(game.state.guests.length).toBe(0);
    return { maxChanges: Math.max(0, ...guests.map((g) => changes.get(g) ?? 0)), descended: guests.filter((g) => descended.has(g)).length };
  }

  const SKILLS: readonly SkillLevel[] = ['beginner', 'intermediate', 'expert'];

  it('viele Heimgehende bei vollem Sessel: keine Schleife, alle gehen in begrenzter Zeit, die meisten per Gondel', () => {
    const { game } = setup({ chairCapacity: 4 });
    const guests: Guest[] = [];
    for (let i = 0; i < 60; i++) guests.push(homeBound(game, SKILLS[i % 3] ?? 'intermediate', i));
    const { maxChanges, descended } = runAll(game, guests);
    expect(maxChanges).toBeLessThanOrEqual(8);
    // Bei 4 Gästen je Minute stehen die Letzten gut 15 Minuten an, geben aber nicht auf: alle fahren talwärts.
    expect(descended).toBe(guests.length);
  });

  it('Bergstation mit Talpiste und Piste mitten am Berg (chooseAtTop unverändert): keine Endlosschleife', () => {
    const { game } = setup({ valleyRun: true });
    const guests: Guest[] = [];
    for (let i = 0; i < 40; i++) guests.push(homeBound(game, i % 2 === 0 ? 'intermediate' : 'expert', i));
    const { maxChanges, descended } = runAll(game, guests);
    // Wer oben zufällig die Piste zum Sessel wählt, fährt noch eine Runde; im Mittel wenige, nie endlos.
    expect(maxChanges).toBeLessThanOrEqual(30);
    expect(descended).toBe(0);
  });

  it('Speichern und Laden mitten im Heimweg gleicht dem ununterbrochenen Lauf', () => {
    const { game } = setup({ chairCapacity: 6 });
    for (let i = 0; i < 40; i++) homeBound(game, i % 2 === 0 ? 'intermediate' : 'expert', i * 3);
    for (let i = 0; i < 200; i++) game.step(1);
    const s = game.state;
    const kinds = new Set(s.guests.map((g) => (g.activity.kind === 'queueing' || g.activity.kind === 'riding' ? `${g.activity.kind}:${g.activity.liftId}` : g.activity.kind)));
    expect(kinds.has(`queueing:${CHAIR}`) || kinds.has(`riding:${CHAIR}`)).toBe(true);
    const g2 = newGame(roundTripState(s, 'x'), createFixtureTerrain(), 'resort', 'skiers');
    let sawDescent = false;
    for (let i = 1; i <= 1500; i++) {
      game.step(1);
      g2.step(1);
      if (s.guests.some((g) => (g.activity.kind === 'queueing' || g.activity.kind === 'riding') && g.activity.liftId === DOWN)) sawDescent = true;
      if (i % 97 === 0) expect(JSON.stringify(g2.state)).toBe(JSON.stringify(s));
    }
    expect(sawDescent).toBe(true);
    expect(JSON.stringify(g2.state)).toBe(JSON.stringify(s));
  });
});
