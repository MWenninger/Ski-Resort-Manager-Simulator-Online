// Stationsmaße (echte Maße inzwischen): Seilhöhe, Deck, Kopffreiheit, Umlenkscheibe und Dach hängen zusammen.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createLiftResources, createLiftVisual } from '../resort/lift-render';
import { DRAG_ROPE_HEIGHT, LIFT_LINE_SPECS, liftRidePath } from './geometry';
import {
  CABLE_OFFSET,
  cableGap,
  CHAIR_DECK_DROP,
  DRAG_PORTAL_GAP,
  DRAG_PORTAL_HALF_SPAN,
  HALL_HEADROOM,
  hallClearHeight,
  LOAD_ALONG,
  QUEUE_GATE_SETBACK,
  QUEUE_WAIT_INSET,
  queueZoneBounds,
  queueZoneLayout,
  queueZoneOutline,
  STANDING_FIGURE_HEIGHT,
  STATION_SPECS,
  stationFrame,
  stationWheel,
  toWorld,
  WHEEL_RISE,
} from './station-layout';
import { STATION_DECK_RISE } from './station-height';
import type { Lift, LiftType } from './state';
import { createFixtureTerrain } from './testing/fixture';

const CABLE_TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];
const ALL_TYPES: readonly LiftType[] = ['drag', ...CABLE_TYPES];

