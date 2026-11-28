import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import { ensureParking, createParking } from '../core/parking';
import { createLiftUsage } from '../core/state';
import { createFixtureGame, createFixtureTerrain } from '../core/testing/fixture';
import { computeWarnings } from '../ui/warnings';
import { PARKING_DEMOLISH_REASON } from './handlers';
import { createResortModule } from './index';
import { recordEvents, registerModules } from '../testing/helpers';

// Handler-Tests: Namen beim Bauen und Umbenennen, Abriss des Parkplatzes.

function resortGame(): Game {
  const game = createFixtureGame();
  game.register(createResortModule());
  // zweiter Lift (Talstation 200 m rechts der Bergstation von lift-1, 9 m tiefer)
  game.state.lifts.push({
    id: 'lift-3',
    type: 'chair4',
    bottom: { x: 200, z: -120 },
    top: { x: 200, z: -400 },
    capacityPerMinute: 20,
    speed: 5,
    builtAt: 0,
    feeder: false,
    usage: createLiftUsage(0),
  });
  game.state.nextId = 4;
  return game;
}

describe('Namen beim Bauen und Umbenennen', () => {
  it('Lifte und Pisten bekommen fortlaufende Namen je Art und Farbe', () => {
    const game = createFixtureGame();
    game.register(createResortModule());
    const first = game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: 100, z: 250 }, top: { x: 100, z: -150 } });
    const second = game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: 200, z: 250 }, top: { x: 200, z: -150 } });
    expect(first.ok && second.ok).toBe(true);
    const names = game.state.lifts.filter((l) => l.name).map((l) => l.name);
    expect(names).toEqual(['Sessellift 1', 'Sessellift 2']);
    const piste = game.execute({ type: 'buildPiste', points: [{ x: 130, z: -150 }, { x: 130, z: 240 }] });
    expect(piste.ok).toBe(true);
    expect(game.state.pistes.at(-1)?.name).toBe('Rot 1');
    game.execute({ type: 'buildPiste', points: [{ x: 230, z: -150 }, { x: 230, z: 240 }] });
    expect(game.state.pistes.at(-1)?.name).toBe('Rot 2');
  });

  it('Umbenennen: Länge 1 bis 24, nicht leer, Ziel muss existieren', () => {
    const game = resortGame();
    expect(game.execute({ type: 'renameObject', id: 'lift-1', name: '  Hauptlift  ' })).toEqual({ ok: true });
    expect(game.state.lifts[0]?.name).toBe('Hauptlift');
    expect(game.execute({ type: 'renameObject', id: 'piste-2', name: 'Familienabfahrt' }).ok).toBe(true);
    expect(game.state.pistes[0]?.name).toBe('Familienabfahrt');
    expect(game.execute({ type: 'renameObject', id: 'lift-1', name: '   ' }).ok).toBe(false);
    expect(game.execute({ type: 'renameObject', id: 'lift-1', name: 'x'.repeat(25) }).ok).toBe(false);
    expect(game.execute({ type: 'renameObject', id: 'lift-1', name: 'x'.repeat(24) }).ok).toBe(true);
    expect(game.execute({ type: 'renameObject', id: 'nichts-1', name: 'Name' }).ok).toBe(false);
    expect(game.state.lifts[0]?.name).toBe('x'.repeat(24));
  });
});

