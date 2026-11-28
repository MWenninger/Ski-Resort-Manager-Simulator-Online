import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import type { GameEvent } from '../core/events';
import { liftRidePath, riderPoint } from '../core/geometry';
import { createInitialState } from '../core/initial-state';
import { createLiftUsage, type Guest } from '../core/state';
import type { Terrain, Zone } from '../core/terrain';
import { createFixtureGame, staticTerrain } from '../core/testing/fixture';
import { createSkiersModule } from './index';
import { buildNetwork } from './network';
import { progressAt } from './motion';
import { guestPosition, MAX_GUESTS, MIN_SKI_SPEED, skiSpeed } from './sim';
import { recordEvents, registerModules, runSeconds } from '../testing/helpers';

function setup(arrivalsPerHour: number): { game: Game; events: GameEvent[] } {
  const game = createFixtureGame();
  game.register(createSkiersModule());
  game.state.economy.arrivalsPerHour = arrivalsPerHour;
  const events = recordEvents(game);
  return { game, events };
}

function count(events: GameEvent[], type: GameEvent['type']): number {
  return events.filter((event) => event.type === type).length;
}

describe('Gäste', () => {
  it('kommen an, fahren Lift und Piste und beenden Runden', () => {
    const { game, events } = setup(300);
    runSeconds(game, 600);
    expect(count(events, 'guestArrived')).toBeGreaterThan(30);
    expect(count(events, 'guestBoardedLift')).toBeGreaterThan(10);
    expect(count(events, 'guestFinishedRun')).toBeGreaterThan(0);
    expect(game.state.guests.some((guest) => guest.runs >= 1)).toBe(true);
    const kinds = new Set(game.state.guests.map((guest) => guest.activity.kind));
    expect(kinds.has('riding')).toBe(true);
    expect(kinds.has('skiing')).toBe(true);
  });

  it('Anfänger nehmen notfalls eine rote Piste, wenn es nichts Leichteres gibt', () => {
    const { game, events } = setup(300);
    runSeconds(game, 1800);
    const beginners = new Set(game.state.guests.filter((g) => g.skill === 'beginner').map((g) => g.id));
    const boardedBeginner = events.some((event) => event.type === 'guestBoardedLift' && beginners.has(event.guestId));
    expect(boardedBeginner).toBe(true);
  });

  it('merken sich die zuletzt gefahrene Piste', () => {
    const { game } = setup(300);
    runSeconds(game, 900);
    const skied = game.state.guests.filter((guest) => guest.runs >= 1);
    expect(skied.length).toBeGreaterThan(0);
    expect(skied.every((guest) => guest.lastPisteId !== undefined)).toBe(true);
  });

  it('melden guestGaveUp, wenn niemand ihnen eine passende Piste bietet', () => {
    const { game, events } = setup(300);
    game.state.pistes.length = 0;
    runSeconds(game, 900);
    const gaveUp = events.filter((event) => event.type === 'guestGaveUp');
    expect(gaveUp.length).toBeGreaterThan(0);
  });

  it('bei Überlast wächst die Schlange, Einstiege bleiben unter der Kapazität', () => {
    const { game, events } = setup(3000);
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.capacityPerMinute = 6;
    let boardedBefore = 0;
    for (let minute = 0; minute < 20; minute++) {
      runSeconds(game, 60);
      const boarded = count(events, 'guestBoardedLift');
      // pro Minute höchstens Kapazität (+1 für den Takt am Minutenrand)
      expect(boarded - boardedBefore).toBeLessThanOrEqual(7);
      boardedBefore = boarded;
    }
    expect(boardedBefore).toBeLessThanOrEqual(6 * 20 + 1);
    expect(boardedBefore).toBeGreaterThan(6 * 15);
    const queueing = game.state.guests.filter((guest) => guest.activity.kind === 'queueing');
    expect(queueing.length).toBeGreaterThan(40);
    // Niemand stellt sich bei mehr als 15 Minuten Wartezeit an.
    expect(queueing.length).toBeLessThanOrEqual(6 * 15 + 1);
  });

  it('läuft deterministisch, auch nach Speichern und Laden', () => {
    const a = setup(400).game;
    const b = setup(400).game;
    runSeconds(a, 900);
    runSeconds(b, 900);
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));

    const loaded = new Game(JSON.parse(JSON.stringify(a.state)), a.terrain);
    loaded.register(createSkiersModule());
    runSeconds(a, 900);
    runSeconds(loaded, 900);
    expect(JSON.stringify(loaded.state)).toBe(JSON.stringify(a.state));
    expect(a.state.guests.length).toBeGreaterThan(0);
  });

  it('nach Abriss des Lifts hängt niemand mehr am Lift', () => {
    const { game } = setup(600);
    runSeconds(game, 600);
    const onLift = (): number =>
      game.state.guests.filter(
        (guest) =>
          (guest.activity.kind === 'queueing' || guest.activity.kind === 'riding') && guest.activity.liftId === 'lift-1',
      ).length;
    expect(onLift()).toBeGreaterThan(0);
    // wie der Abriss in src/resort/: erst aus dem Zustand entfernen, dann melden
    game.state.lifts = game.state.lifts.filter((lift) => lift.id !== 'lift-1');
    game.events.emit({ type: 'demolished', targetId: 'lift-1', kind: 'lift', refund: 0 });
    expect(onLift()).toBe(0);
    runSeconds(game, 60);
    expect(onLift()).toBe(0);
    for (const guest of game.state.guests) {
      expect(guest.activity.kind).not.toBe('queueing');
      expect(guest.activity.kind).not.toBe('riding');
      expect(Number.isFinite(guest.position.y)).toBe(true);
    }
  });

  it('meldet Abriss auch dann richtig, wenn der Lift noch im Zustand steht', () => {
    const { game } = setup(600);
    runSeconds(game, 600);
    game.events.emit({ type: 'demolished', targetId: 'lift-1', kind: 'lift', refund: 0 });
    game.state.lifts = [];
    runSeconds(game, 5);
    expect(game.state.guests.every((g) => g.activity.kind !== 'queueing' && g.activity.kind !== 'riding')).toBe(true);
  });

  it('Gäste auf einer abgerissenen Piste werden umgeleitet', () => {
    const { game } = setup(600);
    runSeconds(game, 900);
    expect(game.state.guests.some((g) => g.activity.kind === 'skiing')).toBe(true);
    game.state.pistes = [];
    game.events.emit({ type: 'demolished', targetId: 'piste-2', kind: 'piste', refund: 0 });
    expect(game.state.guests.some((g) => g.activity.kind === 'skiing')).toBe(false);
  });

  it('Gäste verlassen das Gebiet nach departAt', () => {
    const { game, events } = setup(300);
    runSeconds(game, 600);
    game.state.economy.arrivalsPerHour = 0;
    // Die Aufenthaltsdauer ist höchstens 5 Stunden; danach eine Runde plus Fußweg.
    runSeconds(game, 5 * 3600 + 900);
    expect(game.state.guests.length).toBe(0);
    expect(count(events, 'guestLeft')).toBe(count(events, 'guestArrived'));
  });

  it('R6: Wer am Berg (Pistenende an der Talstation eines oberen Lifts) aufhören will, fährt erst ins Tal und läuft nicht quer über den Berg', () => {
    const game = createFixtureGame();
    game.register(createSkiersModule());
    game.state.economy.arrivalsPerHour = 0;
    // Oberer Lift mit der Talstation nahe der Bergstation von Lift 1; „piste-5“ endet dort am Berg (nicht im Tal).
    game.state.lifts.push({
      id: 'lift-3',
      type: 'chair4',
      bottom: { x: 40, z: -120 },
      top: { x: 30, z: -400 },
      capacityPerMinute: 20,
      speed: 5,
      builtAt: 0,
      feeder: false,
      usage: createLiftUsage(0),
    });
    game.state.pistes.push({ id: 'piste-5', points: [{ x: 30, z: -400 }, { x: 40, z: -130 }], difficulty: 'red', width: 30, builtAt: 0, condition: 100 });
    game.state.nextId = 6;
    const end = { x: 40, z: -130 };
    expect(game.terrain.zoneAt(end.x, end.z)).not.toBe('valley');
    const now = game.state.time;
    const guest: Guest = {
      id: 'guest-1',
      skill: 'intermediate',
      activity: { kind: 'skiing', pisteId: 'piste-5', progress: 0.9, since: now, until: now + 10 },
      position: { x: 30, y: game.terrain.heightAt(30, -400), z: -400 },
      arrivedAt: now - 3600,
      departAt: now - 60,
      runs: 3,
    };
    game.state.guests.push(guest);
    const walks: { from: { x: number; z: number } | undefined }[] = [];
    let skiedValleyRun = false;
    for (let i = 0; i < 400; i++) {
      game.step(1);
      const a = guest.activity;
      if (a.kind === 'leaving') walks.push({ from: a.from });
      if (a.kind === 'skiing' && a.pisteId !== 'piste-5') skiedValleyRun = true;
      if (game.state.guests.length === 0) break;
    }
    // Er fährt zuerst die Abfahrt ins Tal und geht erst von dort zum Ausgang.
    expect(skiedValleyRun).toBe(true);
    expect(game.state.guests.length).toBe(0);
    expect(walks.length).toBeGreaterThan(0);
    for (const walk of walks) {
      expect(walk.from).toBeDefined();
      expect(game.terrain.zoneAt(walk.from?.x ?? 0, walk.from?.z ?? 0)).toBe('valley');
    }
  });

  it('R6: Ohne Strecke ins Tal in der Nähe bleibt es beim alten Weg (direkt zum Ausgang)', () => {
    const game = createFixtureGame();
    game.register(createSkiersModule());
    game.state.economy.arrivalsPerHour = 0;
    const now = game.state.time;
    const guest: Guest = {
      id: 'guest-1',
      skill: 'intermediate',
      activity: { kind: 'walking', target: { x: 400, z: -200 }, from: { x: 400, z: -200 }, since: now },
      position: { x: 400, y: game.terrain.heightAt(400, -200), z: -200 },
      arrivedAt: now - 3600,
      departAt: now - 60,
      runs: 3,
    };
    game.state.guests.push(guest);
    for (let i = 0; i < 5; i++) game.step(1);
    expect(guest.activity.kind).toBe('leaving');
  });

  it('hält die Obergrenze gleichzeitiger Gäste ein', () => {
    const { game } = setup(400_000);
    runSeconds(game, 120);
    expect(game.state.guests.length).toBeLessThanOrEqual(MAX_GUESTS);
    expect(game.state.guests.length).toBeGreaterThan(MAX_GUESTS / 2);
  });
});

