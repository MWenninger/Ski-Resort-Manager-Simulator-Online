import { describe, expect, it } from 'vitest';
import type { CommandOf } from '../core/commands';
import { difficultySpec } from '../core/difficulty';
import type { CommandHandler, Game } from '../core/game';
import type { GameEvent } from '../core/events';
import { LIFT_OPERATING_COST_PER_HOUR } from '../core/lifts';
import { createParking, GUESTS_PER_CAR, PARKING_FEE } from '../core/parking';
import { loadGame, saveGame } from '../core/save';
import type { Guest } from '../core/state';
import { createFixtureGame } from '../core/testing/fixture';
import {
  CONDITION_DEMAND_MIN,
  CONDITION_GOOD_MEAN,
  conditionDemandFactor,
  PRICE_FACTOR_MAX,
  PRICE_FACTOR_MIN,
  priceFactor,
  smoothArrivals,
  targetArrivalsPerHour,
  varietyFactor,
  VARIETY_MIN,
} from './demand';
import { createMemoryStore } from '../testing/helpers';
import { nodeFs, readText } from '../testing/node';
import { HISTORY_SECONDS } from './ledger';
import {
  createEconomyModule,
  DEFAULT_TICKET_PRICE,
  MAX_TICKET_PRICE,
  MIN_TICKET_PRICE,
} from './index';

function createGame(): { game: Game; events: GameEvent[] } {
  const game = createFixtureGame();
  game.register(createEconomyModule());
  const events: GameEvent[] = [];
  game.events.on('moneyChanged', (event) => events.push(event));
  return { game, events };
}

/** Test-Handler mit fester Quote, wie ihn Lifte & Pisten später liefern. */
function fixedHandlers(cost: number, refund: number): [CommandHandler<'buildLift'>, CommandHandler<'demolish'>] {
  return [
    {
      type: 'buildLift',
      quote: () => ({ ok: true, cost }),
      apply: () => 'lift-test',
    },
    {
      type: 'demolish',
      quote: () => ({ ok: true, cost: -refund }),
      apply: () => undefined,
    },
  ];
}

const buildLift: CommandOf<'buildLift'> = { type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 0 }, top: { x: 0, z: -100 } };

function guestTemplate(id: string): Guest {
  return {
    id,
    skill: 'beginner',
    activity: { kind: 'walking', target: { x: 0, z: 0 } },
    position: { x: 0, y: 0, z: 0 },
    arrivedAt: 0,
    departAt: 7200,
    runs: 0,
  };
}

/** Ein Gast steigt zum ersten Mal in einen Lift. */
function boardFirstTime(game: Game, id: string): void {
  game.state.guests.push(guestTemplate(id));
  game.events.emit({ type: 'guestBoardedLift', guestId: id, liftId: 'lift-1' });
}

describe('Startwerte', () => {
  it('liefert die vorgesehenen Zahlen', () => {
    expect(difficultySpec(createFixtureGame().state).startBalance).toBe(2_500_000);
    expect(DEFAULT_TICKET_PRICE).toBe(60);
  });
});

