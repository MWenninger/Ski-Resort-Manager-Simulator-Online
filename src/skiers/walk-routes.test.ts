import { describe, expect, it } from 'vitest';
import { hotelDoor } from '../core/hotel';
import type { Hotel, Hut, Lift, ParkingLot, Piste } from '../core/state';
import { FLOW_WALK_SPEED, walkAlong } from './display-flow';
import { hutDoor } from '../core/huts';
import { hutDoorRoute, walkAnchors, walkRouteFor, WALK_ANCHOR_RADIUS } from './walk-routes';

const parking: ParkingLot = { position: { x: 0, z: 1000 }, capacity: 100 };
const lift = { id: 'lift-1', bottom: { x: 100, z: 250 }, top: { x: 100, z: -150 } } as unknown as Lift;
const piste = { id: 'piste-1', points: [{ x: 100, z: -140 }, { x: 120, z: 200 }] } as unknown as Piste;
const world = { parking, pistes: [piste], lifts: [lift], huts: [] as Hut[] };

describe('Wege der Fußgänger', () => {
  it('Ausgangspunkte: Parkplatz, Pistenende, Bergstation', () => {
    expect(walkAnchors(world)).toEqual([parking.position, { x: 120, z: 200 }, lift.top]);
  });

  it('Hotels: der Eingang (nicht die Mitte) ist Ausgangspunkt, in der Reihenfolge Parkplatz, Hotels, Pistenenden, Bergstationen, Hütten', () => {
    const hotel: Hotel = { id: 'hotel-1', name: 'Hotel 1', position: { x: -300, z: 900 }, rotation: Math.PI / 2, beds: 150, builtAt: 0 };
    const hut = { id: 'hut-1', position: { x: 50, z: -60 } } as unknown as Hut;
    const anchors = walkAnchors({ ...world, hotels: [hotel], huts: [hut] });
    expect(anchors).toEqual([parking.position, hotelDoor(hotel), { x: 120, z: 200 }, lift.top, hut.position]);
    // gedreht um 90°: der Eingang liegt seitlich (+x) der Mitte, nicht auf ihr
    expect(hotelDoor(hotel).x).toBeGreaterThan(hotel.position.x);
    expect(hotelDoor(hotel).z).toBeCloseTo(hotel.position.z, 6);
  });

  it('Hotelgast geht vom Hoteleingang zur Talstation: gerader Weg ab dem Eingang, nicht vom Parkplatz', () => {
    const hotel: Hotel = { id: 'hotel-1', name: 'Hotel 1', position: { x: 60, z: 280 }, beds: 150, builtAt: 0 };
    const door = hotelDoor(hotel);
    const route = walkRouteFor(walkAnchors({ ...world, hotels: [hotel] }), { x: door.x + 2, z: door.z + 1 }, lift.bottom);
    expect(route?.points).toEqual([door, lift.bottom]);
    expect(route?.key).toBe(`${Math.round(door.x)},${Math.round(door.z)}>100,250`);
  });

  it('Anker ohne `hotels` im Zustand (Alt-Welt) werden ohne Hoteleingänge gebildet', () => {
    expect(walkAnchors({ ...world, hotels: undefined })).toEqual(walkAnchors(world));
  });

  it('vom Parkplatz zur Talstation: gerader Weg', () => {
    const route = walkRouteFor(walkAnchors(world), { x: 20, z: 900 }, lift.bottom);
    expect(route?.key).toBe('0,1000>100,250');
    expect(route?.points).toEqual([parking.position, lift.bottom]);
  });

  it('vom Pistenende zur Talstation: gerader Weg, gleicher Schlüssel für alle Gäste dort', () => {
    const a = walkRouteFor(walkAnchors(world), { x: 118, z: 210 }, lift.bottom);
    const b = walkRouteFor(walkAnchors(world), { x: 110, z: 230 }, lift.bottom);
    expect(a?.key).toBe(b?.key);
    expect(a?.points).toEqual([{ x: 120, z: 200 }, lift.bottom]);
  });

  it('ohne Anlage in der Nähe gibt es keinen Weg (Gast wird an seiner Position gezeigt)', () => {
    expect(walkRouteFor(walkAnchors(world), { x: 1900, z: 1900 }, lift.bottom)).toBeNull();
    expect(WALK_ANCHOR_RADIUS).toBeGreaterThan(0);
  });
});

describe('walkAlong', () => {
  it('Tempo liegt im Bereich der Gehgeschwindigkeit je Anzeige-Spielsekunde und läuft am Ende wieder an den Anfang', () => {
    const length = 500;
    const a = walkAlong('k', 10, length);
    const b = walkAlong('k', 11, length);
    const step = (b - a + length) % length;
    expect(step).toBeGreaterThanOrEqual(FLOW_WALK_SPEED[0] - 1e-6);
    expect(step).toBeLessThanOrEqual(FLOW_WALK_SPEED[1] + 1e-6);
    expect(walkAlong('k', 1e6, length)).toBeLessThan(length);
    expect(walkAlong('k', 0, 0)).toBe(0);
  });

  it('Einkehrende gehen zur Hüttentür (nicht zum Ring), nie von der Hüttenmitte aus; am Ende steigen sie auf die Veranda', () => {
    const hut = { id: 'hut-1', type: 'lodge', level: 1, position: { x: 100, z: 100 }, builtAt: 0 } as Hut;
    const anchors = walkAnchors({ ...world, huts: [hut] });
    const route = hutDoorRoute(anchors, { x: 100, z: 104 }, hut);
    expect(route).not.toBeNull();
    expect(route?.points[route.points.length - 1]).toEqual(hutDoor(hut));
    // Start nicht die Hüttenmitte (liegt hinter der Tür), sondern eine Anlage außerhalb der Hütte
    expect(route?.points[0]).not.toEqual(hut.position);
    expect(route?.floor?.at).toEqual(hut.position);
    expect(route?.floor?.rise).toBeGreaterThan(0.9);
  });

  it('Hotel: Ankunft beginnt am Eingang, Abreise endet am Eingang (niemand wartet davor)', () => {
    const hotel: Hotel = { id: 'hotel-1', name: 'Hotel 1', position: { x: 60, z: 280 }, rotation: 0.4, beds: 150, builtAt: 0 };
    const door = hotelDoor(hotel);
    const anchors = walkAnchors({ ...world, hotels: [hotel] });
    // Ankunft: Gast nahe am Eingang (±8 m Streuung) geht zur Talstation: Weg startet an der Tür
    expect(walkRouteFor(anchors, { x: door.x + 6, z: door.z - 5 }, lift.bottom)?.points[0]).toEqual(door);
    // Abreise: Ziel ist der Eingang, der Weg endet dort (der Gast wird beim Eintreffen entfernt)
    const leaving = walkRouteFor(anchors, { x: door.x + 30, z: door.z + 40 }, door);
    expect(leaving?.points[leaving.points.length - 1]).toEqual(door);
  });
});
