// Grenzwerte der Gebäudeabstände von beiden Seiten und Landprüfung in den Bauregeln selbst.
import { describe, expect, it } from 'vitest';
import { BUILDING_CLEARANCE, PARKING_CLEARANCE } from '../core/building-rules';
import { distanceToParking, createParking, parkingBounds } from '../core/parking';
import { createLand, LAND_NOT_OWNED, ownsPoint } from '../core/land';
import { evaluateHotel, villageZone, VILLAGE_MARGIN } from '../core/hotel';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { Garage, Hotel, Hut, Lift, Piste, Vec2 } from '../core/state';
import { createSharedTestGame } from '../testing/test-resort';
import { evaluateGarage } from './garage';
import { evaluateHut } from './huts';
import { evaluateLift } from './rules';

// Flaches Tal der Fixture-Karte (z ≥ 200, bebaubar bis x = 400): Abstände lassen sich ohne Gelände-Einfluss messen.
const terrain = createFixtureTerrain();
const fixture = createFixtureState();
const FIXTURE_LIFT: Lift = fixture.lifts[0] as Lift;
const FIXTURE_PISTE: Piste = fixture.pistes[0] as Piste;

const hut = (position: Vec2): Hut => ({ id: 'h', type: 'lodge', level: 1, name: 'H', position, builtAt: 0 }) as Hut;
const garage = (position: Vec2): Garage => ({ id: 'g', name: 'G', position, cats: 0, builtAt: 0 }) as Garage;
const hotel = (position: Vec2): Hotel => ({ id: 'ho', name: 'Ho', position, beds: 150, builtAt: 0 }) as Hotel;
/** Lift mit einer Talstation bei `bottom` und weit entfernter Bergstation. */
const lift = (bottom: Vec2): Lift => ({ ...FIXTURE_LIFT, bottom, top: { x: bottom.x, z: -150 } });
/** Piste quer durch das Tal bei z = 300 (20 m breit): Anker für die Hütte (höchstens 60 m Abstand zur Mittellinie). */
const VALLEY_PISTE: Piste = { ...FIXTURE_PISTE, points: [{ x: -400, z: 300 }, { x: 400, z: 300 }], width: 20 };

interface World {
  lifts: Lift[];
  pistes: Piste[];
  huts: Hut[];
  garages: Garage[];
  hotels: Hotel[];
  parking: ReturnType<typeof createParking> | undefined;
  land: ReturnType<typeof createLand>;
}

function world(extra: Partial<World> = {}): World {
  return { lifts: [], pistes: [], huts: [], garages: [], hotels: [], parking: undefined, land: createLand(), ...extra };
}

/** Kandidat der Hütte/Garage: 40 m neben der Talpiste; das Gegenüber steht `d` Meter daneben (in x). */
const SPOT: Vec2 = { x: 0, z: 340 };
const at = (d: number): Vec2 => ({ x: SPOT.x - d, z: SPOT.z });
const piste = (): Piste[] => [VALLEY_PISTE];
// Grenzwerte aus der Tabelle (Maßstab Welle C1): knapp darunter abgelehnt, genau darauf erlaubt.
const GH = BUILDING_CLEARANCE['garage|hut'];
const HH = BUILDING_CLEARANCE['hut|hut'];
const GG = BUILDING_CLEARANCE['garage|garage'];
const HOH = BUILDING_CLEARANCE['hotel|hut'];
const GOH = BUILDING_CLEARANCE['garage|hotel'];
const OS = BUILDING_CLEARANCE['hotel|station'];
const HS = BUILDING_CLEARANCE['hut|station'];
const GS = BUILDING_CLEARANCE['garage|station'];