describe('Gäste im Lift je Typ', () => {
  it('Schlepplift: Fahrende stehen am Boden, genau auf der Fahrlinie', () => {
    const { game } = setup(300);
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.type = 'drag';
    runSeconds(game, 300);
    const path = liftRidePath(game.terrain, lift);
    const net = buildNetwork(game.state, game.terrain);
    const riders = game.state.guests.filter((g) => g.activity.kind === 'riding');
    expect(riders.length).toBeGreaterThan(0);
    for (const guest of riders) {
      if (guest.activity.kind !== 'riding') continue;
      const expected = riderPoint(path, progressAt(guest.activity, game.state.time));
      const position = guestPosition(game.terrain, net, guest, game.state.time);
      expect(position.y).toBeCloseTo(expected.y);
      expect(position.y).toBeCloseTo(game.terrain.heightAt(position.x, position.z), 0);
    }
  });

  it('Gondel mit Mittelstation: Fahrt über beide Abschnitte bis zur Bergstation', () => {
    const { game, events } = setup(300);
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.type = 'gondola';
    lift.middle = { x: 0, z: 50 };
    runSeconds(game, 900);
    const path = liftRidePath(game.terrain, lift);
    const net = buildNetwork(game.state, game.terrain);
    const riders = game.state.guests.filter((g) => g.activity.kind === 'riding');
    expect(riders.length).toBeGreaterThan(0);
    for (const guest of riders) {
      if (guest.activity.kind !== 'riding') continue;
      const expected = riderPoint(path, progressAt(guest.activity, game.state.time));
      const position = guestPosition(game.terrain, net, guest, game.state.time);
      expect(position.x).toBeCloseTo(expected.x);
      expect(position.z).toBeCloseTo(expected.z);
      expect(position.y).toBeCloseTo(expected.y);
    }
    expect(count(events, 'guestFinishedRun')).toBeGreaterThan(0);
  });
});