describe('Buchungen', () => {
  it('bucht Lift- und Pistenbau als Ausgabe', () => {
    const { game, events } = createGame();
    const start = game.state.economy.balance;
    game.events.emit({ type: 'liftBuilt', liftId: 'lift-9', cost: 40_000 });
    game.events.emit({ type: 'pisteBuilt', pisteId: 'piste-9', cost: 10_000 });
    const economy = game.state.economy;
    expect(economy.balance).toBe(start - 50_000);
    expect(economy.totalExpenses).toBe(50_000);
    expect(economy.totalIncome).toBe(0);
    expect(economy.history.map((e) => [e.amount, e.reason])).toEqual([
      [-40_000, 'construction'],
      [-10_000, 'construction'],
    ]);
    expect(events).toEqual([
      { type: 'moneyChanged', balance: start - 40_000, delta: -40_000, reason: 'construction', kind: 'lift' },
      { type: 'moneyChanged', balance: start - 50_000, delta: -10_000, reason: 'construction', kind: 'piste' },
    ]);
  });

  it('bucht die Erstattung beim Abriss als Einnahme', () => {
    const { game, events } = createGame();
    const start = game.state.economy.balance;
    game.events.emit({ type: 'demolished', targetId: 'lift-1', kind: 'lift', refund: 20_000 });
    expect(game.state.economy.balance).toBe(start + 20_000);
    expect(game.state.economy.totalIncome).toBe(20_000);
    expect(game.state.economy.history).toEqual([{ time: game.state.time, amount: 20_000, reason: 'demolition' }]);
    expect(events[0]).toMatchObject({ delta: 20_000, reason: 'demolition' });
  });

  it('bucht je erster Liftfahrt den Ticketpreis und fasst eine Spielminute zusammen', () => {
    const { game, events } = createGame();
    const start = game.state.economy.balance;
    const price = game.state.economy.ticketPrice;
    for (let i = 0; i < 5; i++) boardFirstTime(game, `g${i}`);
    expect(game.state.economy.balance).toBe(start + 5 * price);
    expect(game.state.economy.history).toEqual([{ time: game.state.time, amount: 5 * price, reason: 'tickets' }]);
    expect(events).toHaveLength(5);
    expect(events.every((e) => e.type === 'moneyChanged' && e.delta === price && e.reason === 'tickets')).toBe(true);
    game.step(120);
    boardFirstTime(game, 'g6');
    expect(game.state.economy.history.filter((e) => e.reason === 'tickets')).toHaveLength(2);
  });

  it('nutzt den aktuellen Ticketpreis', () => {
    const { game } = createGame();
    expect(game.execute({ type: 'setTicketPrice', price: 80 }).ok).toBe(true);
    const start = game.state.economy.balance;
    boardFirstTime(game, 'g1');
    expect(game.state.economy.balance).toBe(start + 80);
  });

  it('bucht kein Ticket für Gäste, die nur ankommen oder schon gefahren sind', () => {
    const { game } = createGame();
    const start = game.state.economy.balance;
    game.events.emit({ type: 'guestArrived', guestId: 'g1' });
    game.state.guests.push({ ...guestTemplate('g2'), runs: 1 });
    game.events.emit({ type: 'guestBoardedLift', guestId: 'g2', liftId: 'lift-1' });
    expect(game.state.economy.balance).toBe(start);
  });

  it('kürzt die Historie auf die letzten zwei Spielstunden', () => {
    const { game } = createGame();
    game.events.emit({ type: 'liftBuilt', liftId: 'lift-9', cost: 1000 });
    game.state.time += HISTORY_SECONDS + 10;
    game.events.emit({ type: 'pisteBuilt', pisteId: 'piste-9', cost: 500 });
    expect(game.state.economy.history).toHaveLength(1);
    expect(game.state.economy.history[0]?.amount).toBe(-500);
    // Summen bleiben erhalten
    expect(game.state.economy.totalExpenses).toBe(1500);
  });
});

