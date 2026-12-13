// Testlücken der Bauregeln: Ausbau des Parkplatzes über das Kommando, Mittelstation (Land, Gelände, Abstand),
// Hütte an der Reichweitengrenze (60 m) und Einzelheiten, die bisher nur indirekt geprüft waren.
import { describe, expect, it } from 'vitest';
import { BUILDING_CLEARANCE } from '../core/building-rules';
import { createLand, LAND_NOT_OWNED } from '../core/land';
import { createParking, PARKING_UPGRADE_COST, PARKING_UPGRADE_STEP, PARKING_START_CAPACITY, PARKING_MAX_CAPACITY } from '../core/parking';
import type { Garage, Hut, Lift, Piste, Vec2 } from '../core/state';
import { createFixtureGame, createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createEconomyModule } from '../economy';
import { recordEvents } from '../testing/helpers';
import { createSharedTestGame } from '../testing/test-resort';
import { evaluateGarage, GARAGE_MIN_SPACING } from './garage';
import { evaluateHut, HUT_MAX_DISTANCE } from './huts';
import { createResortModule } from './index';
import { evaluateMiddleStation, LIFT_STATION_MIN_DISTANCE, MIDDLE_STATION_COST, MIDDLE_STATION_MIN_SEGMENT } from './rules';

describe('Kommando upgradeParking', () => {
  function parkingGame() {
    const game = createFixtureGame();
    game.register(createResortModule());
    game.register(createEconomyModule());
    game.state.parking = createParking({ x: 0, z: 400 });
    game.state.economy.balance = 10 * PARKING_UPGRADE_COST;
    return game;
  }

  it('erhöht die Kapazität um eine Stufe, meldet das Ereignis und bucht den Preis', () => {
    const game = parkingGame();
    const events = recordEvents(game);
    const before = game.state.economy.balance;
    expect(game.quote({ type: 'upgradeParking' })).toEqual({ ok: true, cost: PARKING_UPGRADE_COST });
    expect(game.execute({ type: 'upgradeParking' }).ok).toBe(true);
    expect(game.state.parking?.capacity).toBe(PARKING_START_CAPACITY + PARKING_UPGRADE_STEP);
    expect(events.filter((e) => e.type === 'parkingUpgraded')).toEqual([
      { type: 'parkingUpgraded', capacity: PARKING_START_CAPACITY + PARKING_UPGRADE_STEP, cost: PARKING_UPGRADE_COST },
    ]);
    expect(game.state.economy.balance).toBe(before - PARKING_UPGRADE_COST);
  });

  it('ohne genug Geld, ohne Parkplatz und beim Maximum wird abgelehnt, ohne etwas zu ändern', () => {
    const poor = parkingGame();
    poor.state.economy.balance = PARKING_UPGRADE_COST - 1;
    expect(poor.execute({ type: 'upgradeParking' }).ok).toBe(false);
    expect(poor.state.parking?.capacity).toBe(PARKING_START_CAPACITY);
    expect(poor.state.economy.balance).toBe(PARKING_UPGRADE_COST - 1);

    const none = parkingGame();
    delete none.state.parking;
    expect(none.execute({ type: 'upgradeParking' }).ok).toBe(false);

    const maxed = parkingGame();
    if (maxed.state.parking) maxed.state.parking.capacity = PARKING_MAX_CAPACITY;
    const before = maxed.state.economy.balance;
    expect(maxed.execute({ type: 'upgradeParking' }).ok).toBe(false);
    expect(maxed.state.parking?.capacity).toBe(PARKING_MAX_CAPACITY);
    expect(maxed.state.economy.balance).toBe(before);
  });
});