describe('Gebäudeabstände: Grenzwerte, neu gegen bestehend', () => {
  it('Hütte gegen Garage (Tabelle)', () => {
    expect(evaluateHut(terrain, world({ pistes: piste(), garages: [garage(at(GH - 1))] }), SPOT)).toMatchObject({ ok: false, reason: 'Zu nah an einer Garage' });
    expect(evaluateHut(terrain, world({ pistes: piste(), garages: [garage(at(GH))] }), SPOT).ok).toBe(true);
  });

  it('Garage gegen Hütte (Tabelle) (Gegenrichtung)', () => {
    expect(evaluateGarage(terrain, world({ pistes: piste(), huts: [hut(at(GH - 1))] }), SPOT)).toMatchObject({ ok: false, reason: 'Zu nah an einer Hütte' });
    expect(evaluateGarage(terrain, world({ pistes: piste(), huts: [hut(at(GH))] }), SPOT).ok).toBe(true);
  });

  it('Hütte gegen Hütte und Garage gegen Garage (Tabelle)', () => {
    expect(evaluateHut(terrain, world({ pistes: piste(), huts: [hut(at(HH - 1))] }), SPOT)).toMatchObject({ ok: false, reason: 'Zu nah an einer anderen Hütte' });
    expect(evaluateHut(terrain, world({ pistes: piste(), huts: [hut(at(HH))] }), SPOT).ok).toBe(true);
    expect(evaluateGarage(terrain, world({ pistes: piste(), garages: [garage(at(GG - 1))] }), SPOT)).toMatchObject({ ok: false, reason: 'Zu nah an einer anderen Garage' });
    expect(evaluateGarage(terrain, world({ pistes: piste(), garages: [garage(at(GG))] }), SPOT).ok).toBe(true);
  });

  it('Hütte und Garage gegen Hotel (Tabelle)', () => {
    expect(evaluateHut(terrain, world({ pistes: piste(), hotels: [hotel(at(HOH - 1))] }), SPOT)).toMatchObject({ ok: false, reason: 'Zu nah an einem Hotel' });
    expect(evaluateHut(terrain, world({ pistes: piste(), hotels: [hotel(at(HOH))] }), SPOT).ok).toBe(true);
    expect(evaluateGarage(terrain, world({ pistes: piste(), hotels: [hotel(at(GOH - 1))] }), SPOT)).toMatchObject({ ok: false, reason: 'Zu nah an einem Hotel' });
    expect(evaluateGarage(terrain, world({ pistes: piste(), hotels: [hotel(at(GOH))] }), SPOT).ok).toBe(true);
  });

  it('Hütte gegen Station (Tabelle), Garage gegen Station (Tabelle)', () => {
    const station = (d: number): Lift[] => [lift({ x: SPOT.x - d, z: SPOT.z })];
    expect(evaluateHut(terrain, world({ lifts: station(HS - 1) }), SPOT)).toMatchObject({ ok: false, reason: 'Zu nah an einer Station' });
    expect(evaluateHut(terrain, world({ lifts: station(HS) }), SPOT).ok).toBe(true);
    expect(evaluateGarage(terrain, world({ lifts: station(GS - 1) }), SPOT)).toMatchObject({ ok: false, reason: 'Zu nah an einer Station' });
    expect(evaluateGarage(terrain, world({ lifts: station(GS) }), SPOT).ok).toBe(true);
  });

  it('Hütte gegen Parkplatz (Tabelle), Garage gegen Parkplatz (Tabelle)', () => {
    const parking = createParking({ x: 300, z: 300 });
    const edge = parkingBounds(parking);
    const z = (edge.z0 + edge.z1) / 2;
    const spot = (d: number): Vec2 => ({ x: edge.x0 - d, z });
    expect(distanceToParking(parking, spot(PARKING_CLEARANCE.hut))).toBeCloseTo(PARKING_CLEARANCE.hut);
    // Anker für die Hütte: eine Station 40 m seitlich (weit genug weg, höchstens 60 m).
    const anchor = (p: Vec2): Lift[] => [lift({ x: p.x, z: p.z + 40 })];
    expect(evaluateHut(terrain, world({ parking, lifts: anchor(spot(PARKING_CLEARANCE.hut - 1)) }), spot(PARKING_CLEARANCE.hut - 1))).toMatchObject({ ok: false, reason: 'Nicht auf dem Parkplatz' });
    expect(evaluateHut(terrain, world({ parking, lifts: anchor(spot(PARKING_CLEARANCE.hut)) }), spot(PARKING_CLEARANCE.hut)).ok).toBe(true);
    expect(evaluateGarage(terrain, world({ parking }), spot(PARKING_CLEARANCE.garage - 1))).toMatchObject({ ok: false, reason: 'Zu nah am Parkplatz' });
    expect(evaluateGarage(terrain, world({ parking }), spot(PARKING_CLEARANCE.garage)).ok).toBe(true);
  });

  it('Hotel gegen Hütte, Garage (Tabelle) und gegen Station (Tabelle)', () => {
    const parking = createParking({ x: 400, z: 300 });
    const spot: Vec2 = { x: -100, z: 300 };
    const side = (d: number): Vec2 => ({ x: spot.x + d, z: spot.z });
    const base = (extra: Partial<World>): World => world({ parking, ...extra });
    expect(evaluateHotel(terrain, base({}), spot).ok).toBe(true);
    expect(evaluateHotel(terrain, base({ huts: [hut(side(HOH - 1))] }), spot)).toMatchObject({ ok: false, reason: 'Zu nah an einer Hütte' });
    expect(evaluateHotel(terrain, base({ huts: [hut(side(HOH))] }), spot).ok).toBe(true);
    expect(evaluateHotel(terrain, base({ garages: [garage(side(GOH - 1))] }), spot)).toMatchObject({ ok: false, reason: 'Zu nah an einer Garage' });
    expect(evaluateHotel(terrain, base({ garages: [garage(side(GOH))] }), spot).ok).toBe(true);
    expect(evaluateHotel(terrain, base({ lifts: [lift(side(OS - 1))] }), spot)).toMatchObject({ ok: false, reason: 'Zu nah an einer Station' });
    expect(evaluateHotel(terrain, base({ lifts: [lift(side(OS))] }), spot).ok).toBe(true);
  });
});