describe('Station: Deck und Seilhöhe', () => {
  it('Seil auf der Strecke 4,5 m (Sessel) bzw. 6 m (Gondel) über dem Gelände (Maßstab 1,8 m; vorher 12 bzw. 16 m)', () => {
    for (const type of ['chair4', 'chair6', 'chair8'] as const) expect(LIFT_LINE_SPECS[type].lineHeight).toBe(4.5);
    expect(LIFT_LINE_SPECS.gondola.lineHeight).toBe(6);
    expect(LIFT_LINE_SPECS.drag.lineHeight).toBe(0);
  });

  it('Station am Boden: Deck STATION_DECK_RISE, Sitzpunkt knapp 0,9 m, Seil in der Station 2,85 bzw. 3,65 m', () => {
    for (const type of CABLE_TYPES) {
      expect(STATION_SPECS[type].deck).toBeCloseTo(STATION_DECK_RISE, 9);
      expect(LIFT_LINE_SPECS[type].stationHeight).toBeLessThan(LIFT_LINE_SPECS[type].lineHeight);
    }
    for (const type of ['chair4', 'chair6', 'chair8'] as const) {
      expect(LIFT_LINE_SPECS[type].stationHeight).toBeCloseTo(2.85, 9);
      const seat = LIFT_LINE_SPECS[type].stationHeight - LIFT_LINE_SPECS[type].riderOffset;
      expect(seat).toBeGreaterThan(0.8);
      expect(seat).toBeLessThan(1.0);
    }
    expect(LIFT_LINE_SPECS.gondola.stationHeight).toBeCloseTo(3.65, 9);
  });

  it('Deck + Abstand des Gastes zur Fahrlinie = Seilhöhe in der Station (Gondel); Sessel: Deck CHAIR_DECK_DROP unter dem Sitzpunkt', () => {
    for (const type of CABLE_TYPES) {
      const spec = LIFT_LINE_SPECS[type];
      const drop = type === 'gondola' ? 0 : CHAIR_DECK_DROP;
      expect(STATION_SPECS[type].deck + spec.riderOffset + drop).toBeCloseTo(spec.stationHeight, 9);
      expect(STATION_SPECS[type].cableHeight).toBe(spec.stationHeight);
    }
    expect(CHAIR_DECK_DROP).toBeGreaterThan(0);
    // Schlepplift: Gäste starten auf dem Boden, das Förderseil hängt in `DRAG_ROPE_HEIGHT`.
    expect(STATION_SPECS.drag.deck).toBe(0);
    expect(STATION_SPECS.drag.cableHeight).toBe(DRAG_ROPE_HEIGHT);
  });

  it('das Seil liegt in Stationsmitte unter der Wandoberkante (mindestens 1 m Luft, Gondel 1,5 m)', () => {
    for (const type of CABLE_TYPES) {
      const spec = STATION_SPECS[type];
      expect(spec.cableHeight).toBeLessThan(spec.wall - 0.5);
      expect(cableGap(type)).toBeGreaterThanOrEqual(1);
    }
    expect(cableGap('gondola')).toBeGreaterThanOrEqual(1.5);
    // Das Deck liegt unter dem Seil, die Halle darüber hat Platz für Fahrzeug und Aufhängung.
    for (const type of CABLE_TYPES) expect(STATION_SPECS[type].deck).toBeLessThan(STATION_SPECS[type].cableHeight);
  });

  it('Sessel: die stehende Gruppe an der Einstiegslinie bleibt mit der Mütze unter dem Bergfahrt-Seil', () => {
    for (const type of ['chair4', 'chair6', 'chair8'] as const) {
      const spec = STATION_SPECS[type];
      expect(spec.deck + STANDING_FIGURE_HEIGHT + 0.05).toBeLessThan(spec.cableHeight);
    }
  });

  it('Kopffreiheit: stehende Figuren in voller Größe passen unter den Sturz und unter die Träger der Scheibe', () => {
    for (const type of CABLE_TYPES) {
      const spec = STATION_SPECS[type];
      // Lichte Höhe unter dem Sturz mindestens HALL_HEADROOM (2,6 m), also mehr als die Figur (1,8 m) plus Luft.
      expect(hallClearHeight(type)).toBeGreaterThanOrEqual(HALL_HEADROOM - 1e-9);
      expect(hallClearHeight(type)).toBeGreaterThan(STANDING_FIGURE_HEIGHT + 0.4);
      // Träger der Scheibe (lift-stations.ts: von der Wandoberkante − 0,25 an der Seite `half − 0,2` zur Nabe auf
      // Seil + 0,75 bei Seite 0,5): über der Wartelinie (`half − QUEUE_WAIT_INSET`, dort geht die Gruppe nach vorn) bleibt der
      // Kopf darunter.
      const half = spec.width / 2;
      const wallY = spec.wall - 0.25;
      const hubY = spec.cableHeight + WHEEL_RISE + 0.6;
      const side = half - QUEUE_WAIT_INSET;
      const beamY = wallY - ((half - 0.2 - side) / (half - 0.7)) * (wallY - hubY);
      expect(beamY).toBeGreaterThan(spec.deck + STANDING_FIGURE_HEIGHT + 0.2);
    }
  });

  it('Umlenkscheibe: Höhe = Seilhöhe + 0,15, Radius = Seilversatz des Typs', () => {
    for (const type of ALL_TYPES) {
      const wheel = stationWheel(100 + STATION_SPECS[type].cableHeight, CABLE_OFFSET[type]);
      expect(wheel.y).toBeCloseTo(100 + STATION_SPECS[type].cableHeight + 0.15, 9);
      expect(WHEEL_RISE).toBe(0.15);
      expect(wheel.radius).toBe(CABLE_OFFSET[type]);
      // Die Scheibe passt in die Station.
      expect(wheel.radius * 2).toBeLessThan(Math.min(STATION_SPECS[type].width, STATION_SPECS[type].length));
    }
  });

  it('Fahrlinie beginnt in Stationshöhe cableHeight über dem Gelände', () => {
    const terrain = createFixtureTerrain();
    for (const type of CABLE_TYPES) {
      const path = liftRidePath(terrain, { type, bottom: { x: 0, z: 400 }, top: { x: 0, z: 300 } });
      const first = path.points[0];
      expect(first?.y).toBeCloseTo(terrain.heightAt(0, 400) + STATION_SPECS[type].cableHeight, 9);
    }
  });

  it('Schlepplift: das Häuschen steht neben dem Portal und dem Talfahrt-Strang, nicht auf der Startspur', () => {
    const spec = STATION_SPECS.drag;
    const inner = spec.houseOffset - spec.width / 2;
    expect(inner).toBeGreaterThanOrEqual(DRAG_PORTAL_HALF_SPAN + DRAG_PORTAL_GAP - 1e-9);
    // Bügel des Rückstrangs reichen 0,55 m seitlich vom Strang.
    expect(inner).toBeGreaterThan(CABLE_OFFSET.drag + 0.55);
    for (const type of CABLE_TYPES) expect(STATION_SPECS[type].houseOffset).toBe(0);
  });
});

