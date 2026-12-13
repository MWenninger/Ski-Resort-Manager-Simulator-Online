// Figuren der Gäste: die sitzende Figur passt in den Sessel (Polster, Lehne, Haube und Seil), Dreiecksbudget wie stehend.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LIFT_LINE_SPECS, SEAT_OFFSET } from '../core/geometry';
import { CHAIR_DECK_DROP, FIGURE_SCALE, SEAT_CUSHION_HEIGHT, STANDING_FIGURE_HEIGHT } from '../core/station-layout';
import { buildChair } from '../resort/lift-vehicles';
import {
  buildFigureGeometry,
  buildSeatedFigureGeometry,
  buildSimpleFigureGeometry,
  buildSimpleSeatedFigureGeometry,
  SEATED_HIP_HEIGHT,
  SEATED_TOP,
  type FigureGeometry,
} from './figure';

function bounds(figure: FigureGeometry): { box: THREE.Box3; triangles: number } {
  const box = new THREE.Box3();
  let triangles = 0;
  for (const geometry of [figure.body, figure.head, figure.ski]) {
    geometry.computeBoundingBox();
    box.union(geometry.boundingBox as THREE.Box3);
    triangles += (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
    geometry.dispose();
  }
  return { box, triangles };
}

describe('Figuren', () => {
  it('stehende Figur: Mütze bei rund 2,3 Einheiten, gezeichnet 1,8 m (STANDING_FIGURE_HEIGHT)', () => {
    const { box } = bounds(buildFigureGeometry());
    expect(box.max.y * FIGURE_SCALE).toBeCloseTo(STANDING_FIGURE_HEIGHT, 0);
    expect(STANDING_FIGURE_HEIGHT).toBeCloseTo(1.8, 1);
    expect(FIGURE_SCALE).toBe(0.78);
  });

  it('Ski sind gezeichnet 1,4 bis 1,7 m lang (stehend und sitzend, voll und einfach)', () => {
    for (const { ski } of [buildFigureGeometry(), buildSeatedFigureGeometry(), buildSimpleFigureGeometry(), buildSimpleSeatedFigureGeometry()]) {
      ski.computeBoundingBox();
      const box = ski.boundingBox as THREE.Box3;
      // Gemessen wird die Länge in z samt aufgebogener Spitze.
      const length = (box.max.z - box.min.z) * FIGURE_SCALE;
      expect(length).toBeGreaterThan(1.4);
      expect(length).toBeLessThan(1.7);
      ski.dispose();
    }
  });

  it('sitzende Figur: Gesäß auf dem Polster, Mütze unter Haube und Seil, Ski hängen vorn, Dreiecke wie stehend', () => {
    const seated = bounds(buildSeatedFigureGeometry());
    const standing = bounds(buildFigureGeometry());
    // Gesäß (Unterseite der Oberschenkel) auf dem Polster: SEAT_CUSHION_HEIGHT über dem Sitzpunkt.
    expect(SEATED_HIP_HEIGHT * FIGURE_SCALE).toBeCloseTo(SEAT_CUSHION_HEIGHT, 9);
    // Höchster Punkt: die Mütze, mindestens 0,25 m unter dem Seil (Sitzpunkt + SEAT_OFFSET).
    expect(seated.box.max.y).toBeCloseTo(SEATED_TOP, 2);
    expect(SEATED_TOP * FIGURE_SCALE).toBeLessThan(SEAT_OFFSET - 0.25);
    expect(LIFT_LINE_SPECS.chair6.riderOffset).toBe(SEAT_OFFSET);
    // Die Figur ist sitzend (Mütze über der Hüfte) deutlich niedriger als stehend, die Ski hängen unter dem Sitz nach vorn.
    expect(seated.box.max.y - SEATED_HIP_HEIGHT).toBeLessThan(standing.box.max.y * 0.8);
    expect(seated.box.min.y).toBeLessThan(0);
    // In der Halle hängen Stiefel, Ski und Stöcke über dem Deck (Deck CHAIR_DECK_DROP unter dem Sitzpunkt).
    expect(seated.box.min.y * FIGURE_SCALE).toBeGreaterThan(-CHAIR_DECK_DROP + 0.2);
    expect(seated.box.max.z).toBeGreaterThan(1.3);
    expect(Math.abs(seated.triangles - standing.triangles)).toBeLessThan(standing.triangles * 0.2);
  });

  it('6er/8er: die Haube reicht über die Mützen der Sitzenden und bleibt unter dem Seil', () => {
    for (const seats of [6, 8]) {
      const chair = buildChair(0, seats);
      const glass = chair.glass as THREE.BufferGeometry;
      glass.computeBoundingBox();
      const top = (glass.boundingBox as THREE.Box3).max.y;
      chair.solid.dispose();
      glass.dispose();
      // Ursprung des Sessels am Seil; Sitzpunkt bei −SEAT_OFFSET, Mütze bei −SEAT_OFFSET + SEATED_TOP · Maßstab.
      expect(top).toBeGreaterThan(-SEAT_OFFSET + SEATED_TOP * FIGURE_SCALE);
      expect(top).toBeLessThan(0);
    }
  });

  it('einfache Figuren (W1L-e): höchstens 50 Dreiecke (stehend 36, sitzend 46), mindestens 3-mal weniger als voll, gleiche Maße', () => {
    const pairs = [
      { full: buildFigureGeometry(), simple: buildSimpleFigureGeometry(), seated: false },
      { full: buildSeatedFigureGeometry(), simple: buildSimpleSeatedFigureGeometry(), seated: true },
    ];
    for (const { full, simple, seated } of pairs) {
      const f = bounds(full);
      const s = bounds(simple);
      expect(s.triangles).toBe(seated ? 46 : 36);
      expect(s.triangles * 3).toBeLessThan(f.triangles);
      // Gleiche Größe wie die volle Figur: Höhe, Breite und Länge (samt Ski) weichen höchstens 0,1 Einheiten ab.
      expect(Math.abs(s.box.max.y - f.box.max.y)).toBeLessThan(0.1);
      expect(Math.abs(s.box.min.y - f.box.min.y)).toBeLessThan(0.1);
      expect(Math.abs(s.box.max.z - f.box.max.z)).toBeLessThan(0.3);
      expect(Math.abs(s.box.min.z - f.box.min.z)).toBeLessThan(0.3);
      expect(s.box.max.x).toBeLessThan(f.box.max.x + 0.1);
    }
  });

  it('einfache sitzende Figur passt in den Sessel (Mütze unter Haube und Seil, Ski über dem Deck)', () => {
    const { box } = bounds(buildSimpleSeatedFigureGeometry());
    expect(box.max.y * FIGURE_SCALE).toBeLessThan(SEAT_OFFSET - 0.25);
    expect(box.max.y).toBeLessThanOrEqual(SEATED_TOP + 0.01);
    expect(box.min.y * FIGURE_SCALE).toBeGreaterThan(-CHAIR_DECK_DROP + 0.2);
  });

  it('einfache Figuren haben Position, Normale, UV und Farbe (verschmelzbar wie die vollen) und gefärbte Teile', () => {
    for (const figure of [buildSimpleFigureGeometry(), buildSimpleSeatedFigureGeometry()]) {
      for (const geometry of [figure.body, figure.head, figure.ski]) {
        expect(Object.keys(geometry.attributes).sort()).toEqual(['color', 'normal', 'position', 'uv']);
        geometry.dispose();
      }
    }
  });
});
