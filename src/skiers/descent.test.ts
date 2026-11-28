// Talfahrt mit der Gondel: Schlange an der Bergstation, Fahrt ins Tal, Abreise, Abriss, Sperren.
// Noch ohne Entscheidungslogik: die Tests setzen Gäste direkt in die Schlange `<liftId>:down`.
import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import type { GameEvent } from '../core/events';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createLiftUsage, type Guest, type GuestActivity, type Vec2 } from '../core/state';
import { isInValley } from '../core/connect';
import { buildNetwork } from './network';
import { baseLiftId, descentId } from '../core/lift-ids';
import { newGame, roundTripState, recordEvents, registerModules, runSeconds } from '../testing/helpers';

const terrain = createFixtureTerrain();
const GONDOLA = 'lift-90';
const DOWN = descentId(GONDOLA);
const GONDOLA_BOTTOM: Vec2 = { x: -200, z: 300 };
const GONDOLA_TOP: Vec2 = { x: -200, z: -400 };

/** Fixture (Sessel `lift-1` mit roter Piste) plus Gondel vom Tal (z 300) bis z −400; keine Ankünfte. */
function setup(capacityPerMinute = 10, middle?: Vec2): { game: Game; events: GameEvent[] } {
  const state = createFixtureState();
  state.lifts.push({
    id: GONDOLA,
    type: 'gondola',
    bottom: { ...GONDOLA_BOTTOM },
    ...(middle ? { middle: { ...middle } } : {}),
    top: { ...GONDOLA_TOP },
    capacityPerMinute,
    speed: 5,
    builtAt: 0,
    feeder: false,
    usage: createLiftUsage(0),
  });
  state.economy.arrivalsPerHour = 0;
  const game = new Game(state, terrain);
  registerModules(game, 'resort', 'skiers');
  const events = recordEvents(game);
  return { game, events };
}

let nextGuest = 5000;

/** Fügt Gäste mit der Aktivität ein (Ids `guest-<n>`, große Nummern, damit `newId` nicht kollidiert). */
function inject(game: Game, count: number, activity: () => GuestActivity, at: Vec2): Guest[] {
  const added: Guest[] = [];
  for (let i = 0; i < count; i++) {
    const guest: Guest = {
      id: `guest-${nextGuest++}`,
      skill: 'intermediate',
      activity: activity(),
      position: { x: at.x, y: terrain.heightAt(at.x, at.z), z: at.z },
      arrivedAt: game.state.time,
      departAt: game.state.time,
      runs: 2,
    };
    game.state.guests.push(guest);
    added.push(guest);
  }
  return added;
}

function queueDown(game: Game, count: number): Guest[] {
  const since = game.state.time;
  return inject(game, count, () => ({ kind: 'queueing', liftId: DOWN, since }), GONDOLA_TOP);
}

function cableSeconds(game: Game): number {
  const info = buildNetwork(game.state, terrain).descentOf.get(GONDOLA);
  if (!info) throw new Error('keine Talfahrt');
  return info.cableLength / info.lift.speed;
}

function kindOf(game: Game, guest: Guest): string {
  return game.state.guests.includes(guest) ? guest.activity.kind : 'gone';
}

