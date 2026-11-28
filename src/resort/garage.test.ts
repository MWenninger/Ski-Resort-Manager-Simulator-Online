// Garage und Raupen (Bau, Kauf, Verkauf, Abriss, Betriebskosten, Nachtarbeit, Speichern, Namen).
import { describe, expect, it } from 'vitest';
import {
  CAT_COST,
  CAT_SELL_RATE,
  GARAGE_CAPACITY,
  GARAGE_COST,
  GARAGE_COST_PER_DAY,
  CAT_COST_PER_DAY,
} from '../core/garage';
import { pisteInGarageRange } from '../core/garage';
import { CLOSE_SECONDS, nextOpening } from '../core/day';
import type { GameEvent } from '../core/events';
import type { Game } from '../core/game';
import { loadGame, saveGame } from '../core/save';
import { NIGHT_RECOVERY } from '../core/piste-condition';
import { buildTestGarage, buildTestResort, createSharedTestGame } from '../testing/test-resort';
import { DEMOLISH_REFUND_RATE } from './rules';
import { createMemoryStore } from '../testing/helpers';

function balance(game: Game): number {
  return game.state.economy.balance;
}

/** Läuft bis zum nächsten Morgen (Tagesabschluss und Nachtsprung). */
function runThroughNight(game: Game): void {
  game.state.time = CLOSE_SECONDS - 1;
  const target = nextOpening(CLOSE_SECONDS);
  for (let i = 0; i < 20 && game.state.time < target; i++) game.step(1);
}

describe('Garage: Bauregeln', () => {
  it('baut auf bebaubarem Gelände, kostet GARAGE_COST und vergibt den Namen „Garage 1“', () => {
    const { game } = createSharedTestGame(1_000_000);
    const before = balance(game);
    const id = buildTestGarage(game);
    expect(balance(game)).toBe(before - GARAGE_COST);
    const garage = game.state.garages.find((g) => g.id === id);
    expect(garage?.name).toBe('Garage 1');
    expect(garage?.cats).toBe(0);
  });

  it('lehnt Standorte außerhalb, unbebaubares und zu steiles Gelände ab', () => {
    const { game, terrain } = createSharedTestGame();
    expect(game.quote({ type: 'buildGarage', position: { x: 1e6, z: 0 } }).ok).toBe(false);
    expect(game.quote({ type: 'buildGarage', position: { x: Number.NaN, z: 0 } }).ok).toBe(false);
    // Gipfelbereich: unbebaubar oder zu steil
    let blocked = 0;
    for (let z = -1800; z <= 1800; z += 150) {
      for (let x = -1800; x <= 1800; x += 150) {
        const quote = game.quote({ type: 'buildGarage', position: { x, z } });
        if (!quote.ok) blocked++;
        else {
          expect(terrain.isBuildable(x, z)).toBe(true);
          expect(terrain.slopeAt(x, z)).toBeLessThanOrEqual(0.35);
        }
      }
    }
    expect(blocked).toBeGreaterThan(0);
  });

  it('hält Abstand zu Garagen (GARAGE_MIN_SPACING, Grenzwerte in building-clearance.test.ts), Stationen und Pisten', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxLifts: 1, balance: 20_000_000 });
    const id = buildTestGarage(game);
    const garage = game.state.garages.find((g) => g.id === id);
    if (!garage) throw new Error('Garage fehlt');
    const near = game.quote({ type: 'buildGarage', position: { x: garage.position.x + 10, z: garage.position.z } });
    expect(near.ok).toBe(false);
    expect(near.reason).toContain('Garage');
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Lift fehlt');
    const station = game.quote({ type: 'buildGarage', position: { x: lift.bottom.x + 5, z: lift.bottom.z } });
    expect(station.ok).toBe(false);
    const piste = game.state.pistes[0];
    const mid = piste?.points[Math.floor((piste?.points.length ?? 0) / 2)];
    if (!mid) throw new Error('Piste fehlt');
    const onPiste = game.quote({ type: 'buildGarage', position: mid });
    expect(onPiste.ok).toBe(false);
    const parking = game.state.parking;
    if (!parking) throw new Error('Parkplatz fehlt');
    expect(game.quote({ type: 'buildGarage', position: parking.position }).ok).toBe(false);
  });

  it('es gibt keine Obergrenze für die Zahl der Garagen', () => {
    const { game } = createSharedTestGame(500_000_000);
    const parking = game.state.parking;
    if (!parking) throw new Error('Parkplatz fehlt');
    let built = 0;
    for (let r = 150; r <= 1500 && built < 6; r += 45) {
      for (let a = 0; a < 16 && built < 6; a++) {
        const position = { x: parking.position.x + Math.cos((a * Math.PI) / 8) * r, z: parking.position.z + Math.sin((a * Math.PI) / 8) * r };
        if (game.execute({ type: 'buildGarage', position }).ok) built++;
      }
    }
    expect(built).toBe(6);
    expect(game.state.garages.length).toBe(6);
  });

  it('lehnt den Bau ohne genug Geld ab', () => {
    const { game } = createSharedTestGame(GARAGE_COST - 1);
    expect(() => buildTestGarage(game)).toThrow();
    expect(game.state.garages.length).toBe(0);
    expect(balance(game)).toBe(GARAGE_COST - 1);
  });
});

