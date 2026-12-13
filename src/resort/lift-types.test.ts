import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import {
  CABLE_MAX_DESCENT_SLOPE,
  LIFT_LINE_SPECS,
  SUPPORT_MAX_HEIGHT,
  SUPPORT_MAX_SPACING,
  SUPPORT_TALL_HEIGHT,
  SUPPORT_TALL_SPACING,
  STATION_LENGTH,
  cableViolation,
  liftRidePath,
} from '../core/geometry';
import { createInitialState } from '../core/initial-state';
import { createLiftUsage, type Lift, type LiftType } from '../core/state';
import type { Terrain, Zone } from '../core/terrain';
import { createFixtureGame, staticTerrain } from '../core/testing/fixture';
import { createEconomyModule } from '../economy';
import { createResortModule } from './index';
import {
  BUILDABLE_LIFT_TYPES,
  LIFT_TYPE_SPECS,
  MIDDLE_STATION_COST,
  SUPPORT_SURCHARGE_PER_METER,
  UPGRADE_COST_RATE,
  UPGRADE_TRADE_IN_RATE,
  evaluateLift,
  evaluateMiddleStation,
  evaluatePiste,
  liftCost,
  liftCostDetails,
  liftUpgradeCost,
  liftValue,
} from './rules';
import { boardingsPerHour, recordBoarding, usageLevel, usageText } from '../core/lift-usage';
import { recordEvents } from '../testing/helpers';

/** Fixture (Tal z ≥ 200 auf 0 m, darüber 30 % Hang) mit Lift-1 (4er-Sessel bei x = 0) und dem Resort-Modul. */
function resortGame(): Game {
  const game = createFixtureGame();
  game.state.economy.balance = 1e9;
  game.register(createResortModule());
  return game;
}

/** Gelände nur aus einer Höhenfunktion in z, überall bebaubar. */
function makeTerrain(heightAt: (z: number) => number): Terrain {
  const half = 1000;
  const contains = (x: number, z: number): boolean => Math.abs(x) <= half && Math.abs(z) <= half;
  return staticTerrain({
    width: 2 * half,
    depth: 2 * half,
    minHeight: 0,
    maxHeight: 500,
    treeLine: 60,
    arrival: { x: 0, z: half },
    heightAt: (_x, z) => heightAt(z),
    slopeAt: (_x, z) => Math.abs(heightAt(z - 1) - heightAt(z + 1)) / 2,
    zoneAt: (_x, z): Zone => (heightAt(z) < 5 ? 'valley' : 'meadow'),
    isBuildable: contains,
    contains,
  });
}