describe('Betriebskosten', () => {
  it('kosten pro Spielstunde 1.200 € für einen 4er-Sessellift', () => {
    const { game, events } = createGame();
    const start = game.state.economy.balance;
    for (let i = 0; i < 3600; i++) game.step(1);
    expect(game.state.economy.balance).toBeCloseTo(start - LIFT_OPERATING_COST_PER_HOUR.chair4, 6);
    const operation = game.state.economy.history.filter((e) => e.reason === 'operation');
    expect(operation).toHaveLength(60);
    expect(events).toHaveLength(60);
  });

  it.each(['drag', 'chair4', 'chair6', 'chair8', 'gondola'] as const)('kosten je Lifttyp (%s) nach Tabelle', (type) => {
    const { game } = createGame();
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.type = type;
    const start = game.state.economy.balance;
    for (let i = 0; i < 3600; i++) game.step(1);
    expect(game.state.economy.balance).toBeCloseTo(start - LIFT_OPERATING_COST_PER_HOUR[type], 6);
  });

  it('Betriebskosten steigen mit der Größe: Schlepplift < 4er < 6er < 8er < Gondel', () => {
    const t = LIFT_OPERATING_COST_PER_HOUR;
    expect([t.drag, t.chair4, t.chair6, t.chair8, t.gondola]).toEqual([500, 1200, 1600, 2000, 2800]);
  });

  it('wachsen mit der Anzahl der Lifte und entfallen ohne Lift', () => {
    const { game } = createGame();
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    game.state.lifts.push({ ...lift, id: 'lift-8' });
    const start = game.state.economy.balance;
    for (let i = 0; i < 3600; i++) game.step(1);
    expect(game.state.economy.balance).toBeCloseTo(start - 2 * LIFT_OPERATING_COST_PER_HOUR.chair4, 6);

    game.state.lifts.length = 0;
    const before = game.state.economy.balance;
    for (let i = 0; i < 600; i++) game.step(1);
    expect(game.state.economy.balance).toBe(before);
  });

  it('dürfen das Konto ins Minus bringen', () => {
    const { game } = createGame();
    game.state.economy.balance = 5;
    for (let i = 0; i < 120; i++) game.step(1);
    expect(game.state.economy.balance).toBeLessThan(0);
  });
});

describe('Guard', () => {
  it('lehnt zu teure Kommandos ab und lässt bezahlbare zu', () => {
    const { game } = createGame();
    const [lift] = fixedHandlers(150_000, 0);
    game.register({ name: 'test', handlers: [lift] });
    game.state.economy.balance = 100_000;
    const rejected = game.execute(buildLift);
    expect(rejected).toEqual({ ok: false, reason: expect.stringMatching(/^Nicht genug Geld/) });
    game.state.economy.balance = 150_000;
    expect(game.execute(buildLift)).toEqual({ ok: true, id: 'lift-test' });
  });

  it('erlaubt Erstattungen immer, auch im Minus', () => {
    const { game } = createGame();
    const [, demolish] = fixedHandlers(0, 30_000);
    game.register({ name: 'test', handlers: [demolish] });
    game.state.economy.balance = -50_000;
    expect(game.execute({ type: 'demolish', targetId: 'lift-1' }).ok).toBe(true);
  });

  it('nennt bei negativem Konto den passenden Grund', () => {
    const { game } = createGame();
    const [lift] = fixedHandlers(1000, 0);
    game.register({ name: 'test', handlers: [lift] });
    game.state.economy.balance = -1;
    expect(game.execute(buildLift)).toEqual({
      ok: false,
      reason: 'Konto im Minus – erst Geld verdienen',
    });
  });

  it('prüft auch die Bau-Vorschau über quote', () => {
    const { game } = createGame();
    const [lift] = fixedHandlers(200_000, 0);
    game.register({ name: 'test', handlers: [lift] });
    game.state.economy.balance = 1000;
    const quote = game.quote(buildLift);
    expect(quote.ok).toBe(false);
    expect(quote.cost).toBe(200_000);
  });
});

