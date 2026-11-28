// ein Ticket je Aufenthalt. `firstRide` im Ereignis `guestBoardedLift` darf je Gast höchstens einmal kommen
// (auch beim Umstieg vor der ersten Abfahrt und beim Einstieg an der Mittelstation), und jeder fahrende Gast zahlt eins.
import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import { createInitialState } from '../core/initial-state';
import { createLiftUsage, type Difficulty, type GameState, type Lift, type Vec2 } from '../core/state';
import type { Terrain, Zone } from '../core/terrain';
import { staticTerrain } from '../core/testing/fixture';
import { registerModules } from '../testing/helpers';

function longTerrain(): Terrain {
  const size = 4000;
  const half = size / 2;
  const clamp = (v: number): number => Math.max(-half, Math.min(half, v));
  const heightAt = (_x: number, z: number): number => (clamp(z) >= 600 ? 0 : (600 - clamp(z)) * 0.3);
  const contains = (x: number, z: number): boolean => Math.abs(x) <= half && Math.abs(z) <= half;
  return staticTerrain({
    width: size, depth: size, minHeight: 0, maxHeight: heightAt(0, -half), treeLine: 300, arrival: { x: 0, z: 900 }, heightAt,
    slopeAt: (_x, z) => (clamp(z) >= 600 ? 0 : 0.3),
    zoneAt: (x, z): Zone => (heightAt(x, z) < 5 ? 'valley' : 'meadow'),
    isBuildable: contains, contains,
  });
}

function lift(id: string, type: Lift['type'], bottom: Vec2, top: Vec2, feeder: boolean, middle?: Vec2): Lift {
  return { id, type, bottom, top, ...(middle ? { middle } : {}), capacityPerMinute: 40, speed: 5, builtAt: 0, feeder, usage: createLiftUsage(8.5 * 3600) };
}

function zigzag(from: Vec2, to: Vec2, swing: number): Vec2[] {
  const points: Vec2[] = [];
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const side = i === 0 || i === n ? 0 : i % 2 === 0 ? -1 : 1;
    points.push({ x: from.x + (to.x - from.x) * f + side * swing, z: from.z + (to.z - from.z) * f });
  }
  return points;
}

function piste(id: string, difficulty: Difficulty, points: Vec2[]): GameState['pistes'][number] {
  return { id, difficulty, width: 30, points, builtAt: 0, condition: 100 };
}

function stacked(seed: number): Game {
  const state = createInitialState(seed, { balance: 0, ticketPrice: 60 });
  state.lifts.push(lift('lift-1', 'chair4', { x: 0, z: 760 }, { x: 0, z: 0 }, true), lift('lift-2', 'chair4', { x: 40, z: -20 }, { x: 40, z: -800 }, false));
  state.pistes.push(
    piste('P1', 'blue', zigzag({ x: 60, z: 0 }, { x: 60, z: 740 }, 120)),
    piste('P1r', 'red', [{ x: -60, z: 30 }, { x: -60, z: 740 }]),
    piste('P2', 'blue', zigzag({ x: 90, z: -800 }, { x: 70, z: -25 }, 120)),
  );
  state.nextId = 10;
  return withModules(state);
}

/** Gondel mit Mittelstation als Zubringer; Pisten vom Gipfel zur Mitte und von der Mitte ins Tal. */
function gondolaWithMiddle(seed: number): Game {
  const state = createInitialState(seed, { balance: 0, ticketPrice: 60 });
  state.lifts.push(lift('lift-1', 'gondola', { x: 0, z: 760 }, { x: 0, z: -400 }, true, { x: 0, z: 180 }));
  state.pistes.push(
    piste('Pm', 'blue', zigzag({ x: 60, z: 180 }, { x: 60, z: 740 }, 100)),
    piste('Pt', 'blue', zigzag({ x: 60, z: -400 }, { x: 60, z: 175 }, 100)),
  );
  state.nextId = 10;
  return withModules(state);
}

function withModules(state: GameState): Game {
  const game = new Game(state, longTerrain());
  registerModules(game);
  game.state.economy.arrivalsPerHour = 900;
  return game;
}