describe('Lifttypen bauen', () => {
  it('baut einen Schlepplift mit seinen Werten; Kosten nach Länge entlang des Geländes', () => {
    const game = resortGame();
    const events = recordEvents(game);
    const bottom = { x: 200, z: 250 };
    const top = { x: 200, z: -100 };
    const length = liftRidePath(game.terrain, { type: 'drag', bottom, top }).length;
    const expected = Math.round(40_000 + 120 * length);
    expect(length).toBeCloseTo(50 + Math.hypot(300, 90));

    const result = game.execute({ type: 'buildLift', liftType: 'drag', bottom, top });

    expect(result.ok).toBe(true);
    const lift = game.state.lifts[1];
    expect(lift).toMatchObject({ type: 'drag', capacityPerMinute: 15, speed: 3, feeder: true });
    expect(lift?.usage.perMinute).toHaveLength(60);
    expect(events).toEqual([{ type: 'liftBuilt', liftId: lift?.id, cost: expected }]);
  });

  it('prüft die Länge je Typ', () => {
    const game = resortGame();
    // 922 m: für den Schlepplift zu lang (max. 800 m), für den 4er-Sessel in Ordnung
    const bottom = { x: -300, z: 300 };
    const top = { x: 300, z: -400 };
    expect(game.quote({ type: 'buildLift', liftType: 'drag', bottom, top }).reason).toContain('max. 800 m');
    expect(game.quote({ type: 'buildLift', liftType: 'chair4', bottom, top }).ok).toBe(true);
    // 250 m: für die Gondel zu kurz (mind. 300 m)
    const short = game.quote({ type: 'buildLift', liftType: 'gondola', bottom: { x: -200, z: 150 }, top: { x: -200, z: -100 } });
    expect(short.reason).toContain('mind. 300 m');
  });

  it('lehnt einen Schlepplift über zu steiles Gelände ab, ohne Seilprüfung', () => {
    // Flache Stationen, dazwischen eine 90-%-Rampe (Grenze inzwischen: 80 %)
    const terrain = makeTerrain((z) => (z > 100 ? 0 : z < -100 ? 180 : (100 - z) * 0.9));
    const game = new Game(createInitialState(1, { balance: 1e9, ticketPrice: 40 }), terrain);
    game.register(createResortModule());
    const bottom = { x: 0, z: 200 };
    const top = { x: 0, z: -200 };
    expect(game.quote({ type: 'buildLift', liftType: 'drag', bottom, top }).reason).toContain('zu steil für einen Schlepplift (max. 80 %)');
    // 75-%-Rampe: erlaubt
    const gentle = makeTerrain((z) => (z > 100 ? 0 : z < -100 ? 150 : (100 - z) * 0.75));
    const ok = new Game(createInitialState(1, { balance: 1e9, ticketPrice: 40 }), gentle);
    ok.register(createResortModule());
    expect(ok.quote({ type: 'buildLift', liftType: 'drag', bottom, top }).ok).toBe(true);
  });

  it('baut 6er- und 8er-Sessel direkt: Kosten nach Tabelle, Kapazität und Tempo übernommen', () => {
    const game = resortGame();
    const bottom = { x: -200, z: 250 };
    const top = { x: -200, z: -150 };
    for (const [type, capacity] of [['chair6', 60], ['chair8', 80]] as const) {
      const quote = game.quote({ type: 'buildLift', liftType: type, bottom, top });
      expect(quote.ok).toBe(true);
      expect(quote.cost).toBe(liftCost(game.terrain, { bottom, top, type }));
      expect(LIFT_TYPE_SPECS[type].capacityPerMinute).toBe(capacity);
    }
    // Preisformel ohne Zuschläge: Grundpreis + Meter × Preis je Meter; 8er > 6er > 4er
    const cost = (type: 'chair4' | 'chair6' | 'chair8') => game.quote({ type: 'buildLift', liftType: type, bottom, top }).cost;
    expect(cost('chair6')).toBeGreaterThan(cost('chair4'));
    expect(cost('chair8')).toBeGreaterThan(cost('chair6'));
    expect([LIFT_TYPE_SPECS.chair6.baseCost, LIFT_TYPE_SPECS.chair6.costPerMeter]).toEqual([130_000, 450]);
    expect([LIFT_TYPE_SPECS.chair8.baseCost, LIFT_TYPE_SPECS.chair8.costPerMeter]).toEqual([170_000, 550]);
    expect(game.execute({ type: 'buildLift', liftType: 'chair8', bottom, top })).toMatchObject({ ok: true });
    expect(game.state.lifts.at(-1)).toMatchObject({ type: 'chair8', capacityPerMinute: 80, speed: 5, name: 'Sessellift 1' });
  });

  it('Auswahlfenster: fünf Typen in der Reihenfolge Schlepplift, 4er, 6er, 8er, Gondel', () => {
    expect(BUILDABLE_LIFT_TYPES).toEqual(['drag', 'chair4', 'chair6', 'chair8', 'gondola']);
  });

  it('setzt feeder nur bei einer Talstation im Tal', () => {
    const game = resortGame();
    const result = game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: -200, z: 100 }, top: { x: -200, z: -300 } });
    expect(result.ok).toBe(true);
    expect(game.state.lifts[1]?.feeder).toBe(false);
  });
});

describe('Gondel und Mittelstation', () => {
  const bottom = { x: -200, z: 300 };
  const top = { x: -200, z: -400 };

  it('baut eine Gondel ohne Mittelstation', () => {
    const game = resortGame();
    const quote = game.quote({ type: 'buildLift', liftType: 'gondola', bottom, top });
    const length = liftRidePath(game.terrain, { type: 'gondola', bottom, top }).length;
    expect(quote).toEqual({ ok: true, cost: Math.round(300_000 + 600 * length) });
  });

  it('baut eine Gondel mit Mittelstation für 80.000 € mehr', () => {
    const game = resortGame();
    const middle = { x: -200, z: 0 };
    const result = game.execute({ type: 'buildLift', liftType: 'gondola', bottom, middle, top });
    expect(result.ok).toBe(true);
    const lift = game.state.lifts[1];
    expect(lift).toMatchObject({ type: 'gondola', middle, capacityPerMinute: 100, speed: 6 });
    const length = liftRidePath(game.terrain, { type: 'gondola', bottom, middle, top }).length;
    if (lift) expect(liftCost(game.terrain, lift)).toBe(Math.round(300_000 + 600 * length + MIDDLE_STATION_COST));
  });

  it('lehnt eine Mittelstation ab, die nicht zwischen Tal und Berg liegt', () => {
    const game = resortGame();
    const quote = game.quote({ type: 'buildLift', liftType: 'gondola', bottom, middle: { x: -200, z: -450 }, top });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toContain('Mittelstation');
  });

  it('prüft die Mittelstation schon vor der Bergstation (Bau-Vorschau)', () => {
    const game = resortGame();
    const ok = evaluateMiddleStation(game.terrain, game.state.lifts, bottom, { x: -200, z: 0 });
    expect(ok).toEqual({ ok: true, cost: MIDDLE_STATION_COST });
    // tiefer als die Talstation
    const low = evaluateMiddleStation(game.terrain, game.state.lifts, bottom, { x: -200, z: bottom.z + 60 });
    expect(low.ok).toBe(false);
    expect(low.reason).toContain('Mittelstation');
    // zu nah an der Talstation
    expect(evaluateMiddleStation(game.terrain, game.state.lifts, bottom, { x: bottom.x, z: bottom.z - 50 }).ok).toBe(false);
  });

  it('lehnt eine Mittelstation zu nah an einer Endstation ab', () => {
    const game = resortGame();
    const quote = game.quote({ type: 'buildLift', liftType: 'gondola', bottom, middle: { x: -200, z: -350 }, top });
    expect(quote.reason).toContain('zu nah');
  });

  it('erlaubt die Mittelstation nur bei Gondeln', () => {
    const game = resortGame();
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom, middle: { x: -200, z: 0 }, top });
    expect(quote.reason).toBe('Nur Gondelbahnen haben eine Mittelstation');
  });

  it('erstattet beim Abriss 25 % inklusive Mittelstation', () => {
    const game = resortGame();
    const middle = { x: -200, z: 0 };
    game.execute({ type: 'buildLift', liftType: 'gondola', bottom, middle, top });
    const lift = game.state.lifts[1];
    if (!lift) throw new Error('Gondel fehlt');
    const quote = game.quote({ type: 'demolish', targetId: lift.id });
    expect(quote.cost).toBe(-Math.round(liftCost(game.terrain, lift) * 0.25));
  });
});

