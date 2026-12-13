// Modell der Anstell-Zone: Schneerampe, Podest, Drehkreuze (inzwischen ohne Gassen und Geländer); Dreiecksbudget und Deckhöhe.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { QUEUE_RAIL_HEIGHT, STATION_SPECS, stationFloorHeight, toWorld, stationFrame, queueZonePath, queueSlot } from '../core/station-layout';
import type { Lift, LiftType } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { createLiftResources, createLiftVisual } from './lift-render';
import { addQueueZone } from './lift-stations';
import { PartBuilder } from '../render/parts-render';

const CABLE_TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];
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
  // Budget 2.000 (vorher 1.600); ohne Treppe bleibt die Zone weit darunter.
  it('alle Lifttypen und Stationen bauen ohne Fehler, die Zone bleibt im Dreiecksbudget (unter 2.000); Schlepplift ohne Zugang', () => {
    expect(addQueueZone(new PartBuilder(), 'drag', 'bottom', AXIS, DIR, 100 + stationFloorHeight('drag'), () => 100).samples).toBe(0);
    for (const type of CABLE_TYPES) {
      for (const which of ['bottom', 'middle'] as const) {
        const { triangles, box } = build(type, which, () => 100, 100 + stationFloorHeight(type));
        expect(triangles).toBeGreaterThan(100);
        expect(triangles).toBeLessThan(2000);
        expect(Number.isFinite(box.min.y) && Number.isFinite(box.max.y)).toBe(true);
      }
    }
  });

  it('die Rampe erreicht die Deckhöhe (höchster Punkt: Deck + Drehkreuz), ohne Stufen, glatt aus wenigen Dreiecken', () => {
    for (const type of CABLE_TYPES) {
      const deckY = 100 + STATION_SPECS[type].deck;
      const { box, built, triangles } = build(type, 'bottom', () => 100, deckY);
      expect(built.rampTopY).toBe(deckY);
      // Auf ebenem Gelände beginnt die Rampe auf Schneehöhe.
      expect(built.rampFootY).toBeCloseTo(100, 9);
      expect(built.samples).toBeGreaterThanOrEqual(2);
      expect(box.max.y).toBeGreaterThanOrEqual(deckY + QUEUE_RAIL_HEIGHT - 0.05);
      expect(box.max.y).toBeLessThanOrEqual(deckY + 1.2);
      // Eine Treppe hätte je Stufe zwei Boxen (24 Dreiecke): ohne Stufen bleibt die Zone klein.
      expect(triangles).toBeLessThan(1200);
    }
  });

  it('Gelände am Rampenfuß tiefer: die Rampe wird nicht länger, sondern steiler', () => {
    const deckY = 100 + STATION_SPECS.chair6.deck;
    // Die Rampe liegt bei x > 0 (rechts der Station, Fahrtrichtung −z): je weiter außen, desto tiefer.
    const sloped = (x: number): number => 100 - x * 0.4;
    const { built, box } = build('chair6', 'bottom', sloped, deckY);
    expect(box.max.y).toBeLessThanOrEqual(deckY + 1.2);
    // Am Rampenfuß liegt das Gelände tiefer als das Deck: die Rampe steigt vom Gelände zum Deck.
    expect(built.rampFootY).toBeLessThan(deckY);
    expect(built.rampTopY).toBe(deckY);
  });

  it('Rampe und Podest liegen seitlich innerhalb von ±Stationsbreite/2 + 5 m (Talstation)', () => {
    for (const type of CABLE_TYPES) {
      const { box } = build(type, 'bottom', () => 100, 100 + stationFloorHeight(type));
      // Fahrtrichtung −z: Welt-x = Stationsseite (rechts = +x).
      const limit = STATION_SPECS[type].width / 2 + 5;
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
    // Wartelinie liegt innen vor der rechten Wand (+x), der Eingang außen rechts am Ende der Reihe (seit 2.5.31 keine Gassen hinten).
    expect(f.x).toBeGreaterThan(0);
    expect(f.x).toBeLessThan(STATION_SPECS.chair6.width / 2);
    expect(b.x).toBeGreaterThan(STATION_SPECS.chair6.width / 2 + 12);
    expect(Math.abs(b.z - 500)).toBeLessThan(STATION_SPECS.chair6.length / 2);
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