describe('Raupen: Kauf und Verkauf', () => {
  it(`kauft bis ${GARAGE_CAPACITY} Raupen zu CAT_COST, die fünfte wird abgelehnt`, () => {
    const { game } = createSharedTestGame(5_000_000);
    const id = buildTestGarage(game);
    const before = balance(game);
    const bought: GameEvent[] = [];
    game.events.on('catBought', (e) => bought.push(e));
    for (let i = 0; i < GARAGE_CAPACITY; i++) expect(game.execute({ type: 'buyCat', garageId: id }).ok).toBe(true);
    expect(balance(game)).toBe(before - GARAGE_CAPACITY * CAT_COST);
    expect(bought.length).toBe(GARAGE_CAPACITY);
    const full = game.execute({ type: 'buyCat', garageId: id });
    expect(full.ok).toBe(false);
    expect(game.state.garages[0]?.cats).toBe(GARAGE_CAPACITY);
    expect(balance(game)).toBe(before - GARAGE_CAPACITY * CAT_COST);
  });

  it('Kauf ohne Geld und für unbekannte Garage wird abgelehnt', () => {
    const { game } = createSharedTestGame(GARAGE_COST + 1000);
    const id = buildTestGarage(game);
    const result = game.execute({ type: 'buyCat', garageId: id });
    expect(result.ok).toBe(false);
    expect(game.state.garages[0]?.cats).toBe(0);
    expect(game.execute({ type: 'buyCat', garageId: 'garage-99' }).ok).toBe(false);
  });

  it('verkauft zum halben Kaufpreis, ohne Raupe geht es nicht', () => {
    const { game } = createSharedTestGame(5_000_000);
    const id = buildTestGarage(game, 2);
    const before = balance(game);
    expect(game.execute({ type: 'sellCat', garageId: id }).ok).toBe(true);
    expect(balance(game)).toBe(before + Math.round(CAT_COST * CAT_SELL_RATE));
    expect(game.state.garages[0]?.cats).toBe(1);
    expect(game.execute({ type: 'sellCat', garageId: id }).ok).toBe(true);
    expect(game.execute({ type: 'sellCat', garageId: id }).ok).toBe(false);
    expect(game.state.garages[0]?.cats).toBe(0);
  });
});

describe('Garage: Abriss und Name', () => {
  it('Abriss erstattet 25 % des Baupreises und 50 % je Raupe', () => {
    const { game } = createSharedTestGame(5_000_000);
    const id = buildTestGarage(game, 3);
    const quote = game.quote({ type: 'demolish', targetId: id });
    const expected = Math.round(GARAGE_COST * DEMOLISH_REFUND_RATE) + 3 * Math.round(CAT_COST * CAT_SELL_RATE);
    expect(quote.ok).toBe(true);
    expect(quote.cost).toBe(-expected);
    const before = balance(game);
    expect(game.execute({ type: 'demolish', targetId: id }).ok).toBe(true);
    expect(balance(game)).toBe(before + expected);
    expect(game.state.garages.length).toBe(0);
  });

  it('benennt Garagen um; der Zähler vergibt Namen nie neu', () => {
    const { game } = createSharedTestGame(5_000_000);
    const id = buildTestGarage(game);
    expect(game.execute({ type: 'renameObject', id, name: '  Werkstatt  Nord ' }).ok).toBe(true);
    expect(game.state.garages[0]?.name).toBe('Werkstatt Nord');
    expect(game.execute({ type: 'renameObject', id, name: '' }).ok).toBe(false);
    game.execute({ type: 'demolish', targetId: id });
    const second = buildTestGarage(game);
    expect(game.state.garages.find((g) => g.id === second)?.name).toBe('Garage 2');
  });
});

