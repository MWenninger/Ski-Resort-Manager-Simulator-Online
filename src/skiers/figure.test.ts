// Figuren der Gäste: die sitzende Figur passt in den Sessel (Polster, Lehne, Haube und Seil), Dreiecksbudget wie stehend.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LIFT_LINE_SPECS, SEAT_OFFSET } from '../core/geometry';
import { CHAIR_DECK_DROP, FIGURE_SCALE, SEAT_CUSHION_HEIGHT, STANDING_FIGURE_HEIGHT } from '../core/station-layout';
import { buildChair } from '../resort/lift-vehicles';
import { buildFigureGeometry, buildSeatedFigureGeometry, SEATED_HIP_HEIGHT, SEATED_TOP, type FigureGeometry } from './figure';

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
  it('stehende Figur: Mütze bei rund 2,3 (gezeichnet STANDING_FIGURE_HEIGHT)', () => {
    const { box } = bounds(buildFigureGeometry());
    expect(box.max.y * FIGURE_SCALE).toBeCloseTo(STANDING_FIGURE_HEIGHT, 0);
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
    // Die Figur ist sitzend deutlich niedriger als stehend, die Ski hängen unter dem Sitz nach vorn.
    expect(seated.box.max.y).toBeLessThan(standing.box.max.y * 0.8);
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
});
