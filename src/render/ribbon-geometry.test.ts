// Band entlang eines Linienzugs und Rechteckraster auf dem Gelände.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ribbonGeometry, terrainGridGeometry } from './ribbon-geometry';

const flat = { heightAt: (_x: number, z: number): number => z * 0.1 };

describe('ribbonGeometry', () => {
  it('Band mit zwei Spalten: Querschnitte alle 6 m, Höhe folgt dem Gelände plus lift, Spalten quer zur Fahrtrichtung', () => {
    const geometry = ribbonGeometry({ points: [{ x: 0, z: 0 }, { x: 0, z: 30 }], terrain: flat, lift: 0.7, offsets: [-5, 5], quads: [[0, 1]] });
    const position = geometry.getAttribute('position');
    expect(position.count).toBe(6 * 2);
    expect(geometry.index?.count).toBe(5 * 6);
    expect(geometry.getAttribute('color')).toBeUndefined();
    // Fahrtrichtung +z: Quervektor (tz, −tx) = +x, also liegt die Spalte mit Versatz −5 bei x = −5.
    expect([position.getX(0), position.getX(1)]).toEqual([-5, 5]);
    expect(position.getY(0)).toBeCloseTo(0.7, 5);
    expect(position.getY(10)).toBeCloseTo(0.1 * 30 + 0.7, 4);
    expect(geometry.boundingSphere).not.toBeNull();
  });

  it('Farben je Spalte, Zusatzhöhe und Helligkeit je Scheitelpunkt (höchstens 1)', () => {
    const geometry = ribbonGeometry({
      points: [{ x: 0, z: 0 }, { x: 0, z: 12 }],
      terrain: flat,
      lift: 0,
      offsets: [-1, 0, 1],
      quads: [[0, 1], [1, 2]],
      colors: [new THREE.Color(0.5, 0.5, 0.5), new THREE.Color(0.8, 0.8, 0.8), new THREE.Color(1, 1, 1)],
      vary: (_row, column) => (column === 1 ? { dy: 0.25, shade: 1.5 } : { dy: 0, shade: 1 }),
    });
    const color = geometry.getAttribute('color');
    expect(color.getX(0)).toBeCloseTo(0.5, 5);
    expect(color.getX(1)).toBeCloseTo(1, 5);
    expect(color.getX(2)).toBeCloseTo(1, 5);
    expect(geometry.getAttribute('position').getY(1)).toBeCloseTo(0.25, 5);
  });
});

describe('terrainGridGeometry', () => {
  it('Raster je Rechteck, mehrere Rechtecke in einer Geometrie, Höhe folgt dem Gelände', () => {
    const geometry = terrainGridGeometry([{ x0: 0, z0: 0, x1: 20, z1: 10 }, { x0: 30, z0: 0, x1: 40, z1: 10 }], 10, flat, 0.6);
    // 2 × 1 Zellen und 1 × 1 Zelle: 3 Zellen mit je 2 Dreiecken.
    expect(geometry.index?.count).toBe(3 * 6);
    expect(geometry.getAttribute('position').count).toBe(3 * 2 + 2 * 2);
    expect(geometry.getAttribute('position').getY(3)).toBeCloseTo(0.1 * 10 + 0.6, 5);
    expect(geometry.getAttribute('normal')).toBeDefined();
  });

  it('ohne Schattierung keine Normalen', () => {
    const geometry = terrainGridGeometry([{ x0: 0, z0: 0, x1: 10, z1: 10 }], 10, flat, 0, { shaded: false });
    expect(geometry.getAttribute('normal')).toBeUndefined();
    expect(geometry.index?.count).toBe(6);
  });
});
