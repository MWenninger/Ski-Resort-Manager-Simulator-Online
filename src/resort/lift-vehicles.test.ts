// Fahrzeuge und Stützen in echten Maßen: Maße aus den core-Konstanten, passend zum 1,8-m-Menschen.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DRAG_ROPE_HEIGHT, GONDOLA_CABIN_WIDTH, LIFT_LINE_SPECS } from '../core/geometry';
import { CABLE_OFFSET, FIGURE_SCALE, SEATS_PER_CARRIER, SEAT_CUSHION_HEIGHT, SEAT_WIDTH } from '../core/station-layout';
import { PartBuilder } from '../render/parts-render';
import { SEATED_TOP } from '../skiers/figure';
import { buildCabin, buildChair, buildDragBar, CABIN_DEPTH, DRAG_BAR_HEIGHT } from './lift-vehicles';
import { addPylon, MAST_TOP_RATIO } from './pylon-render';
import { vehicleScale } from './lift-render';

function box(geometry: THREE.BufferGeometry | undefined): THREE.Box3 {
  if (!geometry) throw new Error('Geometrie fehlt');
  geometry.computeBoundingBox();
  return geometry.boundingBox as THREE.Box3;
}

describe('Sessel', () => {
  it('Breite = Plätze · SEAT_WIDTH, Gehänge reicht bis zur Klemme am Seil', () => {
    for (const seats of [4, 6, 8]) {
      const b = box(buildChair(0, seats).solid);
      expect(b.max.x - b.min.x).toBeGreaterThanOrEqual(seats * SEAT_WIDTH - 0.01);
      expect(b.max.x - b.min.x).toBeLessThan(seats * SEAT_WIDTH + 0.2);
      expect(b.max.y).toBeLessThanOrEqual(0.001);
      expect(b.max.y).toBeGreaterThan(-0.05);
    }
  });

  it('Polster liegt auf Höhe SEAT_CUSHION_HEIGHT über dem Sitzpunkt, Fußraste unter den Skiern, nichts reicht unter das Deck', () => {
    const b = box(buildChair(0, 4).solid);
    const seatY = -LIFT_LINE_SPECS.chair4.riderOffset;
    expect(b.min.y).toBeGreaterThan(seatY - 0.4);
    expect(b.min.y).toBeLessThan(seatY - 0.2);
    expect(SEAT_CUSHION_HEIGHT).toBeLessThan(0.3);
  });

  it('Haube (6er, 8er) bleibt unter dem Seil und liegt über der Mütze der sitzenden Figur', () => {
    const seatY = -LIFT_LINE_SPECS.chair6.riderOffset;
    const hood = box(buildChair(0, 6).glass);
    expect(hood.max.y).toBeLessThan(-0.2);
    expect(hood.max.y).toBeGreaterThan(seatY + SEATED_TOP * FIGURE_SCALE + 0.15);
    expect(buildChair(0, 4).glass).toBeUndefined();
  });
});

describe('Gondel', () => {
  it('Breite aus GONDOLA_CABIN_WIDTH, Boden auf Sitzhöhe, Gehänge bis zum Seil, passt zum Seilversatz', () => {
    const cabin = buildCabin(0);
    const b = box(cabin.solid);
    const floor = -LIFT_LINE_SPECS.gondola.riderOffset;
    expect(b.max.x - b.min.x).toBeGreaterThanOrEqual(GONDOLA_CABIN_WIDTH);
    expect(b.max.x - b.min.x).toBeLessThan(GONDOLA_CABIN_WIDTH + 0.3);
    expect(b.min.y).toBeCloseTo(floor, 3);
    expect(b.max.y).toBeGreaterThan(-0.05);
    expect(b.max.z - b.min.z).toBeCloseTo(CABIN_DEPTH + 0.06, 1);
    expect(2 * CABLE_OFFSET.gondola).toBeGreaterThanOrEqual(b.max.x - b.min.x + 0.8 - 0.3);
    const glass = box(cabin.glass);
    expect(glass.max.y - glass.min.y).toBeGreaterThan(0.9);
    expect(glass.min.y).toBeGreaterThan(floor + 0.8);
  });

  it('Innenhöhe für stehende Figuren (1,8 m)', () => {
    const glass = box(buildCabin(0).glass);
    const floor = -LIFT_LINE_SPECS.gondola.riderOffset;
    expect(glass.max.y - floor).toBeGreaterThan(1.8);
  });
});

describe('Schlepplift-Bügel', () => {
  it('Querstange für zwei Personen auf DRAG_BAR_HEIGHT über dem Boden', () => {
    const b = box(buildDragBar(0).solid);
    expect(b.min.y).toBeCloseTo(-(DRAG_ROPE_HEIGHT - DRAG_BAR_HEIGHT) - 0.03, 1);
    expect(b.max.x - b.min.x).toBeCloseTo(2 * SEAT_WIDTH, 1);
  });
});

describe('Stützen', () => {
  it('Mast hat die Solldicke (kein Skalenfaktor mehr): Rohr dünner als 1,2 m, Fundament nicht dünner als der Mast', () => {
    for (const [thickness, cableOffset] of [[0.45, CABLE_OFFSET.drag], [0.6, CABLE_OFFSET.chair4], [0.95, CABLE_OFFSET.gondola]] as const) {
      const solid = new PartBuilder();
      addPylon(solid, { x: 0, z: 0 }, { x: 0, z: 1 }, 0, 10, { thickness, cableOffset });
      const geometry = solid.build();
      const b = box(geometry);
      expect(b.max.y).toBeGreaterThan(10);
      expect(b.max.y).toBeLessThan(10 + 3);
      // Querrichtung: Traverse (2 · Versatz + Überstand), nie breiter als nötig.
      expect(b.max.x - b.min.x).toBeLessThan(cableOffset * 2 + 1.6);
      expect(thickness).toBeLessThan(1.2);
      expect(thickness * MAST_TOP_RATIO).toBeGreaterThan(0.25);
      geometry.dispose();
    }
  });
});

describe('Vergrößerung mit dem Abstand', () => {
  const view = { projectionScaleY: 1 / Math.tan((25 * Math.PI) / 180), viewportHeightPx: 1000 };
  it('nah 1, fern bis VEHICLE_K_MAX', () => {
    expect(vehicleScale(10, view)).toBe(1);
    expect(vehicleScale(5000, view)).toBe(3);
    // Ich-Sicht: echte Größe.
    expect(vehicleScale(5000, { ...view, realScale: true })).toBe(1);
    expect(vehicleScale(400, view)).toBeGreaterThanOrEqual(1);
  });
});

describe('Sitzplätze', () => {
  it('ein Sessel ist so breit wie seine Plätze', () => {
    expect(SEATS_PER_CARRIER.chair8 * SEAT_WIDTH).toBeLessThan(2 * CABLE_OFFSET.chair8);
  });
});
