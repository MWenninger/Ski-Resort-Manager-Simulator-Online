// Modell der Anstell-Zone: Geländer, Treppe, Podest, Drehkreuze; Dreiecksbudget und Deckhöhe.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { QUEUE_RAIL_HEIGHT, QUEUE_ZONE_SPECS, STATION_SPECS, stationFloorHeight, toWorld, stationFrame, queueZoneLayout, queueZonePath, queueSlot } from '../core/station-layout';
import type { Lift, LiftType } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { createLiftResources, createLiftVisual } from './lift-render';
import { addQueueZone } from './lift-stations';
import { PartBuilder } from '../render/parts-render';

const CABLE_TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];
const ALL_TYPES: readonly LiftType[] = ['drag', ...CABLE_TYPES];
const DIR = { x: 0, z: -1 };
const AXIS = { x: 0, z: 500 };

function build(type: LiftType, which: 'bottom' | 'middle', groundAt: (x: number, z: number) => number, deckY: number) {
  const solid = new PartBuilder();
  const built = addQueueZone(solid, type, which, AXIS, DIR, deckY, groundAt);
  const geometry = solid.build();
  geometry.computeBoundingBox();
  const box = (geometry.boundingBox as THREE.Box3).clone();
  const triangles = (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
  geometry.dispose();
  return { built, box, triangles };
}

describe('Anstell-Zone: Modell', () => {
  // Budget 2.000 (vorher 1.600): inzwischen zwei Treppenläufe mit Wendepodest für das höhere Deck (7,4 bzw. 9,7 m).
  it('alle Lifttypen und Stationen bauen ohne Fehler, die Zone bleibt im Dreiecksbudget (unter 2.000)', () => {
    for (const type of ALL_TYPES) {
      for (const which of type === 'drag' ? (['bottom'] as const) : (['bottom', 'middle'] as const)) {
        const { triangles, box } = build(type, which, () => 100, 100 + stationFloorHeight(type));
        expect(triangles).toBeGreaterThan(100);
        expect(triangles).toBeLessThan(2000);
        expect(Number.isFinite(box.min.y) && Number.isFinite(box.max.y)).toBe(true);
      }
    }
  });

  it('die Treppe erreicht die Deckhöhe (höchster Punkt: Deck + Geländer bzw. Drehkreuz)', () => {
    for (const type of CABLE_TYPES) {
      const deckY = 100 + STATION_SPECS[type].deck;
      const { box, built } = build(type, 'bottom', () => 100, deckY);
      expect(built.stairTopY).toBe(deckY);
      expect(box.max.y).toBeGreaterThanOrEqual(deckY + QUEUE_RAIL_HEIGHT - 0.05);
      expect(box.max.y).toBeLessThanOrEqual(deckY + 1.2);
      // Auf ebenem Gelände: Stufen von rund 0,3 m, je Lauf gerundet (zwei Läufe mit Kehre).
      const deck = STATION_SPECS[type].deck;
      const turn = queueZoneLayout(type, 'bottom').turnRise;
      expect(built.steps).toBe(Math.ceil((deck * turn) / 0.3 - 1e-9) + Math.ceil((deck * (1 - turn)) / 0.3 - 1e-9));
    }
  });

  it('Gelände am Treppenfuß tiefer: die Treppe wird nicht länger, sondern steiler; Stufenzahl begrenzt (30 je Lauf)', () => {
    const deckY = 100 + STATION_SPECS.chair6.deck;
    // Die Zone liegt bei z > 500 (hinter der Station, Fahrtrichtung −z): je weiter weg, desto tiefer.
    const sloped = (_x: number, z: number): number => 100 - (z - 500) * 0.4;
    const { built, box } = build('chair6', 'bottom', sloped, deckY);
    expect(built.steps).toBeLessThanOrEqual(60);
    expect(built.steps).toBeGreaterThan(Math.ceil(STATION_SPECS.chair6.deck / 0.3));
    expect(box.max.y).toBeLessThanOrEqual(deckY + 1.2);
    // Am Treppenfuß liegt das Gelände tiefer als das Deck: der erste Tritt liegt knapp über dem Boden.
    expect(built.stairFootY).toBeLessThan(deckY);
  });

  it('Geländer und Treppe der Zone liegen seitlich innerhalb von ±Stationsbreite/2 + 4,5 m (Talstation)', () => {
    // Inzwischen zwei Läufe nebeneinander längs der Wand (vorher ein Lauf, +3 m).
    for (const type of ALL_TYPES) {
      const { box } = build(type, 'bottom', () => 100, 100 + stationFloorHeight(type));
      // Fahrtrichtung −z: Welt-x = Stationsseite (rechts = +x).
      const limit = STATION_SPECS[type].width / 2 + 4.5;
      expect(box.min.x).toBeGreaterThanOrEqual(-limit);
      expect(box.max.x).toBeLessThanOrEqual(limit);
    }
  });

  it('Mittelstation: die Zone steht rechts neben der Station', () => {
    for (const type of CABLE_TYPES) {
      const { box } = build(type, 'middle', () => 100, 100 + STATION_SPECS[type].deck);
      expect(box.max.x).toBeGreaterThan(STATION_SPECS[type].width / 2 + 3);
      expect(box.min.x).toBeGreaterThan(0);
    }
  });

  it('Plätze liegen in der Welt auf der Zone: Platz 0 an der Wand der Station, letzter Platz hinten', () => {
    const lift = { bottom: { x: 0, z: 500 }, top: { x: 0, z: 400 }, middle: undefined };
    const frame = stationFrame(lift, 'bottom');
    const path = queueZonePath('chair6', 'bottom');
    const front = queueSlot(path, 0);
    const back = queueSlot(path, 1000);
    const f = toWorld(frame, front.side, front.along);
    const b = toWorld(frame, back.side, back.along);
    // Wartelinie liegt innen vor der rechten Wand (+x), der Eingang hinten (z > 500).
    expect(f.x).toBeGreaterThan(0);
    expect(f.x).toBeLessThan(STATION_SPECS.chair6.width / 2);
    expect(b.z).toBeGreaterThan(500 + STATION_SPECS.chair6.length / 2);
    expect(QUEUE_ZONE_SPECS.chair6.lanes).toBe(4);
  });

  it('Station mit Zone baut (Tal- und Mittelstation einer Gondel), Bergstation ohne Zone', () => {
    const terrain = createFixtureTerrain();
    const resources = createLiftResources();
    const base = {
      id: 'lift-q',
      name: 'Lift Q',
      type: 'gondola',
      speed: 5,
      capacityPerMinute: 60,
    };
    const flat = { ...base, bottom: { x: 0, z: 500 }, top: { x: 0, z: 300 }, middle: undefined } as unknown as Lift;
    const withMiddle = { ...flat, middle: { x: 0, z: 400 } } as unknown as Lift;
    const count = (lift: Lift): number => {
      const visual = createLiftVisual(lift, terrain, resources);
      const mesh = visual.group.children[0] as THREE.Mesh;
      const n = (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.getAttribute('position').count) / 3;
      visual.dispose();
      return n;
    };
    const a = count(flat);
    const b = count(withMiddle);
    resources.dispose();
    expect(a).toBeLessThan(40000);
    // Die Mittelstation bringt eine eigene Station mit Zone dazu (mehr als 1.000 Dreiecke).
    expect(b).toBeGreaterThan(a + 1000);
  });
});