describe('Ticketpreis', () => {
  it('akzeptiert Preise von 10 bis 150 €', () => {
    const { game } = createGame();
    expect(game.execute({ type: 'setTicketPrice', price: MIN_TICKET_PRICE }).ok).toBe(true);
    expect(game.state.economy.ticketPrice).toBe(MIN_TICKET_PRICE);
    expect(game.execute({ type: 'setTicketPrice', price: MAX_TICKET_PRICE }).ok).toBe(true);
    expect(game.state.economy.ticketPrice).toBe(MAX_TICKET_PRICE);
  });

  it('lehnt Preise außerhalb und ungültige Werte ab', () => {
    const { game } = createGame();
    const before = game.state.economy.ticketPrice;
    for (const price of [9, 201, 0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = game.execute({ type: 'setTicketPrice', price });
      expect(result.ok).toBe(false);
    }
    expect(game.state.economy.ticketPrice).toBe(before);
  });
});

describe('Hütten', () => {
  it('bucht Bau, Hütteneinnahmen und Betriebskosten', () => {
    const { game } = createGame();
    game.state.time = 9 * 3600;
    const before = game.state.economy.balance;
    game.events.emit({ type: 'hutBuilt', hutId: 'hut-1', cost: 150_000 });
    expect(game.state.economy.balance).toBe(before - 150_000);
    game.events.emit({ type: 'hutVisited', guestId: 'g', hutId: 'hut-1', income: 15 });
    expect(game.state.economy.balance).toBe(before - 150_000 + 15);
    expect(game.state.economy.today.hutIncome).toBe(15);
  });

  it('Hütten kosten im Skitag 300 € pro Stunde Betrieb zusätzlich zu den Liften', () => {
    const run = (huts: number): number => {
      const { game } = createGame();
      game.state.time = 9 * 3600;
      game.step(60); // Zählung der Betriebskosten auf die neue Zeit setzen
      for (let i = 0; i < huts; i++) game.state.huts.push({ id: `hut-${i}`, type: 'lodge', level: 1, position: { x: 100, z: 0 }, builtAt: 0 });
      const before = game.state.economy.balance;
      for (let i = 0; i < 3600; i++) game.step(1);
      return before - game.state.economy.balance;
    };
    expect(run(2) - run(0)).toBeCloseTo(600, 0);
  });
});

describe('Andrang', () => {
  it('ist 0 ohne Lift', () => {
    const { game } = createGame();
    game.state.lifts.length = 0;
    expect(targetArrivalsPerHour(game.state)).toBe(0);
    for (let i = 0; i < 600; i++) game.step(1);
    expect(game.state.economy.arrivalsPerHour).toBe(0);
  });

  it('ist mit Fixture-Lift und -Piste im erwarteten Bereich und steigt allmählich', () => {
    const { game } = createGame();
    game.execute({ type: 'setTicketPrice', price: 45 });
    const target = targetArrivalsPerHour(game.state);
    expect(target).toBeGreaterThan(30);
    expect(target).toBeLessThan(400);
    game.step(1);
    const first = game.state.economy.arrivalsPerHour;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(target / 2);
    for (let i = 0; i < 3600; i++) game.step(1);
    expect(game.state.economy.arrivalsPerHour).toBeGreaterThan(target * 0.99);
    expect(game.state.economy.arrivalsPerHour).toBeLessThanOrEqual(target);
  });

  it('sinkt bei höherem und steigt bei niedrigerem Ticketpreis', () => {
    const { game } = createGame();
    const at = (price: number): number => {
      game.state.economy.ticketPrice = price;
      return targetArrivalsPerHour(game.state);
    };
    const normal = at(45);
    expect(at(90)).toBeLessThan(normal);
    expect(at(150)).toBeLessThan(at(90));
    expect(at(20)).toBeGreaterThan(normal);
  });

  it('wächst mit weiteren Liften, Pisten und mehr Schwierigkeitsgraden', () => {
    const { game } = createGame();
    game.state.economy.ticketPrice = 45;
    const base = targetArrivalsPerHour(game.state);
    const piste = game.state.pistes[0];
    const lift = game.state.lifts[0];
    if (!piste || !lift) throw new Error('Fixture unvollständig');
    game.state.pistes.push({ ...piste, id: 'piste-8', difficulty: 'blue' });
    const withVariety = targetArrivalsPerHour(game.state);
    expect(withVariety).toBeGreaterThan(base);
    game.state.lifts.push({ ...lift, id: 'lift-8' });
    expect(targetArrivalsPerHour(game.state)).toBeGreaterThan(withVariety);
  });

  it('wächst bei größerem Gebiet (mehr Lifte und Pisten) deutlich', () => {
    const { game } = createGame();
    game.state.economy.ticketPrice = 60;
    const small = targetArrivalsPerHour(game.state);
    const piste = game.state.pistes[0];
    const lift = game.state.lifts[0];
    if (!piste || !lift) throw new Error('Fixture unvollständig');
    for (let i = 0; i < 2; i++) {
      game.state.lifts.push({ ...lift, id: `lift-x${i}`, capacityPerMinute: 40 });
      game.state.pistes.push({ ...piste, id: `piste-x${i}`, difficulty: i === 0 ? 'blue' : 'black' });
    }
    game.state.lifts[0]!.capacityPerMinute = 40;
    expect(targetArrivalsPerHour(game.state)).toBeGreaterThan(small * 3);
  });

  it('der Engpass bestimmt den Andrang: viel Lift bei kaum Piste (und umgekehrt) bringt nichts', () => {
    const { game } = createGame();
    game.state.economy.ticketPrice = 60;
    const lift = game.state.lifts[0];
    const piste = game.state.pistes[0];
    if (!lift || !piste) throw new Error('Fixture unvollständig');
    const base = targetArrivalsPerHour(game.state);
    // fünf weitere Lifte, aber keine weitere Piste: Pistenseite bleibt, Andrang wächst nicht
    for (let i = 0; i < 5; i++) game.state.lifts.push({ ...lift, id: `lift-y${i}`, capacityPerMinute: 60 });
    expect(targetArrivalsPerHour(game.state)).toBeCloseTo(base, 5);
    // umgekehrt: nur noch ein kleiner Lift, viel Piste
    game.state.lifts.length = 1;
    game.state.lifts[0]!.capacityPerMinute = 5;
    const liftBound = targetArrivalsPerHour(game.state);
    for (let i = 0; i < 4; i++) game.state.pistes.push({ ...piste, id: `piste-y${i}` });
    expect(targetArrivalsPerHour(game.state)).toBeCloseTo(liftBound, 5);
  });

  it('ohne Zubringer kommt niemand, Zufriedenheit verändert den Andrang', () => {
    const { game } = createGame();
    const normal = targetArrivalsPerHour(game.state);
    game.state.satisfaction = 20;
    expect(targetArrivalsPerHour(game.state)).toBeLessThan(normal);
    game.state.satisfaction = 100;
    expect(targetArrivalsPerHour(game.state)).toBeGreaterThan(normal);
    for (const lift of game.state.lifts) lift.feeder = false;
    expect(targetArrivalsPerHour(game.state)).toBe(0);
  });

  it('hält den Preisfaktor in den Grenzen', () => {
    expect(priceFactor(60)).toBeCloseTo(1, 10);
    expect(priceFactor(10)).toBeLessThanOrEqual(PRICE_FACTOR_MAX);
    expect(priceFactor(200)).toBeGreaterThanOrEqual(PRICE_FACTOR_MIN);
    expect(priceFactor(1000)).toBe(PRICE_FACTOR_MIN);
  });

  it('der Umsatz je Stunde hat sein Maximum im sinnvollen Preisbereich', () => {
    const revenue = (price: number): number => price * priceFactor(price);
    expect(revenue(55)).toBeGreaterThan(revenue(10));
    expect(revenue(55)).toBeGreaterThan(revenue(150));
  });

  it('glättet ohne zu überschwingen', () => {
    let value = 0;
    for (let i = 0; i < 100; i++) {
      const next = smoothArrivals(value, 200, 1);
      expect(next).toBeGreaterThanOrEqual(value);
      expect(next).toBeLessThanOrEqual(200);
      value = next;
    }
    expect(smoothArrivals(200, 200, 1)).toBe(200);
    expect(smoothArrivals(300, 0, 1)).toBeLessThan(300);
  });
});

describe('Parkplatz in der Wirtschaft', () => {
  it('begrenzt den Andrang durch die Plätze, auch weit vom Zubringer', async () => {
    const { createParking, GUESTS_PER_CAR, AVERAGE_STAY_HOURS } = await import('../core/parking');
    const game = createFixtureGame();
    const open = targetArrivalsPerHour(game.state);
    expect(open).toBeGreaterThan(0);
    // Parkplatz weit vom Zubringer: die Gäste gehen geradeaus, der Andrang ist höchstens so groß, wie der Parkplatz fasst.
    game.state.parking = createParking({ x: 0, z: 400 });
    game.state.parking.capacity = 5;
    expect(targetArrivalsPerHour(game.state)).toBeCloseTo((5 * GUESTS_PER_CAR) / AVERAGE_STAY_HOURS, 5);
    game.state.parking.capacity = 2000;
    expect(targetArrivalsPerHour(game.state)).toBeCloseTo(open, 5);
  });

  it('bucht Betriebskosten des Parkplatzes nur im Skitag', () => {
    const { game } = createGame();
    game.state.lifts.length = 0;
    game.state.parking = { position: { x: 0, z: 400 }, capacity: 100 };
    const before = game.state.economy.balance;
    for (let i = 0; i < 3600; i++) game.step(1);
    expect(before - game.state.economy.balance).toBeCloseTo(100, 0);
  });
});

describe('Vielfalt nach Anteilen der Pistenarten', () => {
  it('belohnt eine ausgewogene Verteilung statt nur der Anzahl der Arten', () => {
    expect(varietyFactor({})).toBeCloseTo(VARIETY_MIN, 10);
    expect(varietyFactor({ blue: 1000 })).toBeCloseTo(0.64, 10);
    expect(varietyFactor({ blue: 500, red: 500 })).toBeCloseTo(0.88, 10);
    expect(varietyFactor({ blue: 400, red: 400, black: 200 })).toBeCloseTo(1, 10);
    // Viele blaue Pisten mit je einer kleinen roten und schwarzen: früher voller Faktor (drei Arten), jetzt weniger.
    expect(varietyFactor({ blue: 800, red: 100, black: 100 })).toBeCloseTo(0.76, 10);
    expect(varietyFactor({ blue: 300, red: 500, black: 200 })).toBeCloseTo(0.94, 10);
  });
});

describe('Pflegefaktor im Andrang', () => {
  it('ist ab gutem Pistenzustand 1, darunter linear bis CONDITION_DEMAND_MIN', () => {
    expect(conditionDemandFactor(100)).toBe(1);
    expect(conditionDemandFactor(CONDITION_GOOD_MEAN)).toBe(1);
    expect(conditionDemandFactor(0)).toBeCloseTo(CONDITION_DEMAND_MIN, 10);
    expect(conditionDemandFactor(CONDITION_GOOD_MEAN / 2)).toBeCloseTo((1 + CONDITION_DEMAND_MIN) / 2, 10);
  });

  it('verfallene Pisten senken den Andrang gegenüber frischen', () => {
    const { game } = createGame();
    const fresh = targetArrivalsPerHour(game.state);
    for (const piste of game.state.pistes) piste.condition = 0;
    const worn = targetArrivalsPerHour(game.state);
    expect(fresh).toBeGreaterThan(0);
    expect(worn).toBeCloseTo(fresh * CONDITION_DEMAND_MIN, 6);
  });
});

describe('Tabelle der Kostenereignisse', () => {
  // Je Ereignis: erwartete Buchungsart (`reason`), Unterart (`kind`) und Vorzeichen des Betrags. Ein neues Kostenereignis
  // in `economy/index.ts` ohne Eintrag hier fällt beim Spiegel-Test unten auf.
  const TABLE: ReadonlyArray<{ event: GameEvent; reason: string; kind: string; sign: 1 | -1; amount: number }> = [
    { event: { type: 'liftBuilt', liftId: 'l', cost: 100 }, reason: 'construction', kind: 'lift', sign: -1, amount: 100 },
    { event: { type: 'liftUpgraded', liftId: 'l', cost: 110, from: 'chair4', to: 'chair6' }, reason: 'construction', kind: 'lift', sign: -1, amount: 110 },
    { event: { type: 'pisteBuilt', pisteId: 'p', cost: 120 }, reason: 'construction', kind: 'piste', sign: -1, amount: 120 },
    { event: { type: 'pisteEdited', pisteId: 'p', cost: 130 }, reason: 'construction', kind: 'piste', sign: -1, amount: 130 },
    { event: { type: 'terrainShaped', cost: 140, volume: 5 }, reason: 'construction', kind: 'terraform', sign: -1, amount: 140 },
    { event: { type: 'parkingUpgraded', capacity: 150, cost: 150 }, reason: 'construction', kind: 'parking', sign: -1, amount: 150 },
    { event: { type: 'hotelBuilt', hotelId: 'h', cost: 160 }, reason: 'construction', kind: 'hotel', sign: -1, amount: 160 },
    { event: { type: 'hotelUpgraded', hotelId: 'h', beds: 225, cost: 170 }, reason: 'construction', kind: 'hotel', sign: -1, amount: 170 },
    { event: { type: 'landBought', blockId: '1,0', cost: 180 }, reason: 'construction', kind: 'land', sign: -1, amount: 180 },
    { event: { type: 'garageBuilt', garageId: 'g', cost: 190 }, reason: 'construction', kind: 'garage', sign: -1, amount: 190 },
    { event: { type: 'catBought', garageId: 'g', cost: 200, cats: 2 }, reason: 'construction', kind: 'garage', sign: -1, amount: 200 },
    { event: { type: 'catSold', garageId: 'g', refund: 210, cats: 1 }, reason: 'demolition', kind: 'garage', sign: 1, amount: 210 },
    { event: { type: 'hutBuilt', hutId: 'u', cost: 220 }, reason: 'construction', kind: 'hut', sign: -1, amount: 220 },
    { event: { type: 'hutUpgraded', hutId: 'u', level: 2, seats: 80, cost: 230 }, reason: 'construction', kind: 'hut', sign: -1, amount: 230 },
    { event: { type: 'demolished', targetId: 'h', kind: 'hotel', refund: 240 }, reason: 'demolition', kind: 'hotel', sign: 1, amount: 240 },
    { event: { type: 'demolished', targetId: 'g', kind: 'garage', refund: 250 }, reason: 'demolition', kind: 'garage', sign: 1, amount: 250 },
    { event: { type: 'buildUndone', targetId: 'l', kind: 'lift', refund: 777 }, reason: 'demolition', kind: 'lift', sign: 1, amount: 777 },
    { event: { type: 'hutVisited', guestId: 'x', hutId: 'u', income: 260 }, reason: 'huts', kind: '', sign: 1, amount: 260 },
  ];

  for (const row of TABLE) {
    const label = row.event.type === 'demolished' || row.event.type === 'buildUndone' ? `${row.event.type} (${row.event.kind})` : row.event.type;
    it(`${label} bucht ${row.reason}${row.kind ? '/' + row.kind : ''} mit Vorzeichen ${row.sign > 0 ? '+' : '−'}`, () => {
      const { game, events } = createGame();
      const start = game.state.economy.balance;
      game.events.emit(row.event);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'moneyChanged', reason: row.reason, delta: row.sign * row.amount });
      expect(row.kind === '' ? 'kind' in (events[0] as object) : (events[0] as { kind?: string }).kind).toBe(row.kind === '' ? false : row.kind);
      expect(game.state.economy.balance).toBe(start + row.sign * row.amount);
      // Ausgaben zählen in totalExpenses, Einnahmen in totalIncome, nie beides.
      expect(game.state.economy.totalExpenses).toBe(row.sign < 0 ? row.amount : 0);
      expect(game.state.economy.totalIncome).toBe(row.sign > 0 ? row.amount : 0);
    });
  }

  it('pisteEdited ohne Kosten (0) bucht nichts', () => {
    const { game, events } = createGame();
    game.events.emit({ type: 'pisteEdited', pisteId: 'p', cost: 0 });
    expect(events).toHaveLength(0);
  });

  it('die Tabelle deckt jedes Kostenereignis ab, das die Wirtschaft bucht (Quelltext-Spiegel)', () => {
    if (!nodeFs()) return; // außerhalb von Node ohne Dateizugriff
    const source = readText('src/economy/index.ts');
    const booked = [...source.matchAll(/ctx\.events\.on\('(\w+)'/g)].map((m) => m[1]!);
    const known = new Set<string>(TABLE.map((row) => row.event.type));
    // Kein Kostenereignis: Ticket, Parkgebühr (eigener Test unten), Saisonwechsel.
    const exempt = new Set(['seasonStarted', 'guestArrived', 'guestBoardedLift']);
    const missing = booked.filter((type) => !known.has(type) && !exempt.has(type));
    expect(missing, `Ereignisse ohne Tabelleneintrag: ${missing.join(', ')}`).toEqual([]);
  });
});