describe('Raupen: Betriebskosten und Nachtarbeit', () => {
  it('Betriebskosten stehen in der Tagesbilanz, ohne Garage gibt es keine', () => {
    const plain = createSharedTestGame(5_000_000).game;
    const equipped = createSharedTestGame(5_000_000).game;
    buildTestGarage(equipped, 2);
    for (const game of [plain, equipped]) {
      game.state.guests.length = 0;
      game.execute({ type: 'setSpeed', speed: 1 });
      runThroughNight(game);
    }
    const base = plain.state.economy.dayHistory[0]?.operationCost ?? -1;
    const withCats = equipped.state.economy.dayHistory[0]?.operationCost ?? -1;
    expect(withCats - base).toBeCloseTo(GARAGE_COST_PER_DAY + 2 * CAT_COST_PER_DAY, 6);
    expect(equipped.state.economy.dayHistory[0]?.result).toBeCloseTo((plain.state.economy.dayHistory[0]?.result ?? 0) - (withCats - base), 6);
  });

  it('eine Garage ohne Raupen kostet nur die Garage', () => {
    const plain = createSharedTestGame(5_000_000).game;
    const empty = createSharedTestGame(5_000_000).game;
    buildTestGarage(empty);
    runThroughNight(plain);
    runThroughNight(empty);
    const diff = (empty.state.economy.dayHistory[0]?.operationCost ?? 0) - (plain.state.economy.dayHistory[0]?.operationCost ?? 0);
    expect(diff).toBeCloseTo(GARAGE_COST_PER_DAY, 6);
  });

  it('Raupen präparieren nachts, schlechteste Pisten zuerst; zu wenige lassen Pisten liegen', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxLifts: 5, balance: 60_000_000 });
    buildTestGarage(game, 1);
    expect(game.state.pistes.length).toBeGreaterThanOrEqual(6);
    for (const piste of game.state.pistes) piste.condition = 10;
    const garage = game.state.garages[0];
    if (!garage) throw new Error('Garage fehlt');
    const inRange = game.state.pistes.filter((p) => pisteInGarageRange(p, garage));
    expect(inRange.length).toBeGreaterThan(0);
    const worst = inRange[0];
    if (!worst) throw new Error('Piste fehlt');
    worst.condition = 0;
    const groomed: GameEvent[] = [];
    game.events.on('pistesGroomed', (e) => groomed.push(e));
    game.state.guests.length = 0;
    runThroughNight(game);
    expect(groomed.length).toBe(1);
    const event = groomed[0];
    if (event?.type !== 'pistesGroomed') throw new Error('Ereignis fehlt');
    expect(event.cats).toBe(1);
    expect(event.pistes).toBeGreaterThan(0);
    expect(event.pistes).toBeLessThan(game.state.pistes.length);
    // die schlechteste wurde ganz präpariert
    expect(worst.condition).toBe(100);
    // wenigstens eine Piste blieb bei der natürlichen Erholung
    expect(game.state.pistes.some((p) => p.condition === 10 + NIGHT_RECOVERY)).toBe(true);
  });

  it('mehr Raupen schaffen mehr Pistenmeter', () => {
    const meters: number[] = [];
    for (const cats of [1, 3]) {
      const { game } = buildTestResort({ sharedMountain: true, maxLifts: 5, balance: 60_000_000 });
      buildTestGarage(game, cats);
      for (const piste of game.state.pistes) piste.condition = 0;
      let total = 0;
      game.events.on('pistesGroomed', (e) => {
        if (e.type === 'pistesGroomed') total = e.meters;
      });
      game.state.guests.length = 0;
      runThroughNight(game);
      meters.push(total);
    }
    expect(meters[1]).toBeGreaterThan(meters[0] ?? Infinity);
  });

  it('ohne Raupen bleibt es bei der natürlichen Erholung', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxLifts: 1 });
    buildTestGarage(game, 0);
    const piste = game.state.pistes[0];
    if (!piste) throw new Error('Piste fehlt');
    piste.condition = 30;
    let groomed = 0;
    game.events.on('pistesGroomed', () => groomed++);
    game.state.guests.length = 0;
    runThroughNight(game);
    expect(groomed).toBe(0);
    expect(piste.condition).toBe(30 + NIGHT_RECOVERY);
  });
});

describe('Garage: Speichern und Laden', () => {
  it('Garage mit Raupen übersteht Speichern und Laden', () => {
    const { game } = createSharedTestGame(5_000_000);
    const id = buildTestGarage(game, 2);
    const store = createMemoryStore();
    expect(saveGame(store, 'g', 'g', 'G', game.state, 0).ok).toBe(true);
    const loaded = loadGame(store, 'g');
    if (!loaded.ok) throw new Error(loaded.reason);
    expect(loaded.state.garages).toEqual(game.state.garages);
    expect(loaded.state.garages[0]?.id).toBe(id);
    expect(loaded.state.garages[0]?.cats).toBe(2);
  });
});
