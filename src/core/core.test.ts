import { describe, expect, it } from 'vitest';
import { EventBus } from './events';
import { Game, type CommandHandler, type SimModule } from './game';
import { FixedStepClock, GAME_SECONDS_PER_REAL_SECOND, MAX_STEPS_PER_FRAME } from './loop';
import { createRng, deriveSeed } from './rng';
import { AUTOSAVE_SLOT, deleteSave, listSaves, loadGame, parseSave, saveGame } from './save';
import { STATE_VERSION } from './state';
import { createFixtureGame, createFixtureState, createFixtureTerrain } from './testing/fixture';
import { createMemoryStore } from '../testing/helpers';

describe('Seed-Zufall', () => {
  it('liefert bei gleichem Seed dieselbe Folge', () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = Array.from({ length: 10 }, () => a.next());
    const seqB = Array.from({ length: 10 }, () => b.next());
    expect(seqA).toEqual(seqB);
    expect(new Set(seqA).size).toBe(10);
  });

  it('bleibt in den Grenzen', () => {
    const rng = createRng(7);
    for (let i = 0; i < 1000; i++) {
      const v = rng.int(3, 5);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(5);
      const r = rng.range(-1, 1);
      expect(r).toBeGreaterThanOrEqual(-1);
      expect(r).toBeLessThan(1);
    }
  });

  it('leitet verschiedene Seeds je Zweck ab', () => {
    expect(deriveSeed(1, 'trees')).not.toBe(deriveSeed(1, 'rocks'));
    expect(deriveSeed(1, 'trees')).toBe(deriveSeed(1, 'trees'));
  });

  it('läuft nach Speichern und Laden gleich weiter', () => {
    const game = createFixtureGame();
    game.ctx.rng.next();
    const copy = new Game(JSON.parse(JSON.stringify(game.state)), createFixtureTerrain());
    expect(copy.ctx.rng.next()).toBe(game.ctx.rng.next());
  });
});

describe('Ereignisse', () => {
  it('verteilt an Zuhörer und meldet ab', () => {
    const bus = new EventBus();
    const seen: string[] = [];
    const off = bus.on('guestArrived', (e) => seen.push(e.guestId));
    bus.onAny((e) => seen.push(e.type));
    bus.emit({ type: 'guestArrived', guestId: 'g1' });
    off();
    bus.emit({ type: 'guestArrived', guestId: 'g2' });
    expect(seen).toEqual(['g1', 'guestArrived', 'guestArrived']);
  });
});

describe('Spieluhr', () => {
  it('rechnet echte Zeit in Schritte um', () => {
    const clock = new FixedStepClock();
    expect(clock.advance(1 / GAME_SECONDS_PER_REAL_SECOND, 1)).toBe(1);
    expect(clock.advance(0.1, 0)).toBe(0);
    expect(clock.advance(0.1, 3)).toBe(Math.floor(0.1 * 3 * GAME_SECONDS_PER_REAL_SECOND));
  });

  it('begrenzt die Schritte pro Bild', () => {
    const clock = new FixedStepClock();
    expect(clock.advance(10, 3)).toBeLessThanOrEqual(MAX_STEPS_PER_FRAME);
  });

  it('verliert bei 10× und ~30 Bildern pro Sekunde keine Schritte', () => {
    const clock = new FixedStepClock();
    let steps = 0;
    // 10 echte Sekunden in Bildern zu 33 ms
    const frames = Math.round(10 / 0.033);
    for (let i = 0; i < frames; i++) steps += clock.advance(0.033, 10);
    const expected = frames * 0.033 * 10 * GAME_SECONDS_PER_REAL_SECOND;
    expect(steps).toBeGreaterThanOrEqual(Math.floor(expected) - 1);
    expect(steps).toBeLessThanOrEqual(Math.ceil(expected));
    // Auch ein auf 0,25 s gekürztes Bild bleibt unter der Grenze.
    expect(0.25 * 10 * GAME_SECONDS_PER_REAL_SECOND).toBeLessThanOrEqual(MAX_STEPS_PER_FRAME);
  });
});