describe('Parkgebühr über carCarry', () => {
  function withParking(): { game: Game; events: GameEvent[] } {
    const ctx = createGame();
    ctx.game.state.parking = createParking({ x: 0, z: 900 });
    return ctx;
  }
  const arrive = (game: Game, id: string, hotelId?: string): void =>
    game.events.emit({ type: 'guestArrived', guestId: id, ...(hotelId ? { hotelId } : {}) });

  it('bucht ein Auto je GUESTS_PER_CAR Gäste einmal PARKING_FEE; der Rest steht in carCarry', () => {
    const { game } = withParking();
    const start = game.state.economy.balance;
    arrive(game, 'a');
    arrive(game, 'b');
    expect(game.state.economy.balance).toBe(start);
    expect(game.state.economy.carCarry).toBeCloseTo(2 / GUESTS_PER_CAR, 9);
    arrive(game, 'c');
    expect(game.state.economy.balance).toBe(start + PARKING_FEE);
    expect(game.state.economy.carCarry ?? 0).toBeCloseTo(0, 9);
    // 30 weitere Gäste = 10 weitere Autos
    for (let i = 0; i < 10 * GUESTS_PER_CAR; i++) arrive(game, `g${i}`);
    expect(game.state.economy.balance).toBeCloseTo(start + 11 * PARKING_FEE, 6);
  });

  it('Hotelgäste und fehlender Parkplatz zahlen keine Gebühr und verändern carCarry nicht', () => {
    const { game } = withParking();
    const start = game.state.economy.balance;
    for (let i = 0; i < 6; i++) arrive(game, `h${i}`, 'hotel-1');
    expect(game.state.economy.balance).toBe(start);
    expect(game.state.economy.carCarry).toBeUndefined();
    delete game.state.parking;
    for (let i = 0; i < 6; i++) arrive(game, `x${i}`);
    expect(game.state.economy.balance).toBe(start);
    expect(game.state.economy.carCarry).toBeUndefined();
  });

  it('Speichern und Laden mitten im Auto ändert nichts: der Rest geht mit in den Spielstand', () => {
    const { game } = withParking();
    arrive(game, 'a');
    arrive(game, 'b');
    const store = createMemoryStore();
    expect(saveGame(store, 'slot', 'slot', 'Test', game.state, 0).ok).toBe(true);
    const loaded = loadGame(store, 'slot');
    if (!loaded.ok) throw new Error(`Laden fehlgeschlagen: ${loaded.reason}`);
    expect(loaded.state.economy.carCarry).toBeCloseTo(2 / GUESTS_PER_CAR, 9);
    // Weiterspielen mit dem geladenen Stand: der dritte Gast löst die Gebühr genau einmal aus.
    const second = createFixtureGame();
    second.state.economy = loaded.state.economy;
    second.state.parking = createParking({ x: 0, z: 900 });
    second.register(createEconomyModule());
    const before = second.state.economy.balance;
    arrive(second, 'c');
    expect(second.state.economy.balance).toBe(before + PARKING_FEE);
  });
});