describe('Station: Modell', () => {
  const terrain = createFixtureTerrain();

  function stationBox(type: LiftType): { lift: Lift; box: THREE.Box3; triangles: number } {
    const resources = createLiftResources();
    const lift = {
      id: 'lift-1',
      name: 'Lift 1',
      type,
      bottom: { x: 0, z: 500 },
      top: { x: 0, z: 420 },
      middle: null,
      speed: 4,
      capacityPerMinute: 60,
    } as unknown as Lift;
    const visual = createLiftVisual(lift, terrain, resources);
    const mesh = visual.group.children[0] as THREE.Mesh;
    mesh.geometry.computeBoundingBox();
    const box = (mesh.geometry.boundingBox as THREE.Box3).clone();
    const triangles = (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.getAttribute('position').count) / 3;
    visual.dispose();
    resources.dispose();
    return { lift, box, triangles };
  }

  it('jeder Typ baut ohne Fehler; Gebäude überragt das Seil, Dreiecksbudget bleibt moderat', () => {
    for (const type of ALL_TYPES) {
      const { box, triangles } = stationBox(type);
      const spec = STATION_SPECS[type];
      expect(box.max.y).toBeGreaterThan(spec.wall + spec.roof * 0.5);
      expect(Number.isFinite(box.min.y)).toBe(true);
      expect(triangles).toBeLessThan(40000);
    }
  });

  it('Schlepplift: das Gebäude liegt seitlich der Fahrlinie (x-Ausdehnung reicht nur auf eine Seite weit)', () => {
    // Fahrtrichtung −z: Talfahrt-Strang (at3-Seite +) liegt bei x = −dir.z·… also in +x oder −x; wichtig ist die Asymmetrie.
    const { box } = stationBox('drag');
    const left = Math.abs(box.min.x);
    const right = Math.abs(box.max.x);
    expect(Math.max(left, right)).toBeGreaterThan(STATION_SPECS.drag.houseOffset + STATION_SPECS.drag.width / 2 - 0.5);
    expect(Math.min(left, right)).toBeLessThan(DRAG_PORTAL_HALF_SPAN + 2);
  });
});

describe('Grundriss der Zone und Koordinatensystem der Bergstation', () => {
  const lift = { bottom: { x: 0, z: 500 }, top: { x: 0, z: 100 }, middle: undefined };

  it('Bergstation: gleiche Fahrtrichtung wie die Talstation, Mitte an der Bergstation; mit Mittelstation Richtung der letzten Strecke', () => {
    const top = stationFrame(lift, 'top');
    expect(top.center).toEqual(lift.top);
    expect(top.dir.z).toBeCloseTo(-1, 9);
    expect(top.right.x).toBeCloseTo(1, 9);
    const bent = { bottom: { x: 0, z: 500 }, middle: { x: 0, z: 300 }, top: { x: 200, z: 300 } };
    const last = stationFrame(bent, 'top');
    expect(last.dir.x).toBeCloseTo(1, 9);
    expect(last.dir.z).toBeCloseTo(0, 9);
  });

  it('Umriss: geschlossenes Rechteck genau um die Grenzen der Zone', () => {
    for (const type of ALL_TYPES) {
      for (const which of type === 'drag' ? (['bottom'] as const) : (['bottom', 'middle'] as const)) {
        const frame = stationFrame({ ...lift, middle: which === 'middle' ? { x: 0, z: 300 } : undefined }, which);
        const outline = queueZoneOutline(frame, type, which);
        expect(outline).toHaveLength(5);
        expect(outline[4]).toEqual(outline[0]);
        const b = queueZoneBounds(type, which);
        const corner = toWorld(frame, b.side1, b.along1);
        expect(outline[2]?.x).toBeCloseTo(corner.x, 9);
        expect(outline[2]?.z).toBeCloseTo(corner.z, 9);
        // Mit Rand wird das Rechteck größer.
        const wide = queueZoneOutline(frame, type, which, 2);
        const area = (o: { x: number; z: number }[]): number => Math.abs((o[1]!.x - o[0]!.x) * (o[2]!.z - o[1]!.z) - (o[1]!.z - o[0]!.z) * (o[2]!.x - o[1]!.x));
        expect(area(wide)).toBeGreaterThan(area(outline));
      }
    }
  });

  it('Drehkreuz und Wartelinie der Zone liegen 2 · LOAD_ALONG + QUEUE_GATE_SETBACK hinter der Einstiegslinie', () => {
    for (const type of CABLE_TYPES) {
      const layout = queueZoneLayout(type, 'bottom');
      expect(LOAD_ALONG[type] - layout.gateAlong).toBeCloseTo(2 * LOAD_ALONG[type] + QUEUE_GATE_SETBACK, 9);
    }
  });
});