describe('Mittelstation: Vorschau-Prüfung (evaluateMiddleStation)', () => {
  const terrain = createFixtureTerrain();
  const lifts: Lift[] = createFixtureState().lifts;
  const bottom: Vec2 = { x: -200, z: 250 };
  const middle = (z: number, x = -200): Vec2 => ({ x, z });

  it('ein freier Punkt am Hang ist erlaubt und kostet MIDDLE_STATION_COST', () => {
    expect(evaluateMiddleStation(terrain, lifts, bottom, middle(0))).toEqual({ ok: true, cost: MIDDLE_STATION_COST });
  });

  it('Abstand zur Talstation: 99/100 m', () => {
    expect(evaluateMiddleStation(terrain, lifts, bottom, middle(bottom.z - (MIDDLE_STATION_MIN_SEGMENT - 1)))).toMatchObject({ ok: false });
    expect(evaluateMiddleStation(terrain, lifts, bottom, middle(bottom.z - MIDDLE_STATION_MIN_SEGMENT)).ok).toBe(true);
  });

  it('Abstand zu fremden Stationen: 39/40 m (auch zur Bergstation eines anderen Lifts)', () => {
    const other = lifts[0] as Lift; // Talstation (0, 250), Bergstation (0, −150)
    const near = (d: number): Vec2 => ({ x: other.top.x - d, z: other.top.z });
    expect(evaluateMiddleStation(terrain, lifts, bottom, near(LIFT_STATION_MIN_DISTANCE - 1))).toMatchObject({ ok: false, reason: 'Zu nah an einer anderen Station' });
    expect(evaluateMiddleStation(terrain, lifts, bottom, near(LIFT_STATION_MIN_DISTANCE)).ok).toBe(true);
  });

  it('Land: auf nicht gekauftem Land abgelehnt, nach dem Kauf erlaubt; ohne Land-Angabe keine Prüfung', () => {
    const open = { ...terrain, contains: () => true, isBuildable: () => true, slopeAt: () => 0.3, heightAt: (_x: number, z: number) => -z * 0.3 };
    const foreign = middle(-500, -2500); // Spalte 0, Reihe 1 (z −1000 bis 0)
    const land = createLand();
    expect(evaluateMiddleStation(open, lifts, bottom, foreign, land)).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
    expect(evaluateMiddleStation(open, lifts, bottom, foreign).ok).toBe(true);
    land.blocks.push('0,1');
    expect(evaluateMiddleStation(open, lifts, bottom, foreign, land).ok).toBe(true);
  });

  it('Gelände: Fels, nicht baubar, zu steil, außerhalb der Karte', () => {
    const base = { ...terrain, contains: () => true, isBuildable: () => true, slopeAt: () => 0.3, heightAt: (_x: number, z: number) => -z * 0.3, zoneAt: () => 'meadow' as const };
    expect(evaluateMiddleStation(base, lifts, bottom, middle(0)).ok).toBe(true);
    expect(evaluateMiddleStation({ ...base, zoneAt: () => 'highAlpine' as const }, lifts, bottom, middle(0))).toMatchObject({ reason: 'Station auf Fels' });
    expect(evaluateMiddleStation({ ...base, isBuildable: () => false }, lifts, bottom, middle(0))).toMatchObject({ reason: 'Hier kann nicht gebaut werden' });
    expect(evaluateMiddleStation({ ...base, slopeAt: () => 0.61 }, lifts, bottom, middle(0))).toMatchObject({ reason: 'Station zu steil' });
    expect(evaluateMiddleStation({ ...base, contains: () => false }, lifts, bottom, middle(0))).toMatchObject({ reason: 'Außerhalb der Karte' });
  });
});

describe('Hütte: Reichweite zur Piste (HUT_MAX_DISTANCE)', () => {
  const terrain = createFixtureTerrain();
  // Piste quer durch das flache Tal bei z = 300 (20 m breit): Abstand zur Mittellinie = |z − 300|.
  const piste: Piste = { ...(createFixtureState().pistes[0] as Piste), points: [{ x: -400, z: 300 }, { x: 400, z: 300 }], width: 20 };
  const world = { lifts: [], pistes: [piste], huts: [] as Hut[], garages: [], hotels: [], land: createLand() };

  it('60 m von der Mittellinie sind erlaubt, 61 m nicht', () => {
    expect(HUT_MAX_DISTANCE).toBe(60);
    expect(evaluateHut(terrain, world, { x: 0, z: 300 + HUT_MAX_DISTANCE }).ok).toBe(true);
    const far = evaluateHut(terrain, world, { x: 0, z: 300 + HUT_MAX_DISTANCE + 1 });
    expect(far.ok).toBe(false);
    expect(far.reason).toMatch(/neben Pisten/);
  });
});