describe('Gebäudeabstände: Grenzwerte, Station neu gegen bestehendes Gebäude', () => {
  const request = { type: 'chair4' as const, bottom: { x: 0, z: 250 }, top: { x: 0, z: -150 } };
  const near = (d: number): Vec2 => ({ x: d, z: 250 });
  const quote = (buildings: Parameters<typeof evaluateLift>[3]): ReturnType<typeof evaluateLift> => evaluateLift(terrain, [], request, buildings);

  it('Station gegen Hütte, Garage, Hotel (Tabelle)', () => {
    expect(quote({ huts: [hut(near(HS - 1))] })).toMatchObject({ ok: false, reason: 'Zu nah an einer Hütte' });
    expect(quote({ huts: [hut(near(HS))] }).ok).toBe(true);
    expect(quote({ garages: [garage(near(GS - 1))] })).toMatchObject({ ok: false, reason: 'Zu nah an einer Garage' });
    expect(quote({ garages: [garage(near(GS))] }).ok).toBe(true);
    expect(quote({ hotels: [hotel(near(OS - 1))] })).toMatchObject({ ok: false, reason: 'Zu nah an einem Hotel' });
    expect(quote({ hotels: [hotel(near(OS))] }).ok).toBe(true);
  });
});

describe('Landbesitz in den Bauregeln selbst', () => {
  // Gelände, das überall „gehört zur Karte“ und bebaubar ist: nur der Landbesitz entscheidet.
  const open = { ...terrain, contains: () => true, isBuildable: () => true };
  const foreign: Vec2 = { x: -2500, z: 1500 };

  it('evaluateHut, evaluateGarage und evaluateHotel lehnen fremdes Land ab', () => {
    const parking = createParking({ x: 400, z: 300 });
    expect(evaluateHut(open, world(), foreign)).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
    expect(evaluateGarage(open, world(), foreign)).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
    expect(evaluateHotel(open, world({ parking }), foreign)).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
  });

  it('nach dem Kauf des Blocks gilt die Landregel nicht mehr', () => {
    const land = createLand();
    land.blocks.push('0,3');
    expect(ownsPoint(land, foreign.x, foreign.z)).toBe(true);
    expect(evaluateHut(open, world({ land }), foreign).reason).not.toBe(LAND_NOT_OWNED);
    expect(evaluateGarage(open, world({ land }), foreign).reason).not.toBe(LAND_NOT_OWNED);
  });

  it('die Dorfzone des echten Spiels liegt vollständig auf der Grundkarte (die Hotel-Landprüfung ändert nichts)', () => {
    const { game } = createSharedTestGame();
    const parking = game.state.parking;
    if (!parking) throw new Error('Parkplatz fehlt');
    const zone = villageZone(parking.position);
    for (const x of [zone.x0 + VILLAGE_MARGIN, zone.x1 - VILLAGE_MARGIN]) {
      for (const z of [zone.z0 + VILLAGE_MARGIN, zone.z1 - VILLAGE_MARGIN]) {
        expect(ownsPoint(game.state.land, x, z)).toBe(true);
      }
    }
  });
});