describe('Zubringer, Liftwahl und Hütten', () => {
  function addSecondLift(game: Game): void {
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    game.state.lifts.push({ ...lift, id: 'lift-9', bottom: { x: -60, z: 250 }, top: { x: -60, z: -150 }, usage: createLiftUsage(0) });
    game.state.pistes.push({
      id: 'piste-9',
      points: [
        { x: -30, z: -150 },
        { x: 0, z: 0 },
        { x: -30, z: 240 },
      ],
      difficulty: 'red',
      width: 30,
      builtAt: 0,
      condition: 100,
    });
  }

  it('ohne Zubringer-Lift kommen keine Gäste an', () => {
    const { game, events } = setup(600);
    for (const lift of game.state.lifts) lift.feeder = false;
    runSeconds(game, 900);
    expect(count(events, 'guestArrived')).toBe(0);
  });

  it('neue Gäste starten nur an Zubringern, später sind alle erreichbaren Lifte erlaubt', () => {
    const { game, events } = setup(300);
    addSecondLift(game);
    const second = game.state.lifts[1];
    if (!second) throw new Error('zweiter Lift fehlt');
    second.feeder = false;
    runSeconds(game, 600);
    const firstBoardings = events.filter(
      (e) => e.type === 'guestBoardedLift' && game.state.guests.find((g) => g.id === e.guestId)?.runs === 0,
    );
    expect(firstBoardings.length).toBeGreaterThan(5);
    expect(firstBoardings.every((e) => e.type === 'guestBoardedLift' && e.liftId === 'lift-1')).toBe(true);
  });

  it('verteilen sich bei zwei gleichwertigen Liften auf beide (je mindestens 25 %)', () => {
    const { game, events } = setup(400);
    addSecondLift(game);
    runSeconds(game, 2400);
    const boardings = events.filter((e) => e.type === 'guestBoardedLift');
    expect(boardings.length).toBeGreaterThan(100);
    for (const id of ['lift-1', 'lift-9']) {
      const share = boardings.filter((e) => e.type === 'guestBoardedLift' && e.liftId === id).length / boardings.length;
      expect(share).toBeGreaterThan(0.25);
    }
  });

  it('Zubringer werden nach Kapazität gewichtet: der größere bekommt mehr Gäste', () => {
    const { game, events } = setup(400);
    addSecondLift(game);
    const [first, second] = game.state.lifts;
    if (!first || !second) throw new Error('Lifte fehlen');
    first.capacityPerMinute = 60;
    second.capacityPerMinute = 15;
    runSeconds(game, 1800);
    const at = (id: string): number => events.filter((e) => e.type === 'guestBoardedLift' && e.liftId === id).length;
    expect(at('lift-1')).toBeGreaterThan(at('lift-9'));
    expect(at('lift-9')).toBeGreaterThan(0);
  });

  it('Gäste kehren in eine Hütte ein, bezahlen und fahren weiter', () => {
    const { game, events } = setup(600);
    game.state.huts.push({ id: 'hut-5', type: 'lodge', level: 1, position: { x: 105, z: 0 }, builtAt: 0 });
    runSeconds(game, 2 * 3600);
    expect(count(events, 'hutVisited')).toBeGreaterThan(5);
    expect(game.state.guests.some((g) => g.ate === true && g.runs >= 1)).toBe(true);
  });

  it('eine abgerissene Hütte entlässt die Essenden', () => {
    const { game } = setup(600);
    game.state.huts.push({ id: 'hut-5', type: 'lodge', level: 1, position: { x: 105, z: 0 }, builtAt: 0 });
    for (let i = 0; i < 2 * 3600 && !game.state.guests.some((g) => g.activity.kind === 'eating'); i++) game.step(1);
    expect(game.state.guests.some((g) => g.activity.kind === 'eating')).toBe(true);
    game.state.huts.length = 0;
    game.events.emit({ type: 'demolished', targetId: 'hut-5', kind: 'hut', refund: 0 });
    expect(game.state.guests.some((g) => g.activity.kind === 'eating')).toBe(false);
  });

  it('Aufgeben senkt die Zufriedenheit (inzwischen um 0,5 je Gast)', () => {
    const { game } = setup(300);
    game.state.pistes.length = 0;
    runSeconds(game, 900);
    expect(game.state.satisfaction).toBeLessThan(75);
  });
});