describe('Gebäudeabstände: Grenzwerte von beiden Seiten', () => {
  const terrain = createFixtureTerrain();
  // Piste quer bei z = 300 (20 m breit); die Gebäude stehen 40 m daneben (Hütte: in Reichweite, Garage: über dem Pistenrand).
  const piste: Piste = { ...(createFixtureState().pistes[0] as Piste), points: [{ x: -400, z: 300 }, { x: 400, z: 300 }], width: 20 };
  const row = 340;
  const at = (x: number): Vec2 => ({ x, z: row });
  const world = (extra: { huts?: Hut[]; garages?: Garage[] }) => ({
    lifts: [],
    pistes: [piste],
    huts: extra.huts ?? [],
    garages: extra.garages ?? [],
    hotels: [],
    land: createLand(),
  });
  const hutAt = (position: Vec2): Hut => ({ ...(createFixtureState().huts[0] ?? { id: 'h', name: 'H', builtAt: 0, type: 'lodge', level: 0 }), position }) as Hut;
  const garageAt = (position: Vec2): Garage => ({ id: 'g', name: 'G', position, cats: 0, builtAt: 0 }) as Garage;

  it('Garage neben Garage: 69 m abgelehnt, 70 m erlaubt', () => {
    const w = world({ garages: [garageAt(at(0))] });
    expect(evaluateGarage(terrain, w, at(GARAGE_MIN_SPACING - 1)).ok).toBe(false);
    expect(evaluateGarage(terrain, w, at(GARAGE_MIN_SPACING)).ok).toBe(true);
  });

  it('Garage und Hütte: knapp darunter abgelehnt, genau auf dem Tabellenwert erlaubt, in beide Richtungen gleich', () => {
    const limit = BUILDING_CLEARANCE['garage|hut'];
    expect(limit).toBe(30);
    // neue Garage neben bestehender Hütte
    const withHut = world({ huts: [hutAt(at(0))] });
    expect(evaluateGarage(terrain, withHut, at(limit - 1)).ok).toBe(false);
    expect(evaluateGarage(terrain, withHut, at(limit)).ok).toBe(true);
    // neue Hütte neben bestehender Garage
    const withGarage = world({ garages: [garageAt(at(0))] });
    expect(evaluateHut(terrain, withGarage, at(limit - 1)).ok).toBe(false);
    expect(evaluateHut(terrain, withGarage, at(limit)).ok).toBe(true);
  });

  it('Hütte neben Hütte: knapp darunter abgelehnt, auf dem Tabellenwert erlaubt', () => {
    const limit = BUILDING_CLEARANCE['hut|hut'];
    const w = world({ huts: [hutAt(at(0))] });
    expect(evaluateHut(terrain, w, at(limit - 1)).ok).toBe(false);
    expect(evaluateHut(terrain, w, at(limit)).ok).toBe(true);
  });
});

describe('Gelände formen am Rand des gekauften Landes', () => {
  it('ein Pinsel, der teils auf eigenem, teils auf fremdem Land liegt, wird abgelehnt; ganz auf eigenem Land geht er', () => {
    const { game } = createSharedTestGame();
    // Grundkarte endet bei x = −2000: ein Pinsel mit Radius 40 um x = −2000 reicht ins fremde Land.
    expect(game.quote({ type: 'terraform', mode: 'raise', points: [{ x: -2000, z: 1500 }], radius: 40 })).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
    expect(game.quote({ type: 'terraform', mode: 'raise', points: [{ x: -1900, z: 1500 }], radius: 40 }).reason).not.toBe(LAND_NOT_OWNED);
  });
});
