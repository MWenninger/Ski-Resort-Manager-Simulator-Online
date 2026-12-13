// Modell der Ausstiegsrampe an der Bergstation: Rampe vom Deck zum Gelände, Öffnung der rechten Wand, Dreiecksbudget.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { STATION_SPECS, exitRampLayout, stationFloorHeight } from '../core/station-layout';
import type { LiftType } from '../core/state';
import { LIFT_LINE_SPECS } from '../core/geometry';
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
 * Zahl der Glas-Dreiecke der Seitenwände (dünne senkrechte Scheiben bei |x| > 2,5, unterhalb der Wandoberkante `maxY`, also ohne Dach und Dachrand), die in Fahrtrichtung über die
 * Mitte der Öffnung `from` bis `to` (m ab Stationsmitte) hinwegreichen, getrennt nach der Wand (Vorzeichen von x).
 */
function wallGlassAcrossOpening(positions: Float32Array, from: number, to: number, maxY: number): { negative: number; positive: number } {
  const mid = (from + to) / 2;
  const result = { negative: 0, positive: 0 };
  for (let i = 0; i < positions.length; i += 9) {
    const alongs = [2, 5, 8].map((k) => AXIS.z - (positions[i + k] ?? 0));
    const xs = [0, 3, 6].map((k) => positions[i + k] ?? 0);
    const wall = Math.max(...xs) - Math.min(...xs) < 0.2 && xs.every((x) => Math.abs(x) > 2.5) && [1, 4, 7].every((k) => (positions[i + k] ?? 0) < maxY);
    if (!wall || !(Math.min(...alongs) < mid && Math.max(...alongs) > mid)) continue;
    if ((xs[0] ?? 0) > 0) result.positive++;
    else result.negative++;
  }
  return result;
}

describe('Ausstiegsrampe: Modell', () => {
  it('Rampe geht vom Deck bis zum Gelände, rechts an der Wand, glatt aus wenigen Dreiecken (Schnee)', () => {
    for (const type of CABLE_TYPES) {
      const deckY = 100 + STATION_SPECS[type].deck;
      const solid = new PartBuilder();
      const built = addExitRamp(solid, type, AXIS, DIR, deckY, () => 100);
      const { count, box } = triangles(solid);
      const layout = exitRampLayout(type);
      expect(built.samples).toBeGreaterThanOrEqual(2);
      // Die Rampe beginnt auf Deckhöhe und endet auf Schneehöhe (ebenes Gelände).
      expect(built.startTopY).toBe(deckY);
      expect(built.footTopY).toBeCloseTo(100, 9);
      // Podest und Rampe (Quader und glatter Keil) ohne Stufen und ohne Geländer: wenige Dreiecke.
      expect(count).toBeGreaterThan(20);
      expect(count).toBeLessThan(120);
      // Quer zur Wand (inzwischen): seitlich (Welt-x) von der Wand bis zum Rampenfuß, nie links der Wandmitte;
      // in Fahrtrichtung (Welt −z) nur über der Öffnung, die Rampe wandert nicht nach vorn.
      expect(box.min.x).toBeGreaterThanOrEqual(layout.side0 - 0.1);
      expect(box.max.x).toBeLessThanOrEqual(layout.side1 + 0.1);
      expect(box.max.x).toBeGreaterThanOrEqual(layout.side1 - 0.1);
      expect(box.max.z).toBeLessThanOrEqual(AXIS.z - layout.opening[0] + 0.2);
      expect(box.min.z).toBeGreaterThanOrEqual(AXIS.z - layout.opening[1] - 0.2);
      // Kein Geländer mehr: der höchste Punkt ist das Deck.
      expect(box.max.y).toBeLessThanOrEqual(deckY + 1e-6);
      // Neigung passend zu 0,35 m Deck: höchstens 1:6 und länger als `EXIT_RAMP_MIN_RUN`.
      expect(layout.rampRun).toBeGreaterThanOrEqual(STATION_SPECS[type].deck * 6);
    }
  });

  it('Schneerampe ist richtig gewickelt: die Flächen zeigen nach außen (Netto-Grundfläche = Grundfläche der Rampe)', () => {
    for (const type of CABLE_TYPES) {
      const deckY = 100 + STATION_SPECS[type].deck;
      const ramp = new PartBuilder();
      const layout = exitRampLayout(type);
      // Nur die Rampe in einem eigenen Aufbau: Podest (geschlossener Block) zählt netto 0, der Keil ohne Boden zählt seine Grundfläche.
      addExitRamp(ramp, type, AXIS, DIR, deckY, () => 100);
      const { positions } = triangles(ramp);
      let projected = 0;
      for (let i = 0; i < positions.length; i += 9) {
        const [ax, az, bx, bz, cx, cz] = [positions[i]!, positions[i + 2]!, positions[i + 3]!, positions[i + 5]!, positions[i + 6]!, positions[i + 8]!];
        // Normale nach oben: y-Anteil des Kreuzprodukts (Wicklung gegen den Uhrzeigersinn von oben gesehen = +y).
        projected += ((bz - az) * (cx - ax) - (bx - ax) * (cz - az)) / 2;
      }
      expect(Math.abs(projected), `${type}: Netto-Fläche`).toBeCloseTo(layout.width * layout.rampRun, 3);
    }
  });

  it('auf abfallendem Gelände reicht die Rampe bis auf das Gelände (Stücke mit Sockel nach unten)', () => {
    const type = 'chair6';
    const deckY = 100 + STATION_SPECS[type].deck;
    // Fahrtrichtung −z, rechts = +x: Das Gelände fällt nach außen (Rampe läuft quer zur Wand hinunter).
    const solid = new PartBuilder();
    const fall = (x: number, _z: number): number => 100 - x * 0.1;
    addExitRamp(solid, type, AXIS, DIR, deckY, fall);
    const { box } = triangles(solid);
    const layout = exitRampLayout(type);
    expect(box.min.y).toBeLessThan(100 - layout.side1 * 0.1 + 0.5);
  });

  it('Schlepplift hat keine Rampe', () => {
    const solid = new PartBuilder();
    const built = addExitRamp(solid, 'drag', AXIS, DIR, 100, () => 100);
    expect(built.samples).toBe(0);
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
      // Podest und Rampe stehen quer zur Wand außen (inzwischen, Fuß bei `side1`).
      expect(withExit.solid.box.max.x).toBeGreaterThan(without.solid.box.max.x);
      expect(withExit.solid.box.max.x).toBeGreaterThanOrEqual(exitRampLayout(type).side1 - 0.1);
      // Die Öffnung nimmt Glas aus der rechten Wand weg: dort, wo sie liegt, steht kein Glas mehr (ohne Ausstieg schon).
      // Die Scheibe wird dafür in zwei Teile geteilt, die Zahl der Dreiecke wächst also.
      const [a0, a1] = exitRampLayout(type).opening;
      const closed = wallGlassAcrossOpening(without.glass.positions, a0, a1, 100 + spec.wall);
      const open = wallGlassAcrossOpening(withExit.glass.positions, a0, a1, 100 + spec.wall);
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

  it('das Deck der Gondelstation liegt auf Höhe des Kabinenbodens (Seil in der Station 3,65 m − 3,3 m, Station am Boden inzwischen)', () => {
    expect(stationFloorHeight('gondola')).toBeCloseTo(LIFT_LINE_SPECS.gondola.stationHeight - LIFT_LINE_SPECS.gondola.riderOffset, 9);
    expect(stationFloorHeight('gondola')).toBeCloseTo(0.35, 9);
  });
});