describe('fast flache Pisten', () => {
  /** Sanfter Hang mit 1,5 % Gefälle Richtung +z (Höhe 500 m bei z = 0); Tal ab z = -250, überall bebaubar. */
  function gentleTerrain(): Terrain {
    const size = 2000;
    const half = size / 2;
    const heightAt = (_x: number, z: number): number => 500 - z * 0.015;
    const contains = (x: number, z: number): boolean => Math.abs(x) <= half && Math.abs(z) <= half;
    return staticTerrain({
      width: size,
      depth: size,
      minHeight: 480,
      maxHeight: 520,
      treeLine: 2000,
      arrival: { x: 0, z: 450 },
      heightAt,
      slopeAt: () => 0.015,
      zoneAt: (_x, z): Zone => (z >= -250 ? 'valley' : 'meadow'),
      isBuildable: contains,
      contains,
    });
  }

  it('das Tempo fällt auch ohne Gefälle nicht unter MIN_SKI_SPEED', () => {
    for (const skill of ['beginner', 'intermediate', 'expert'] as const) {
      for (const id of ['g-1', 'g-2', 'g-3', 'g-4']) {
        const guest = { id, skill } as Guest;
        expect(skiSpeed(guest, 0)).toBeGreaterThanOrEqual(MIN_SKI_SPEED);
        expect(skiSpeed(guest, 0)).toBeGreaterThanOrEqual(2.5);
      }
    }
  });

  it('eine Piste mit 3 m Höhenunterschied auf 200 m lässt sich bauen, und Gäste fahren sie bis zum Ende', () => {
    const game = new Game(createInitialState(7, { balance: 10_000_000, ticketPrice: 40 }), gentleTerrain());
    registerModules(game, 'resort', 'skiers');
    // Lift: 700 m, 10,5 m Höhenunterschied (Talstation 495,5 m, Bergstation 506 m)
    const lift = game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 300 }, top: { x: 0, z: -400 } });
    expect(lift.ok).toBe(true);
    // Piste ab der Bergstation: 200 m, 3 m Höhenunterschied (1,5 %), endet im Tal
    const built = game.execute({ type: 'buildPiste', points: [{ x: 0, z: -400 }, { x: 0, z: -200 }] });
    expect(built.ok).toBe(true);
    const piste = game.state.pistes.find((p) => p.id === (built.ok ? built.id : ''));
    expect(piste?.difficulty).toBe('blue');
    game.state.economy.arrivalsPerHour = 300;
    const events = recordEvents(game);
    runSeconds(game, 1800);
    const finished = events.filter((e) => e.type === 'guestFinishedRun' && e.pisteId === piste?.id);
    expect(finished.length).toBeGreaterThan(0);
    expect(game.state.guests.some((g) => g.runs >= 1)).toBe(true);
  });
});