describe('Game', () => {
  it('lehnt Kommandos ohne Handler ab', () => {
    const game = createFixtureGame();
    const result = game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 0 }, top: { x: 0, z: -100 } });
    expect(result.ok).toBe(false);
  });

  it('commandRevision zählt nur Kommandos, revision auch Schritte', () => {
    const game = createFixtureGame();
    const before = game.commandRevision;
    game.step(1);
    game.step(1);
    expect(game.revision).toBeGreaterThan(0);
    expect(game.commandRevision).toBe(before);
    game.execute({ type: 'setSpeed', speed: 3 });
    expect(game.commandRevision).toBe(before + 1);
    // Abgelehntes Kommando ändert nichts.
    game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 0 }, top: { x: 0, z: -100 } });
    expect(game.commandRevision).toBe(before + 1);
  });

  it('setzt das Tempo und meldet es', () => {
    const game = createFixtureGame();
    const speeds: number[] = [];
    game.events.on('speedChanged', (e) => speeds.push(e.speed));
    expect(game.execute({ type: 'setSpeed', speed: 3 }).ok).toBe(true);
    expect(game.state.speed).toBe(3);
    expect(speeds).toEqual([3]);
    expect(game.execute({ type: 'setSpeed', speed: 5 }).ok).toBe(true);
    expect(game.execute({ type: 'setSpeed', speed: 10 }).ok).toBe(true);
    expect(game.state.speed).toBe(10);
  });

  it('lehnt unbekannte Tempostufen ab', () => {
    const game = createFixtureGame();
    // Von außen (z. B. aus einem Skript) könnte ein ungültiger Wert kommen.
    const command = JSON.parse('{"type":"setSpeed","speed":7}') as Parameters<typeof game.execute>[0];
    expect(game.execute(command).ok).toBe(false);
    expect(game.state.speed).toBe(1);
  });

  it('führt Handler aus und beachtet Guards', () => {
    const game = createFixtureGame();
    const handler: CommandHandler<'demolish'> = {
      type: 'demolish',
      quote: (ctx, cmd) =>
        ctx.state.lifts.some((l) => l.id === cmd.targetId)
          ? { ok: true, cost: 500 }
          : { ok: false, cost: 0, reason: 'Gibt es nicht' },
      apply: (ctx, cmd) => {
        ctx.state.lifts = ctx.state.lifts.filter((l) => l.id !== cmd.targetId);
        return undefined;
      },
    };
    let allow = false;
    const module: SimModule = {
      name: 'test',
      handlers: [handler],
      guards: [(_ctx, _cmd, quote) => (allow || quote.cost <= 0 ? null : 'Nicht genug Geld')],
    };
    game.register(module);
    expect(game.execute({ type: 'demolish', targetId: 'nix' })).toEqual({ ok: false, reason: 'Gibt es nicht' });
    expect(game.quote({ type: 'demolish', targetId: 'lift-1' })).toEqual({ ok: false, cost: 500, reason: 'Nicht genug Geld' });
    allow = true;
    const before = game.revision;
    expect(game.execute({ type: 'demolish', targetId: 'lift-1' }).ok).toBe(true);
    expect(game.state.lifts).toHaveLength(0);
    expect(game.revision).toBeGreaterThan(before);
  });

  it('lässt Systeme in Reihenfolge laufen und zählt die Zeit', () => {
    const game = createFixtureGame();
    const order: string[] = [];
    game.register({ name: 'a', systems: [{ name: 'a', tick: () => order.push('a') }] });
    game.register({ name: 'b', systems: [{ name: 'b', tick: () => order.push('b') }] });
    const start = game.state.time;
    game.step(1);
    game.step(1);
    expect(order).toEqual(['a', 'b', 'a', 'b']);
    expect(game.state.time).toBe(start + 2);
  });

  it('vergibt fortlaufende Ids', () => {
    const game = createFixtureGame();
    expect(game.ctx.newId('lift')).toBe('lift-3');
    expect(game.ctx.newId('guest')).toBe('guest-4');
  });
});