describe('Parkplatz zurückbauen', () => {
  it('der Parkplatz lässt sich nicht abreißen: Vorschau und Kommando lehnen mit Begründung ab', () => {
    const game = resortGame();
    const terrain = createFixtureTerrain();
    ensureParking(game.state, terrain);
    if (!game.state.parking) throw new Error('kein Parkplatz');
    game.state.parking.capacity = 300;
    const balance = game.state.economy.balance;
    const events = recordEvents(game);
    const quote = game.quote({ type: 'demolish', targetId: 'parking' });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Der Parkplatz lässt sich nicht abreißen, nur ausbauen.');
    expect(quote.reason).toBe(PARKING_DEMOLISH_REASON);
    const result = game.execute({ type: 'demolish', targetId: 'parking' });
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toBe(PARKING_DEMOLISH_REASON);
    expect(game.state.parking).toEqual({ ...createParking(terrain.arrival), capacity: 300 });
    expect(game.state.parkingRemoved).toBeUndefined();
    expect(game.state.economy.balance).toBe(balance);
    expect(events).toEqual([]);
  });

  it('Alt-Spielstand mit abgerissenem Parkplatz (parkingRemoved) bleibt ohne Parkplatz ladbar', () => {
    const game = resortGame();
    game.state.parkingRemoved = true;
    ensureParking(game.state, createFixtureTerrain());
    expect(game.state.parking).toBeUndefined();
    expect(game.quote({ type: 'demolish', targetId: 'parking' }).ok).toBe(false);
  });

  it('Alt-Spielstand ohne Markierung bekommt weiter einen Parkplatz', () => {
    const game = resortGame();
    ensureParking(game.state, createFixtureTerrain());
    expect(game.state.parking).toEqual(createParking(createFixtureTerrain().arrival));
  });

  it('ohne Parkplatz: keine Platzgrenze, keine Gebühr, keine Warnung „Parkplatz voll“', () => {
    const game = resortGame();
    registerModules(game, 'skiers', 'economy');
    game.state.parkingRemoved = true;
    game.state.economy.arrivalsPerHour = 600;
    const events = recordEvents(game);
    for (let i = 0; i < 900; i++) game.step(1);
    expect(events.filter((e) => e.type === 'guestArrived').length).toBeGreaterThan(20);
    expect(events.filter((e) => e.type === 'guestTurnedAway')).toHaveLength(0);
    expect(game.state.economy.history.some((h) => h.reason === 'parking')).toBe(false);
    expect(computeWarnings(game.state, []).some((w) => /Parkplatz/.test(w.text))).toBe(false);
  });
});

describe('Drehung von Hütte und Garage', () => {
  it('wird gespeichert (auf −π bis π gebracht), 0 lässt das Feld weg', () => {
    const game = resortGame();
    const hut = game.execute({ type: 'buildHut', position: { x: 100, z: 0 }, rotation: Math.PI * 2.25 });
    expect(hut.ok).toBe(true);
    expect(game.state.huts[0]?.rotation).toBeCloseTo(Math.PI / 4, 9);
    const garage = game.execute({ type: 'buildGarage', position: { x: -250, z: 100 }, rotation: 0 });
    if (garage.ok) expect(game.state.garages[0]?.rotation).toBeUndefined();
  });
});

describe('Bauregeln gelten von beiden Seiten', () => {
  it('Hütte nicht nah an einer Garage, Station nicht nah an Hütte/Garage, Piste nicht durch eine Hütte', () => {
    const game = resortGame();
    game.state.garages.push({ id: 'garage-1', name: 'Garage 1', position: { x: -250, z: 100 }, cats: 0, builtAt: 0 });
    game.state.huts.push({ id: 'hut-1', type: 'lodge', level: 1, position: { x: 300, z: 100 }, builtAt: 0 });
    // Hütte zu nah an der Garage
    expect(game.quote({ type: 'buildHut', position: { x: -230, z: 100 } }).reason).toBe('Zu nah an einer Garage');
    // Lift mit Talstation nahe der Hütte (ein Lift der Fixture steht weit genug weg)
    const nearHut = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 310, z: 100 }, top: { x: 310, z: -250 } });
    expect(nearHut.ok).toBe(false);
    expect(nearHut.reason).toBe('Zu nah an einer Hütte');
    const nearGarage = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: -250, z: 130 }, top: { x: -250, z: -250 } });
    expect(nearGarage.ok).toBe(false);
    expect(nearGarage.reason).toBe('Zu nah an einer Garage');
    // Piste durch die Hütte
    const through = game.quote({ type: 'buildPiste', points: [{ x: 300, z: -300 }, { x: 300, z: 300 }] });
    expect(through.ok).toBe(false);
    expect(through.reason).toBe('Piste führt durch eine Hütte');
  });
});
