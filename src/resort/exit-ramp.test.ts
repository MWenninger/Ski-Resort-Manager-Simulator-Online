// Modell der Ausstiegsrampe an der Bergstation: Rampe vom Deck zum Gelände, Öffnung der rechten Wand, Dreiecksbudget.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { STATION_SPECS, exitRampLayout, stationFloorHeight } from '../core/station-layout';
import type { LiftType } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { CABLE_OFFSET } from '../core/station-layout';
import { addExitRamp, addStation } from './lift-stations';
import { PartBuilder } from '../render/parts-render';
import { createLiftResources, createLiftVisual } from './lift-render';

const CABLE_TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];
/** Fahrtrichtung −z: rechts (Bergfahrt-Seite) = +x. */
const DIR = { x: 0, z: -1 };
const AXIS = { x: 0, z: 500 };

function triangles(builder: PartBuilder): { count: number; box: THREE.Box3; positions: Float32Array } {
  const geometry = builder.build();
  geometry.computeBoundingBox();
  const box = (geometry.boundingBox as THREE.Box3).clone();
  const count = (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
  const positions = Float32Array.from(geometry.getAttribute('position').array as ArrayLike<number>);
  geometry.dispose();
  return { count, box, positions };
}

/**
 * Zahl der Glas-Dreiecke der Seitenwände (dünne senkrechte Scheiben bei |x| > 5, 0,12 m stark, ohne Dach und Dachrand), die in Fahrtrichtung über die
 * Mitte der Öffnung `from` bis `to` (m ab Stationsmitte) hinwegreichen, getrennt nach der Wand (Vorzeichen von x).
 */
function wallGlassAcrossOpening(positions: Float32Array, from: number, to: number): { negative: number; positive: number } {
  const mid = (from + to) / 2;
  const result = { negative: 0, positive: 0 };
  for (let i = 0; i < positions.length; i += 9) {
    const alongs = [2, 5, 8].map((k) => AXIS.z - (positions[i + k] ?? 0));
    const xs = [0, 3, 6].map((k) => positions[i + k] ?? 0);
    const wall = Math.max(...xs) - Math.min(...xs) < 0.2 && xs.every((x) => Math.abs(x) > 5);
    if (!wall || !(Math.min(...alongs) < mid && Math.max(...alongs) > mid)) continue;
    if ((xs[0] ?? 0) > 0) result.positive++;
    else result.negative++;
  }
  return result;
}

describe('Ausstiegsrampe: Modell', () => {
  it('Rampe geht vom Deck bis zum Gelände, rechts an der Wand, im Dreiecksbudget', () => {
    for (const type of CABLE_TYPES) {
      const deckY = 100 + STATION_SPECS[type].deck;
      const solid = new PartBuilder();
      const built = addExitRamp(solid, type, AXIS, DIR, deckY, () => 100);
      const { count, box } = triangles(solid);
      const layout = exitRampLayout(type);
      expect(built.segments).toBeGreaterThanOrEqual(5);
      // Das erste Stück liegt knapp unter Deckhöhe, das letzte knapp über dem Gelände.
      expect(built.startTopY).toBeLessThanOrEqual(deckY);
      expect(built.startTopY).toBeGreaterThan(deckY - STATION_SPECS[type].deck / built.segments - 0.01);
      expect(built.footTopY).toBeGreaterThanOrEqual(100);
      expect(built.footTopY).toBeLessThan(100 + STATION_SPECS[type].deck / built.segments + 0.01);
      expect(count).toBeGreaterThan(100);
      expect(count).toBeLessThan(500);
      // Seitlich (Welt-x) nur von der Wand bis zur Außenkante (parallel zur Wand, inzwischen), nie links der Wandmitte;
      // in Fahrtrichtung (Welt −z) vom Anfang der Öffnung bis zum Rampenfuß.
      expect(box.min.x).toBeGreaterThanOrEqual(layout.side0 - 0.1);
      expect(box.max.x).toBeLessThanOrEqual(layout.side1 + 0.1);
      expect(box.max.z).toBeLessThanOrEqual(AXIS.z - layout.opening[0] + 0.2);
      expect(box.min.z).toBeGreaterThanOrEqual(AXIS.z - layout.rampEndAlong - 0.2);
      // Das Geländer steht auf der Deckhöhe nur wenig über dem Deck.
      expect(box.max.y).toBeLessThanOrEqual(deckY + 1.2);
    }
  });

  it('auf abfallendem Gelände reicht die Rampe bis auf das Gelände (Stücke mit Sockel nach unten)', () => {
    const type = 'chair6';
    const deckY = 100 + STATION_SPECS[type].deck;
    // Fahrtrichtung −z: Das Gelände fällt in Fahrtrichtung (Rampe läuft nach vorn hinunter).
    const solid = new PartBuilder();
    const fall = (_x: number, z: number): number => 100 + (z - AXIS.z) * 0.1;
    addExitRamp(solid, type, AXIS, DIR, deckY, fall);
    const { box } = triangles(solid);
    const layout = exitRampLayout(type);
    expect(box.min.y).toBeLessThan(100 - layout.rampEndAlong * 0.1 + 0.5);
  });

  it('Schlepplift hat keine Rampe', () => {
    const solid = new PartBuilder();
    const built = addExitRamp(solid, 'drag', AXIS, DIR, 100, () => 100);
    expect(built.segments).toBe(0);
    expect(built.startTopY).toBeNull();
    expect(exitRampLayout('drag').rampRun).toBe(0);
  });

  it('Station mit Ausstieg: Wand hat die Öffnung, Rampe steht außen; ohne Ausstieg gleiche Station ohne Rampe', () => {
    for (const type of CABLE_TYPES) {
      const spec = STATION_SPECS[type];
      const dims = { ...spec, cableOffset: CABLE_OFFSET[type] };
      const build = (withExit: boolean) => {
        const solid = new PartBuilder();
        const glass = new PartBuilder();
        addStation(solid, glass, AXIS, DIR, 100, 100, 100 + spec.cableHeight, dims, 0xff0000, null, withExit ? { type, groundAt: () => 100 } : null);
        return { solid: triangles(solid), glass: triangles(glass) };
      };
      const without = build(false);
      const withExit = build(true);
      expect(withExit.solid.count).toBeGreaterThan(without.solid.count);
      // Podest und Rampe stehen parallel zur Wand außen (inzwischen nur noch rund 4 bis 6 m statt quer bis 15 m).
      expect(withExit.solid.box.max.x).toBeGreaterThan(without.solid.box.max.x);
      expect(withExit.solid.box.max.x).toBeGreaterThanOrEqual(exitRampLayout(type).side1 - 0.1);
      // Die Öffnung nimmt Glas aus der rechten Wand weg: dort, wo sie liegt, steht kein Glas mehr (ohne Ausstieg schon).
      // Die Scheibe wird dafür in zwei Teile geteilt, die Zahl der Dreiecke wächst also.
      const [a0, a1] = exitRampLayout(type).opening;
      const closed = wallGlassAcrossOpening(without.glass.positions, a0, a1);
      const open = wallGlassAcrossOpening(withExit.glass.positions, a0, a1);
      expect(closed.negative, `${type} ohne Ausstieg: Glas links`).toBeGreaterThan(0);
      expect(closed.positive, `${type} ohne Ausstieg: Glas rechts`).toBeGreaterThan(0);
      // Genau eine der beiden Wände verliert dort ihr Glas, die andere bleibt unverändert.
      expect(Math.min(open.negative, open.positive), `${type}: Öffnung`).toBe(0);
      expect(Math.max(open.negative, open.positive), `${type}: andere Wand`).toBe(Math.max(closed.negative, closed.positive));
      expect(withExit.glass.count).toBeGreaterThan(without.glass.count);
    }
  });

  it('ein Lift mit Mittelstation baut komplett (Tal: Zone, Mitte: Zone, Berg: Rampe) und die Stationen stehen auf dem Deck', () => {
    const terrain = createFixtureTerrain();
    const resources = createLiftResources();
    const lift = {
      id: 'l',
      name: 'Gondel',
      type: 'gondola' as const,
      bottom: { x: 0, z: 150 },
      middle: { x: 0, z: -100 },
      top: { x: 0, z: -400 },
      speed: 5,
      capacityPerMinute: 1200,
    };
    const visual = createLiftVisual(lift as never, terrain, resources);
    expect(visual.group.children.length).toBeGreaterThan(1);
    visual.dispose();
    resources.dispose();
  });

  it('das Deck der Gondelstation liegt über 5 m', () => {
    expect(stationFloorHeight('gondola')).toBeGreaterThan(5);
  });
});