describe('Spielstände', () => {
  it('speichert und lädt identisch', () => {
    const store = createMemoryStore();
    const state = createFixtureState();
    state.time = 1234;
    expect(saveGame(store, 'game-a', 'game-a', 'Berg A', state, 1000).ok).toBe(true);
    const loaded = loadGame(store, 'game-a');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.state).toEqual(state);
      expect(loaded.meta.name).toBe('Berg A');
    }
  });

  it.each([
    ['economy.history', (e: Record<string, unknown>) => delete e['history']],
    ['economy.history kein Array', (e: Record<string, unknown>) => (e['history'] = 'x')],
    ['economy.balance', (e: Record<string, unknown>) => delete e['balance']],
    ['economy.balance keine Zahl', (e: Record<string, unknown>) => (e['balance'] = '5')],
    ['economy.totalIncome', (e: Record<string, unknown>) => delete e['totalIncome']],
    ['economy.totalExpenses', (e: Record<string, unknown>) => delete e['totalExpenses']],
    ['economy.loan', (e: Record<string, unknown>) => delete e['loan']],
    ['economy.ticketPrice', (e: Record<string, unknown>) => delete e['ticketPrice']],
    ['economy.arrivalsPerHour', (e: Record<string, unknown>) => delete e['arrivalsPerHour']],
  ])('lehnt einen Spielstand ohne gültiges Feld ab: %s', (_name, damage) => {
    const store = createMemoryStore();
    saveGame(store, 'x', 'x', 'X', createFixtureState(), 1);
    const file = JSON.parse(store.getItem('ski-sim:save:x') ?? '') as { state: { economy: Record<string, unknown> } };
    damage(file.state.economy);
    expect(parseSave(JSON.stringify(file)).ok).toBe(false);
  });

  it('listet neueste zuerst und löscht', () => {
    const store = createMemoryStore();
    const state = createFixtureState();
    saveGame(store, 'game-a', 'game-a', 'A', state, 1000);
    saveGame(store, AUTOSAVE_SLOT, 'game-a', 'A', state, 3000);
    saveGame(store, 'game-b', 'game-b', 'B', state, 2000);
    store.setItem('ski-sim:save:kaputt', '{nicht json');
    store.setItem('anderes', 'x');
    expect(listSaves(store).map((m) => m.slot)).toEqual([AUTOSAVE_SLOT, 'game-b', 'game-a']);
    deleteSave(store, 'game-b');
    expect(listSaves(store)).toHaveLength(2);
  });

  it('lehnt beschädigte und zu neue Spielstände ab', () => {
    expect(parseSave('{kaputt').ok).toBe(false);
    expect(parseSave(JSON.stringify({ format: 'fremd' })).ok).toBe(false);
    const store = createMemoryStore();
    saveGame(store, 's', 's', 'S', createFixtureState(), 0);
    const raw = store.getItem('ski-sim:save:s') ?? '';
    const newer = raw.replace(`"version":${STATE_VERSION},"meta"`, `"version":${STATE_VERSION + 1},"meta"`);
    expect(newer).not.toBe(raw);
    expect(parseSave(newer).ok).toBe(false);
    expect(loadGame(store, 'fehlt').ok).toBe(false);
  });

  it('lehnt ältere Spielstände ab: keine Migrationen bis 1.0, Meldung nennt gespeicherte und aktuelle Version', () => {
    const store = createMemoryStore();
    saveGame(store, 's', 's', 'S', createFixtureState(), 0);
    const raw = store.getItem('ski-sim:save:s') ?? '';
    for (const version of [1, 3, STATE_VERSION - 1]) {
      const old = raw.replace(`"version":${STATE_VERSION},"meta"`, `"version":${version},"meta"`);
      expect(old).not.toBe(raw);
      expect(parseSave(old)).toEqual({
        ok: false,
        reason: `Spielstand der Version ${version} kann nicht geladen werden (aktuell: Version ${STATE_VERSION})`,
      });
    }
    expect(STATE_VERSION).toBe(27);
  });

  it('Rundlauf eines neuen Spiels mit der aktuellen Version', () => {
    const store = createMemoryStore();
    const state = createFixtureState();
    expect(state.version).toBe(STATE_VERSION);
    saveGame(store, 's', 's', 'S', state, 0);
    expect(JSON.parse(store.getItem('ski-sim:save:s') ?? '{}').version).toBe(STATE_VERSION);
    const loaded = loadGame(store, 's');
    expect(loaded.ok && loaded.state.version).toBe(STATE_VERSION);
  });

  it('speichert und lädt einen 8er-Sessellift unverändert', () => {
    const store = createMemoryStore();
    const state = createFixtureState();
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.type = 'chair8';
    lift.capacityPerMinute = 80;
    saveGame(store, 's', 's', 'S', state, 0);
    const loaded = loadGame(store, 's');
    expect(loaded.ok && loaded.state.lifts[0]).toMatchObject({ type: 'chair8', capacityPerMinute: 80 });
  });

  it('meldet einen vollen Speicher', () => {
    const store = createMemoryStore();
    store.setItem = () => {
      throw new Error('QuotaExceeded');
    };
    expect(saveGame(store, 's', 's', 'S', createFixtureState(), 0).ok).toBe(false);
  });
});

describe('Test-Fixture', () => {
  it('hat Lift und Piste auf einem roten Hang', () => {
    const terrain = createFixtureTerrain();
    const state = createFixtureState();
    const lift = state.lifts[0];
    expect(lift).toBeDefined();
    if (!lift) return;
    expect(terrain.zoneAt(lift.bottom.x, lift.bottom.z)).toBe('valley');
    expect(terrain.heightAt(lift.top.x, lift.top.z)).toBeCloseTo(105);
    expect(terrain.slopeAt(0, 0)).toBeCloseTo(0.3);
    expect(terrain.isBuildable(450, 0)).toBe(false);
    expect(state.pistes[0]?.difficulty).toBe('red');
  });
});