/** Zählt je Gast die Einstiege mit `firstRide` und alle Einstiege. */
function measure(game: Game, seconds: number): { first: Map<string, number>; boarded: Set<string>; tickets: number } {
  const first = new Map<string, number>();
  const boarded = new Set<string>();
  let tickets = 0;
  game.events.on('guestBoardedLift', (e) => {
    boarded.add(e.guestId);
    if (e.firstRide) first.set(e.guestId, (first.get(e.guestId) ?? 0) + 1);
  });
  game.events.on('moneyChanged', (e) => { if (e.reason === 'tickets') tickets += e.delta; });
  for (let t = 0; t < seconds; t++) game.step(1);
  return { first, boarded, tickets };
}

describe('Ein Ticket je Aufenthalt', () => {
  for (const [name, build] of [['gestapelte Lifte mit Umstieg', stacked], ['Gondel mit Mittelstation', gondolaWithMiddle]] as const) {
    it(`${name}: kein Gast zahlt doppelt, jeder fahrende Gast zahlt mindestens ein Ticket`, () => {
      for (const seed of [11, 12]) {
        const { first, boarded, tickets } = measure(build(seed), 3 * 3600);
        expect(boarded.size).toBeGreaterThan(100);
        const doubles = [...first.values()].filter((n) => n > 1).length;
        expect(doubles).toBe(0);
        const unpaid = [...boarded].filter((id) => !first.has(id)).length;
        expect(unpaid).toBe(0);
        expect(tickets).toBe(first.size * 60);
      }
    }, 120000);
  }

  it('Einstieg an der Gondel-Mittelstation vor der ersten Abfahrt bucht kein zweites Ticket', () => {
    const game = gondolaWithMiddle(5);
    game.state.economy.arrivalsPerHour = 0;
    const at = { x: 0, z: 180 };
    game.state.guests.push({
      id: 'guest-9000', skill: 'intermediate', activity: { kind: 'queueing', liftId: 'lift-1:middle', since: game.state.time },
      position: { x: at.x, y: game.terrain.heightAt(at.x, at.z), z: at.z }, arrivedAt: game.state.time, departAt: game.state.time + 8 * 3600, runs: 0,
    });
    const events: { liftId: string; firstRide: boolean }[] = [];
    game.events.on('guestBoardedLift', (e) => { if (e.guestId === 'guest-9000') events.push({ liftId: e.liftId, firstRide: e.firstRide === true }); });
    for (let t = 0; t < 300; t++) game.step(1);
    expect(events).toEqual([{ liftId: 'lift-1', firstRide: false }]);
  });

  it('Abriss während der ersten Fahrt: Umleitung auf einen anderen Zubringer bucht kein zweites Ticket', () => {
    const state = createInitialState(21, { balance: 0, ticketPrice: 60 });
    state.lifts.push(
      lift('lift-1', 'chair4', { x: 0, z: 760 }, { x: 0, z: 0 }, true),
      lift('lift-2', 'chair4', { x: 150, z: 760 }, { x: 150, z: 0 }, true),
    );
    state.pistes.push(piste('P1', 'blue', zigzag({ x: 60, z: 0 }, { x: 60, z: 740 }, 120)), piste('P2', 'blue', zigzag({ x: 190, z: 0 }, { x: 190, z: 740 }, 100)));
    state.nextId = 10;
    const game = withModules(state);
    game.state.economy.arrivalsPerHour = 0;
    const at = { x: 0, z: 760 };
    game.state.guests.push({
      id: 'guest-9100', skill: 'intermediate', activity: { kind: 'queueing', liftId: 'lift-1', since: game.state.time },
      position: { x: at.x, y: game.terrain.heightAt(at.x, at.z), z: at.z }, arrivedAt: game.state.time, departAt: game.state.time + 8 * 3600, runs: 0,
    });
    const events: { liftId: string; firstRide: boolean }[] = [];
    game.events.on('guestBoardedLift', (e) => { if (e.guestId === 'guest-9100') events.push({ liftId: e.liftId, firstRide: e.firstRide === true }); });
    const guest = game.state.guests[0]!;
    for (let t = 0; t < 120 && guest.activity.kind !== 'riding'; t++) game.step(1);
    expect(guest.activity.kind).toBe('riding');
    expect(events).toEqual([{ liftId: 'lift-1', firstRide: true }]);
    expect(game.execute({ type: 'demolish', targetId: 'lift-1' }).ok).toBe(true);
    for (let t = 0; t < 1200; t++) game.step(1);
    // Der Gast fuhr nach der Umleitung noch einmal an einem Zubringer, bezahlte aber nicht erneut.
    expect(events.length).toBeGreaterThan(1);
    expect(events.filter((e) => e.firstRide)).toHaveLength(1);
  });
});