describe('Talfahrt: Schlange und Fahrt', () => {
  it('Einstieg höchstens capacityPerMinute je Minute', () => {
    const { game } = setup(10);
    const guests = queueDown(game, 60);
    let before = 0;
    for (let minute = 0; minute < 4; minute++) {
      runSeconds(game, 60);
      const boarded = guests.filter((g) => kindOf(game, g) !== 'queueing').length;
      expect(boarded - before).toBeLessThanOrEqual(11);
      before = boarded;
    }
    expect(before).toBeGreaterThanOrEqual(36);
    expect(before).toBeLessThanOrEqual(41);
  });

  it('Gondel mit Mittelstation: die Talfahrt hängt nicht an der Belegung bergauf um die Mitte', () => {
    const { game } = setup(10, { x: -200, z: -50 });
    const since = game.state.time;
    inject(game, 60, () => ({ kind: 'queueing', liftId: GONDOLA, since }), GONDOLA_BOTTOM);
    const guests = queueDown(game, 60);
    let before = 0;
    for (let minute = 0; minute < 5; minute++) {
      runSeconds(game, 60);
      const boarded = guests.filter((g) => kindOf(game, g) !== 'queueing').length;
      expect(boarded - before).toBeLessThanOrEqual(11);
      // Volle Kapazität bis auf den Takt am Minutenrand.
      expect(boarded - before).toBeGreaterThanOrEqual(9);
      before = boarded;
    }
  });

  it('Ankunft nach cableLength/speed an der Talstation, danach zu Fuß aus dem Tal zum Ausgang', () => {
    const { game } = setup();
    const [guest] = queueDown(game, 1);
    if (!guest) throw new Error('kein Gast');
    let boardedAt = -1;
    let arrivedAt = -1;
    let leaving: GuestActivity | null = null;
    for (let i = 0; i < 2000 && arrivedAt < 0; i++) {
      game.step(1);
      if (boardedAt < 0 && guest.activity.kind === 'riding') boardedAt = game.state.time;
      if (guest.activity.kind === 'riding') {
        // Unterwegs: Position zwischen Berg- und Talstation, Fortschritt 0 = oben.
        expect(guest.activity.liftId).toBe(DOWN);
      }
      if (boardedAt >= 0 && guest.activity.kind === 'leaving') {
        arrivedAt = game.state.time;
        leaving = guest.activity;
      }
    }
    expect(boardedAt).toBeGreaterThan(0);
    expect(Math.abs(arrivedAt - boardedAt - cableSeconds(game))).toBeLessThanOrEqual(2);
    if (!leaving || leaving.kind !== 'leaving') throw new Error('nicht abgereist');
    expect(leaving.from).toEqual(GONDOLA_BOTTOM);
    expect(isInValley(terrain, leaving.from ?? GONDOLA_TOP)).toBe(true);
    expect(leaving.target).toEqual({ x: terrain.arrival.x, z: terrain.arrival.z });
    runSeconds(game, 600);
    expect(game.state.guests.includes(guest)).toBe(false);
  });

  it('kein Ticket und keine Auslastung: kein guestBoardedLift, Zählung der Gondel unverändert', () => {
    const { game, events } = setup();
    const gondola = game.state.lifts.find((l) => l.id === GONDOLA)!;
    const usage = JSON.stringify(gondola.usage);
    queueDown(game, 20);
    runSeconds(game, 600);
    expect(events.some((e) => e.type === 'guestBoardedLift')).toBe(false);
    expect(JSON.stringify(gondola.usage)).toBe(usage);
  });

  it('Einstiege bergauf gleich mit und ohne Talfahrt-Schlange', () => {
    const boardings = (withDescent: boolean): string => {
      const { game, events } = setup(10);
      nextGuest = 20000;
      const since = game.state.time;
      inject(game, 40, () => ({ kind: 'queueing', liftId: GONDOLA, since }), GONDOLA_BOTTOM);
      inject(game, 40, () => ({ kind: 'queueing', liftId: 'lift-1', since }), { x: 0, z: 250 });
      if (withDescent) queueDown(game, 40);
      runSeconds(game, 900);
      return events
        .filter((e) => e.type === 'guestBoardedLift')
        .map((e) => (e.type === 'guestBoardedLift' ? `${game.state.time}:${e.liftId}:${e.guestId}` : ''))
        .join('|');
    };
    const without = boardings(false);
    const withDown = boardings(true);
    expect(without.length).toBeGreaterThan(0);
    expect(withDown).toBe(without);
  });

  it('Speichern und Laden mitten in der Talfahrt gleicht dem ununterbrochenen Lauf', () => {
    const { game } = setup(20);
    queueDown(game, 80);
    runSeconds(game, 150);
    const s = game.state;
    expect(s.guests.some((g) => g.activity.kind === 'riding')).toBe(true);
    expect(s.guests.some((g) => g.activity.kind === 'queueing')).toBe(true);
    const g2 = newGame(roundTripState(s, 'x'), createFixtureTerrain(), 'resort', 'skiers');
    for (let i = 1; i <= 900; i++) {
      game.step(1);
      g2.step(1);
      if (i % 61 === 0) expect(JSON.stringify(g2.state)).toBe(JSON.stringify(s));
    }
    expect(JSON.stringify(g2.state)).toBe(JSON.stringify(s));
  });

  it('Abriss der Gondel mit Wartenden, Fahrenden und Gehenden: niemand hängt, alle reisen ab', () => {
    const { game } = setup(20);
    const descending = queueDown(game, 40);
    const walkers = inject(game, 5, () => ({ kind: 'walking', target: { ...GONDOLA_TOP } }), { x: -100, z: -150 });
    const since = game.state.time;
    const uphill = inject(game, 10, () => ({ kind: 'queueing', liftId: GONDOLA, since }), GONDOLA_BOTTOM);
    runSeconds(game, 90);
    const kinds = new Set(descending.map((g) => g.activity.kind));
    expect(kinds.has('riding') && kinds.has('queueing')).toBe(true);
    expect(walkers.every((g) => g.activity.kind === 'walking')).toBe(true);
    expect(game.execute({ type: 'demolish', targetId: GONDOLA }).ok).toBe(true);
    for (const g of [...descending, ...walkers]) {
      const kind = kindOf(game, g);
      expect(kind === 'leaving' || kind === 'skiing' || kind === 'gone').toBe(true);
    }
    for (let i = 0; i < 3600; i++) {
      game.step(1);
      if (i % 300 !== 0) continue;
      for (const g of game.state.guests) {
        const a = g.activity;
        if ((a.kind === 'queueing' || a.kind === 'riding') && baseLiftId(a.liftId) === GONDOLA) throw new Error(`Gast ${g.id} an abgerissener Gondel`);
        if (g.wake === undefined || !Number.isFinite(g.wake)) throw new Error('keine Weckzeit');
        if (!Number.isFinite(g.position.x + g.position.y + g.position.z)) throw new Error('Position');
      }
    }
    for (const g of [...descending, ...walkers]) expect(kindOf(game, g)).toBe('gone');
    for (const g of uphill) expect(kindOf(game, g) === 'queueing' && baseLiftId((g.activity as { liftId: string }).liftId) === GONDOLA).toBe(false);
  });

  it('setDescent sperrt und erlaubt die Talfahrt, andere Lifttypen werden abgelehnt', () => {
    const { game, events } = setup(10);
    const rideSeconds = cableSeconds(game);
    // Fehlt das Feld, ist die Talfahrt erlaubt: „erlauben“ ändert nichts und meldet nichts.
    expect(game.execute({ type: 'setDescent', liftId: GONDOLA, allowed: true }).ok).toBe(true);
    expect(events.filter((e) => e.type === 'liftDescentChanged')).toHaveLength(0);
    const rejected = game.execute({ type: 'setDescent', liftId: 'lift-1', allowed: false });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.reason).toBe('Talfahrt gibt es nur bei Gondeln');
    expect(game.execute({ type: 'setDescent', liftId: 'lift-99', allowed: false }).ok).toBe(false);

    const guests = queueDown(game, 30);
    runSeconds(game, 120);
    const riding = guests.filter((g) => g.activity.kind === 'riding');
    const waiting = guests.filter((g) => g.activity.kind === 'queueing');
    expect(riding.length).toBeGreaterThan(0);
    expect(waiting.length).toBeGreaterThan(0);
    expect(game.execute({ type: 'setDescent', liftId: GONDOLA, allowed: false }).ok).toBe(true);
    expect(game.state.lifts.find((l) => l.id === GONDOLA)?.descentAllowed).toBe(false);
    expect(events.filter((e) => e.type === 'liftDescentChanged')).toEqual([{ type: 'liftDescentChanged', liftId: GONDOLA, allowed: false }]);
    expect(buildNetwork(game.state, terrain).descentOf.has(GONDOLA)).toBe(false);
    // Wartende verlassen sofort die Schlange; Fahrende fahren zu Ende.
    for (const g of waiting) expect(g.activity.kind).toBe('leaving');
    for (const g of riding) expect(g.activity.kind).toBe('riding');
    runSeconds(game, Math.ceil(rideSeconds) + 5);
    for (const g of riding) {
      const kind = kindOf(game, g);
      expect(kind === 'leaving' || kind === 'gone').toBe(true);
      if (g.activity.kind === 'leaving') expect(g.activity.from).toEqual(GONDOLA_BOTTOM);
    }
    // Wieder erlaubt: neue Wartende fahren talwärts.
    expect(game.execute({ type: 'setDescent', liftId: GONDOLA, allowed: true }).ok).toBe(true);
    expect(game.state.lifts.find((l) => l.id === GONDOLA)?.descentAllowed).toBe(true);
    const again = queueDown(game, 3);
    runSeconds(game, 60);
    expect(again.some((g) => g.activity.kind === 'riding' && g.activity.liftId === DOWN)).toBe(true);
  });

  it('Speichern und Laden nach dem Sperren mit Fahrenden in der Kabine gleicht dem ununterbrochenen Lauf', () => {
    const { game } = setup(20);
    queueDown(game, 60);
    runSeconds(game, 120);
    expect(game.execute({ type: 'setDescent', liftId: GONDOLA, allowed: false }).ok).toBe(true);
    const s = game.state;
    expect(s.guests.some((g) => g.activity.kind === 'riding' && g.activity.liftId === DOWN)).toBe(true);
    const g2 = newGame(roundTripState(s, 'x'), createFixtureTerrain(), 'resort', 'skiers');
    for (let i = 1; i <= 600; i++) {
      game.step(1);
      g2.step(1);
      if (i % 37 === 0) expect(JSON.stringify(g2.state)).toBe(JSON.stringify(s));
    }
    expect(s.guests.some((g) => g.activity.kind === 'riding')).toBe(false);
    expect(JSON.stringify(g2.state)).toBe(JSON.stringify(s));
  });

  it('wer an der Talfahrt länger als 30 Minuten wartet, geht zu Fuß, ohne Aufgeben-Meldung und ohne Zufriedenheitsverlust', () => {
    const { game, events } = setup(1);
    const guests = queueDown(game, 40);
    const satisfaction = game.state.satisfaction;
    runSeconds(game, 30 * 60 + 5);
    // Der Gast war schon auf dem Heimweg: kein guestGaveUp (keine Warnung „lange Wartezeit“), kein Abzug.
    expect(events.some((e) => e.type === 'guestGaveUp')).toBe(false);
    expect(game.state.satisfaction).toBeGreaterThanOrEqual(satisfaction - 1e-9);
    // Zu Fuß von der Bergstation (nicht aus dem Tal nach der Talfahrt).
    const walked = guests.filter((g) => g.activity.kind === 'leaving' && !isInValley(terrain, g.activity.from ?? GONDOLA_BOTTOM));
    expect(walked.length).toBeGreaterThan(0);
    expect(guests.some((g) => g.activity.kind === 'queueing')).toBe(false);
  });
});