describe('Ausbau der Sessellifte', () => {
  const fixtureLift = (game: Game): Lift => {
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    return lift;
  };
  /** Erwartete Kosten: 60 % Neupreis Ziel − 40 % Neupreis alt (gleiche Strecke), nie unter 0, nie über Neupreis. */
  const expectedCost = (game: Game, lift: Lift, to: LiftType): number => {
    const line = { bottom: lift.bottom, top: lift.top };
    const target = liftCost(game.terrain, { ...line, type: to });
    const old = liftCost(game.terrain, { ...line, type: lift.type });
    return Math.min(target, Math.max(0, Math.round(UPGRADE_COST_RATE * target - UPGRADE_TRADE_IN_RATE * old)));
  };

  it('4er → 6er: Formel, Typ, Kapazität, Ereignis; ein zweiter Ausbau auf denselben Typ geht nicht', () => {
    const game = resortGame();
    const events = recordEvents(game);
    const lift = fixtureLift(game);
    const cost = expectedCost(game, lift, 'chair6');

    expect(game.quote({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair6' })).toEqual({ ok: true, cost });
    expect(game.execute({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair6' })).toEqual({ ok: true });

    expect(lift).toMatchObject({ type: 'chair6', capacityPerMinute: 60, speed: 5 });
    expect(events).toEqual([{ type: 'liftUpgraded', liftId: 'lift-1', cost, from: 'chair4', to: 'chair6' }]);
    expect(game.quote({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair6' }).ok).toBe(false);
  });

  it('4er → 8er und 6er → 8er: Kosten nach Formel, Kapazität 80/min', () => {
    const game = resortGame();
    const lift = fixtureLift(game);
    const direct = expectedCost(game, lift, 'chair8');
    expect(game.quote({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair8' })).toEqual({ ok: true, cost: direct });
    expect(direct).toBeLessThan(liftCost(game.terrain, { bottom: lift.bottom, top: lift.top, type: 'chair8' }));

    game.execute({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair6' });
    const second = expectedCost(game, lift, 'chair8');
    expect(game.quote({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair8' })).toEqual({ ok: true, cost: second });
    expect(game.execute({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair8' }).ok).toBe(true);
    expect(lift).toMatchObject({ type: 'chair8', capacityPerMinute: 80, speed: 5 });
    // Danach gibt es nichts mehr auszubauen, und zurück geht nicht
    expect(game.quote({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair8' }).ok).toBe(false);
    expect(game.quote({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair4' }).ok).toBe(false);
  });

  it('Rückwärts-Ausbau (6er → 4er) und 4er → Gondel sind abgelehnt', () => {
    const game = resortGame();
    expect(game.quote({ type: 'upgradeLift', liftId: 'lift-1', toType: 'gondola' }).ok).toBe(false);
    game.execute({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair6' });
    expect(game.quote({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair4' }).ok).toBe(false);
  });

  it('Schlepplift und Gondel lassen sich nicht ausbauen', () => {
    const game = resortGame();
    game.execute({ type: 'buildLift', liftType: 'drag', bottom: { x: 200, z: 250 }, top: { x: 200, z: -100 } });
    game.execute({ type: 'buildLift', liftType: 'gondola', bottom: { x: -200, z: 300 }, top: { x: -200, z: -200 } });
    const drag = game.state.lifts.find((l) => l.type === 'drag');
    const gondola = game.state.lifts.find((l) => l.type === 'gondola');
    expect(drag && gondola).toBeTruthy();
    for (const lift of [drag, gondola]) {
      for (const toType of ['chair6', 'chair8'] as const) {
        const quote = game.quote({ type: 'upgradeLift', liftId: lift?.id ?? '', toType });
        expect(quote.ok).toBe(false);
        expect(quote.reason).toContain('nicht ausgebaut werden');
      }
    }
    expect(game.quote({ type: 'upgradeLift', liftId: 'lift-99', toType: 'chair6' }).reason).toBe('Lift nicht gefunden');
  });

  it('Der Ausbau ist nie negativ und nie teurer als ein Neubau des Ziel-Typs', () => {
    const game = resortGame();
    const lift = fixtureLift(game);
    for (const to of ['chair6', 'chair8'] as const) {
      const cost = liftUpgradeCost(game.terrain, lift, to);
      expect(cost).toBeGreaterThanOrEqual(0);
      expect(cost).toBeLessThanOrEqual(liftCost(game.terrain, { bottom: lift.bottom, top: lift.top, type: to }));
    }
  });

  it('Erstattung beim Abriss: 25 % vom Neupreis des aktuellen Typs, auch nach dem Ausbau', () => {
    const game = resortGame();
    const lift = fixtureLift(game);
    game.execute({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair8' });
    expect(liftValue(game.terrain, lift)).toBe(liftCost(game.terrain, lift));
    expect(game.quote({ type: 'demolish', targetId: 'lift-1' }).cost).toBe(-Math.round(liftCost(game.terrain, lift) * 0.25));
  });

  it('die Wirtschaft bucht den Ausbau wie einen Bau', () => {
    const game = resortGame();
    game.register(createEconomyModule());
    const before = game.state.economy.balance;
    const cost = game.quote({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair8' }).cost;
    game.execute({ type: 'upgradeLift', liftId: 'lift-1', toType: 'chair8' });
    expect(game.state.economy.balance).toBe(before - cost);
    expect(game.state.economy.history.at(-1)).toMatchObject({ amount: -cost, reason: 'construction' });
  });
});

describe('Zubringer', () => {
  it('setFeeder ändert die Markierung und meldet sie', () => {
    const game = resortGame();
    const events = recordEvents(game);
    expect(game.execute({ type: 'setFeeder', liftId: 'lift-1', feeder: false }).ok).toBe(true);
    expect(game.state.lifts[0]?.feeder).toBe(false);
    expect(events).toEqual([{ type: 'liftFeederChanged', liftId: 'lift-1', feeder: false }]);
    // Unverändert: kein Ereignis
    game.execute({ type: 'setFeeder', liftId: 'lift-1', feeder: false });
    expect(events).toHaveLength(1);
    expect(game.execute({ type: 'setFeeder', liftId: 'lift-99', feeder: true }).ok).toBe(false);
  });
});

describe('Live-Auslastung', () => {
  it('rechnet die Einstiege der letzten Stunde auf P/h hoch', () => {
    const usage = createLiftUsage(0);
    for (let minute = 0; minute < 60; minute++) recordBoarding(usage, minute * 60 + 30, 40);
    expect(boardingsPerHour(usage, 3600)).toBeCloseTo(2400, -1);
  });

  it('rechnet eine kürzere Zählung hoch und vergisst alte Einstiege', () => {
    const usage = createLiftUsage(0);
    recordBoarding(usage, 10, 20);
    recordBoarding(usage, 250, 0);
    // 20 Einstiege in 5 Minuten → 240 P/h
    expect(boardingsPerHour(usage, 300)).toBeCloseTo(240);
    // Zwei Stunden später ohne Einstiege: 0
    expect(boardingsPerHour(usage, 300 + 7200)).toBe(0);
    recordBoarding(usage, 7600, 5);
    expect(usage.perMinute.reduce((a, b) => a + b, 0)).toBe(5);
  });

  it('das Resort-Modul zählt guestBoardedLift je Lift', () => {
    const game = resortGame();
    game.state.time = 120;
    game.events.emit({ type: 'guestBoardedLift', guestId: 'g1', liftId: 'lift-1' });
    game.events.emit({ type: 'guestBoardedLift', guestId: 'g2', liftId: 'lift-1' });
    const lift = game.state.lifts[0];
    expect(lift?.usage.perMinute[2]).toBe(2);
    expect(lift?.usage.lastMinute).toBe(2);
  });

  it('Anzeige: Text und Farbstufe', () => {
    expect(usageText(1420.4, 2400)).toBe('1.420 / 2.400 P/h');
    expect(usageLevel(1600, 2400)).toBe('low');
    expect(usageLevel(1700, 2400)).toBe('mid');
    expect(usageLevel(2300, 2400)).toBe('high');
  });
});

/** Gelände aus Höhen- und Zonenfunktion (x, z), überall bebaubar außer auf Fels; Gefälle aus Differenzen. */
function makeHill(heightAt: (x: number, z: number) => number, zoneAt: (x: number, z: number) => Zone = () => 'meadow'): Terrain {
  const half = 1500;
  const contains = (x: number, z: number): boolean => Math.abs(x) <= half && Math.abs(z) <= half;
  return staticTerrain({
    width: 2 * half,
    depth: 2 * half,
    minHeight: 0,
    maxHeight: 1000,
    treeLine: 600,
    arrival: { x: 0, z: half },
    heightAt,
    slopeAt: (x, z) => Math.hypot(heightAt(x + 1, z) - heightAt(x - 1, z), heightAt(x, z + 1) - heightAt(x, z - 1)) / 2,
    zoneAt,
    isBuildable: (x, z) => contains(x, z) && zoneAt(x, z) !== 'highAlpine',
    contains,
  });
}

function gameOn(terrain: Terrain): Game {
  const game = new Game(createInitialState(1, { balance: 1e9, ticketPrice: 40 }), terrain);
  game.register(createResortModule());
  return game;
}

/** Flache Stationen (z > 100 auf 0 m, z < -100 oben), dazwischen eine Rampe mit Gefälle `slope`. */
const rampTerrain = (slope: number): Terrain => makeHill((_x, z) => (z > 100 ? 0 : z < -100 ? 200 * slope : (100 - z) * slope));

describe('steileres Gelände', () => {
  const bottom = { x: 0, z: 200 };
  const top = { x: 0, z: -200 };

  it('Sessel gehen bis 90 %, Gondeln bis 110 %, darüber nicht', () => {
    expect(gameOn(rampTerrain(0.85)).quote({ type: 'buildLift', liftType: 'chair4', bottom, top }).ok).toBe(true);
    const tooSteep = gameOn(rampTerrain(0.95)).quote({ type: 'buildLift', liftType: 'chair4', bottom, top });
    expect(tooSteep.ok).toBe(false);
    expect(tooSteep.reason).toContain('max. 90 %');
    expect(gameOn(rampTerrain(1.05)).quote({ type: 'buildLift', liftType: 'gondola', bottom, top }).ok).toBe(true);
    expect(gameOn(rampTerrain(1.15)).quote({ type: 'buildLift', liftType: 'gondola', bottom, top }).reason).toContain('max. 110 %');
  });

  it('der Steilheitsaufschlag steigt mit der Steigung und steht im Hinweis; flache Lifte zahlen keinen', () => {
    const gentle = liftCostDetails(rampTerrain(0.5), { type: 'chair4', bottom, top });
    const steep = liftCostDetails(rampTerrain(0.8), { type: 'chair4', bottom, top });
    expect(gentle.steepSurcharge).toBe(0);
    expect(steep.trackSlope).toBeCloseTo(0.8, 1);
    // 10 % je 0,1 über 0,6: bei 0,8 also 20 % des Seilanteils
    const rope = LIFT_TYPE_SPECS.chair4.costPerMeter * liftRidePath(rampTerrain(0.8), { type: 'chair4', bottom, top }).length;
    expect(steep.steepSurcharge).toBeCloseTo(rope * 0.2, -2);
    expect(steep.total).toBeGreaterThan(gentle.total);
    const quote = gameOn(rampTerrain(0.8)).quote({ type: 'buildLift', liftType: 'chair4', bottom, top });
    expect(quote.ok).toBe(true);
    expect(quote.costNote).toContain('Steilheit +');
    // Der Schlepplift zahlt keinen Steilheitsaufschlag.
    expect(liftCostDetails(rampTerrain(0.75), { type: 'drag', bottom, top }).steepSurcharge).toBe(0);
  });

  it('Fixture-Lift über den Knick Tal → Hang: wenige niedrige Stützen (Seil höchstens 15 m), kein Zuschlag', () => {
    const game = resortGame();
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    const path = liftRidePath(game.terrain, lift);
    expect(path.supports.length).toBeGreaterThan(0);
    for (const support of path.supports) expect(support.height).toBeLessThanOrEqual(SUPPORT_MAX_HEIGHT + 1e-9);
    const straight = Math.hypot(lift.top.x - lift.bottom.x, lift.top.z - lift.bottom.z, game.terrain.heightAt(lift.top.x, lift.top.z) - game.terrain.heightAt(lift.bottom.x, lift.bottom.z));
    expect(path.length).toBeGreaterThanOrEqual(straight - 1e-6);
    const details = liftCostDetails(game.terrain, lift);
    expect(details.supportSurcharge).toBe(0);
    expect(details.steepSurcharge).toBe(0);
    expect(details.total).toBe(Math.round(100_000 + 350 * path.length));
  });

  it('Stationen stehen nie auf Fels, die Trasse darf Fels überqueren', () => {
    // Fels im Mittelstück (z zwischen -100 und 100), Stationen auf Alm
    const rockMiddle = (_x: number, z: number): Zone => (z < 100 && z > -100 ? 'highAlpine' : 'meadow');
    const terrain = makeHill((_x, z) => 0.5 * (200 - z) - 100, rockMiddle);
    const game = gameOn(terrain);
    expect(game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 250 }, top: { x: 0, z: -250 } }).ok).toBe(true);
    // Bergstation auf Fels
    const onRock = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 250 }, top: { x: 0, z: -50 } });
    expect(onRock.ok).toBe(false);
    expect(onRock.reason).toBe('Station auf Fels');
    // Talstation auf Fels
    expect(game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 50 }, top: { x: 0, z: -250 } }).reason).toBe('Station auf Fels');
  });
});

describe('Anhöhe überqueren', () => {
  /** Gelände steigt mit 35 % und trägt bei z = 0 eine Kuppe der Höhe `hump` (Breite ~ 150 m). */
  const humpTerrain = (hump: number, width = 150): Terrain =>
    makeHill((_x, z) => 0.35 * (400 - z) + hump * Math.exp(-((z / width) ** 2)));
  const bottom = { x: 0, z: 400 };
  const top = { x: 0, z: -500 };

  /** Alle Eigenschaften der Seilführung nach den Regeln. */
  function expectValidCable(terrain: Terrain): ReturnType<typeof liftRidePath> {
    const path = liftRidePath(terrain, { type: 'chair4', bottom, top });
    const clearance = LIFT_LINE_SPECS.chair4.clearance;
    // Inzwischen liegt das Seil in den Stationen waagerecht bis zum Aus-/Einfahrtspunkt; geprüft wird die freie Strecke
    // dazwischen. Am Gebäude (halbe Stationslänge um den Ausfahrtspunkt) ist die verlangte Luft auf 1 m entlastet.
    const [exit, entry] = path.stationExits;
    if (exit === undefined || entry === undefined) throw new Error('Ausfahrtspunkte fehlen');
    const exitPoint = path.points[exit];
    const entryPoint = path.points[entry];
    if (!exitPoint || !entryPoint) throw new Error('Ausfahrtspunkte fehlen');
    const half = STATION_LENGTH.chair4 / 2;
    // Inzwischen steigt das Seil hinter der Hallenstirn zur Anstiegsstütze an (Luft dort mindestens wie am Ausfahrtspunkt);
    // die Planung mit voller Luft und Entlastung läuft zwischen den Anstiegsstützen.
    expect(path.riseSupports).toEqual([exit + 1, entry - 1]);
    const riseOut = path.points[exit + 1];
    const riseIn = path.points[entry - 1];
    if (!riseOut || !riseIn) throw new Error('Anstiegsstützen fehlen');
    // Seil bleibt überall frei vom Gelände (dichte Stichprobe, feiner als die Planung)
    for (let i = exit + 1; i <= entry; i++) {
      const a = path.points[i - 1];
      const b = path.points[i];
      if (!a || !b) continue;
      const rising = i === exit + 1 ? exitPoint : i === entry ? entryPoint : null;
      const keep = rising ? Math.min(LIFT_LINE_SPECS.chair4.stationHeight, rising.y - terrain.heightAt(rising.x, rising.z)) : 0;
      for (let t = 0; t <= 1; t += 0.02) {
        const y = a.y + (b.y - a.y) * t;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const near = Math.min(Math.hypot(x - riseOut.x, z - riseOut.z), Math.hypot(x - riseIn.x, z - riseIn.z));
        const required = rising ? keep : near < half ? 1 : clearance;
        expect(terrain.heightAt(x, z)).toBeLessThanOrEqual(y - required + 1e-6);
      }
    }
    // Stützenhöhe, Abstände und Gegenneigung
    const chain = [exitPoint, ...path.supports.map((s) => ({ x: s.x, y: s.cableY, z: s.z })), entryPoint];
    for (const support of path.supports) expect(support.height).toBeLessThanOrEqual(SUPPORT_MAX_HEIGHT + 1e-9);
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1];
      const b = chain[i];
      if (!a || !b) continue;
      const run = Math.hypot(b.x - a.x, b.z - a.z);
      expect(run).toBeLessThanOrEqual(SUPPORT_MAX_SPACING + 1e-6);
      const tall = (path.supports[i - 1]?.height ?? 0) > SUPPORT_TALL_HEIGHT || (path.supports[i - 2]?.height ?? 0) > SUPPORT_TALL_HEIGHT;
      if (tall) expect(run).toBeLessThanOrEqual(SUPPORT_TALL_SPACING + 1e-6);
      expect((a.y - b.y) / run).toBeLessThanOrEqual(CABLE_MAX_DESCENT_SLOPE + 1e-9);
    }
    return path;
  }

  it('eine Trasse über eine Kuppe bekommt Stützen und bleibt vom Gelände frei', () => {
    const terrain = humpTerrain(40);
    // Die Kuppe ist das Hindernis: Das gerade Seil zwischen den Ausfahrtspunkten verletzt die Mindestluft am stärksten
    // an der Kuppe (z ≈ 0). (Inzwischen bekommt auch der Hang ohne Kuppe Stützen: das Seil verlässt die Talstation
    // waagerecht und liegt bei 35 % Steigung an der Hallenstirn nur 3,5 m über dem Gelände.)
    const straight = liftRidePath(humpTerrain(0), { type: 'chair4', bottom, top });
    const from = straight.points[straight.stationExits[0] ?? 0];
    const to = straight.points[straight.stationExits[1] ?? 0];
    if (!from || !to) throw new Error('Ausfahrtspunkte fehlen');
    const worst = cableViolation(terrain, from, to, LIFT_LINE_SPECS.chair4.clearance);
    expect(worst).not.toBeNull();
    expect(Math.abs(from.z - (worst ?? 0))).toBeLessThan(150);
    const game = gameOn(terrain);
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom, top });
    expect(quote.ok).toBe(true);
    const path = expectValidCable(terrain);
    expect(path.supports.length).toBeGreaterThan(0);
    // Das Seil ist länger als die gerade Linie, die Fahrlinie hat die Stützen als Punkte
    expect(path.points).toHaveLength(path.supports.length + 4);
    expect(path.stationProgress).toEqual([0, 1]);
  });

  it('der Stützenzuschlag richtet sich nach der Stützenhöhe über 15 m', () => {
    const terrain = humpTerrain(80);
    const details = liftCostDetails(terrain, { type: 'chair4', bottom, top });
    const path = expectValidCable(terrain);
    const expected = path.supports.reduce((sum, s) => sum + SUPPORT_SURCHARGE_PER_METER * Math.max(0, s.height - 15), 0);
    expect(details.supportSurcharge).toBe(Math.round(expected));
    expect(details.total).toBe(
      Math.round(
        LIFT_TYPE_SPECS.chair4.baseCost + LIFT_TYPE_SPECS.chair4.costPerMeter * path.length * (1 + Math.max(0, details.trackSlope - 0.6)) + expected,
      ),
    );
  });

  it('eine höhere Kuppe kostet mehr Stützenzuschlag', () => {
    const low = liftCostDetails(humpTerrain(30), { type: 'chair4', bottom, top });
    const high = liftCostDetails(humpTerrain(110), { type: 'chair4', bottom, top });
    expect(high.supportSurcharge).toBeGreaterThanOrEqual(low.supportSurcharge);
    expect(high.total).toBeGreaterThan(low.total);
  });

  it('zu steile Gegenneigung hinter der Kuppe: das Seil schmiegt sich ans Gelände, der Bau bleibt möglich', () => {
    // Bergstation deutlich tiefer als die Kuppe: das Seil müsste hinter der Kuppe mit über 20 % fallen.
    const terrain = makeHill((_x, z) => 0.1 * (400 - z) + 200 * Math.exp(-((z / 300) ** 2)));
    const line = { type: 'chair4' as const, bottom: { x: 0, z: 400 }, top: { x: 0, z: -300 } };
    expect(gameOn(terrain).quote({ type: 'buildLift', liftType: 'chair4', bottom: line.bottom, top: line.top }).ok).toBe(true);
    const path = liftRidePath(terrain, line);
    expect(path.supports.length).toBeGreaterThan(0);
    for (const support of path.supports) expect(support.height).toBeLessThanOrEqual(SUPPORT_MAX_HEIGHT + 1e-9);
  });

  it('die Höchsthöhe der Stützen gilt je Lifttyp: Sessel 15 m, Gondel 20 m', () => {
    expect(SUPPORT_MAX_HEIGHT).toBe(15);
    expect(LIFT_LINE_SPECS.chair6.maxSupportHeight).toBe(15);
    expect(LIFT_LINE_SPECS.gondola.maxSupportHeight).toBe(20);
    // Tiefer Einschnitt: auch hier bleiben alle Stützen unter der Höchsthöhe, das Seil folgt dem Gelände.
    const terrain = makeHill((_x, z) => 0.35 * (400 - z) + 90 * Math.exp(-((z / 60) ** 2)));
    for (const type of ['chair4', 'chair8', 'gondola'] as const) {
      const path = liftRidePath(terrain, { type, bottom, top });
        for (const support of path.supports) expect(support.height).toBeLessThanOrEqual(LIFT_LINE_SPECS[type].maxSupportHeight + 1e-9);
    }
  });

  it('das Seil hängt auch zwischen den Stützen nicht höher als die Höchsthöhe (Mulde): nur dieser Abschnitt bekommt mehr Stützen', () => {
    // Gleichmäßiger Hang mit einer 60 m tiefen Mulde in der Mitte: das gerade Seil wäre frei, hinge dort aber zu hoch.
    const terrain = makeHill((_x, z) => 0.35 * (400 - z) - 60 * Math.exp(-((z / 80) ** 2)));
    for (const type of ['chair4', 'gondola'] as const) {
      const max = LIFT_LINE_SPECS[type].maxSupportHeight;
      const path = liftRidePath(terrain, { type, bottom, top });
      expect(path.supports.length).toBeGreaterThan(0);
      for (let i = 1; i < path.points.length; i++) {
        const a = path.points[i - 1]!;
        const b = path.points[i]!;
        for (let t = 0.1; t < 1; t += 0.1) {
          const x = a.x + (b.x - a.x) * t;
          const z = a.z + (b.z - a.z) * t;
          expect(a.y + (b.y - a.y) * t - terrain.heightAt(x, z)).toBeLessThanOrEqual(max + 1.5);
        }
      }
      // Weit weg von der Mulde (oberes Viertel des Hangs) bleibt der Abstand der Stützen groß.
      const upper = path.supports.filter((s) => s.z < -200);
      expect(upper.length).toBeLessThanOrEqual(3);
    }
  });

  it('die Seilführung ist deterministisch und übersteht Speichern und Laden (Stützen aus Gelände und Stationen)', () => {
    const terrain = humpTerrain(60);
    const game = gameOn(terrain);
    expect(game.execute({ type: 'buildLift', liftType: 'chair4', bottom, top }).ok).toBe(true);
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Lift fehlt');
    const first = liftRidePath(terrain, lift);
    expect(liftRidePath(terrain, lift)).toEqual(first);
    const restored = JSON.parse(JSON.stringify(game.state)) as typeof game.state;
    const again = liftRidePath(terrain, restored.lifts[0] ?? lift);
    expect(again).toEqual(first);
    expect(first.supports.length).toBeGreaterThan(0);
  });

  it('Gondel mit Mittelstation: jeder Abschnitt wird einzeln geführt, die Mittelstation bleibt Station', () => {
    const terrain = humpTerrain(50);
    const middle = { x: 0, z: -50 };
    const path = liftRidePath(terrain, { type: 'gondola', bottom, middle, top });
    expect(path.stationProgress).toHaveLength(3);
  });
});

describe('Pisten und Fels', () => {
  it('Pisten queren keinen Fels', () => {
    const rockBand = (_x: number, z: number): Zone => (z < -100 && z > -140 ? 'highAlpine' : 'meadow');
    const terrain = makeHill((_x, z) => 0.3 * (400 - z), rockBand);
    const quote = evaluatePiste(terrain, [], [{ x: 0, z: -300 }, { x: 0, z: 100 }]);
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Piste quert Fels');
  });

  it('es gibt keinen Höchstwinkel zur Falllinie: auch fast quer zum Hang ist erlaubt', () => {
    const terrain = makeHill((_x, z) => 0.3 * (400 - z));
    const rad = (80 * Math.PI) / 180;
    const sideways = evaluatePiste(terrain, [], [{ x: 0, z: -300 }, { x: 600 * Math.sin(rad), z: -300 + 600 * Math.cos(rad) }]);
    expect(sideways.reason ?? '').not.toContain('zu quer');
  });
});

describe('Ausbau: Trasse des Ziel-Typs und Kosten mit Mittelstation', () => {
  it('der Ausbau lehnt ab, wenn die Trasse für den Ziel-Typ zu steil wäre (künstlich enger Grenzwert)', () => {
    const game = resortGame();
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    expect(game.quote({ type: 'upgradeLift', liftId: lift.id, toType: 'chair6' }).ok).toBe(true);
    const spec = LIFT_TYPE_SPECS.chair6;
    const original = spec.maxTrackSlope;
    // Der Grenzwert ist heute für alle Sessel gleich (90 %); hier künstlich unter die Steigung der Fixture-Trasse gesetzt.
    (spec as { maxTrackSlope: number }).maxTrackSlope = 0.01;
    try {
      const quote = game.quote({ type: 'upgradeLift', liftId: lift.id, toType: 'chair6' });
      expect(quote.ok).toBe(false);
      expect(quote.reason).toContain('zu steil');
      // Der Neubau auf derselben Strecke lehnt aus demselben Grund ab.
      expect(evaluateLift(game.terrain, [], { type: 'chair6', bottom: lift.bottom, top: lift.top }).reason).toBe(quote.reason);
    } finally {
      (spec as { maxTrackSlope: number }).maxTrackSlope = original;
    }
    expect(game.quote({ type: 'upgradeLift', liftId: lift.id, toType: 'chair6' }).ok).toBe(true);
  });

  it('die Ausbaukosten rechnen die Mittelstation mit (wie Wert und Erstattung)', () => {
    const game = resortGame();
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    const mid = { x: (lift.bottom.x + lift.top.x) / 2, z: (lift.bottom.z + lift.top.z) / 2 };
    const withMiddle: Lift = { ...lift, middle: mid };
    const target = liftCost(game.terrain, { bottom: lift.bottom, top: lift.top, middle: mid, type: 'chair6' });
    const old = liftCost(game.terrain, { bottom: lift.bottom, top: lift.top, middle: mid, type: lift.type });
    const expected = Math.min(target, Math.max(0, Math.round(UPGRADE_COST_RATE * target - UPGRADE_TRADE_IN_RATE * old)));
    expect(liftUpgradeCost(game.terrain, withMiddle, 'chair6')).toBe(expected);
  });
});
