// Geländefolgende Flächen als Geometrie: ein Band entlang eines Linienzugs (Piste, Straße) und ein
// Rechteckraster (Parkplatz, Dorfzone). Vorher je zweimal von Hand geschrieben. Reine Geometrie (Three.js), liest nur die Höhe.
import * as THREE from 'three';
import { pointAlongPolyline, polylineLength } from '../core/geometry';
import type { Vec2 } from '../core/state';

/** Abstand der Querschnitte entlang eines Bandes (m). */
export const RIBBON_ROW_SPACING = 6;

/** Nur die Höhenfunktion des Geländes wird gebraucht. */
export interface HeightSource {
  heightAt(x: number, z: number): number;
}

export interface RibbonSpec {
  /** Mittellinie des Bandes. */
  readonly points: readonly Vec2[];
  readonly terrain: HeightSource;
  /** Höhe über dem Gelände gegen Flackern (m). */
  readonly lift: number;
  /** Querversatz je Spalte von der Mittellinie (m); positiv zeigt in Richtung (tz, −tx) der Zeichenrichtung. */
  readonly offsets: readonly number[];
  /** Paare benachbarter Spalten, zwischen denen Flächen entstehen. */
  readonly quads: ReadonlyArray<readonly [number, number]>;
  /** Farbe je Spalte (Scheitelpunktfarben); ohne sie hat die Geometrie kein `color`-Attribut. */
  readonly colors?: readonly THREE.Color[];
  /** Je Scheitelpunkt Zusatzhöhe `dy` (m) und Helligkeitsfaktor `shade` (nur mit `colors`); Standard: keine Änderung. */
  readonly vary?: (row: number, column: number) => { readonly dy: number; readonly shade: number };
  /** Abstand der Querschnitte (m), Standard `RIBBON_ROW_SPACING`. */
  readonly spacing?: number;
}

/** Band entlang eines Linienzugs, dem Gelände folgend, mit berechneten Normalen und Hüllkugel. */
export function ribbonGeometry(spec: RibbonSpec): THREE.BufferGeometry {
  const { points, terrain, lift, offsets, quads, colors, vary } = spec;
  const columnCount = offsets.length;
  const length = polylineLength(points);
  const rows = Math.max(1, Math.ceil(length / (spec.spacing ?? RIBBON_ROW_SPACING)));
  const centers = [];
  for (let i = 0; i <= rows; i++) centers.push(pointAlongPolyline(points, (i * length) / rows).point);

  const positions = new Float32Array((rows + 1) * columnCount * 3);
  const colorValues = colors ? new Float32Array(positions.length) : null;
  for (let i = 0; i <= rows; i++) {
    const before = centers[Math.max(0, i - 1)];
    const after = centers[Math.min(rows, i + 1)];
    const center = centers[i];
    if (!before || !after || !center) continue;
    const tx = after.x - before.x;
    const tz = after.z - before.z;
    const norm = Math.hypot(tx, tz) || 1;
    const sideX = tz / norm;
    const sideZ = -tx / norm;
    for (let c = 0; c < columnCount; c++) {
      const offset = offsets[c] ?? 0;
      const x = center.x + sideX * offset;
      const z = center.z + sideZ * offset;
      const o = (i * columnCount + c) * 3;
      const change = vary?.(i, c);
      positions[o] = x;
      positions[o + 1] = terrain.heightAt(x, z) + lift + (change ? change.dy : 0);
      positions[o + 2] = z;
      const color = colors?.[c];
      if (colorValues && color) {
        const shade = change ? change.shade : 1;
        colorValues[o] = Math.min(1, color.r * shade);
        colorValues[o + 1] = Math.min(1, color.g * shade);
        colorValues[o + 2] = Math.min(1, color.b * shade);
      }
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < rows; i++) {
    for (const [a, b] of quads) {
      const a0 = i * columnCount + a;
      const b0 = i * columnCount + b;
      const a1 = (i + 1) * columnCount + a;
      const b1 = (i + 1) * columnCount + b;
      indices.push(a0, a1, b0, b0, a1, b1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (colorValues) geometry.setAttribute('color', new THREE.BufferAttribute(colorValues, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Rechteck auf dem Gelände (Weltkoordinaten x/z). */
export interface GridRect {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

export interface GridOptions {
  /** Normalen und Hüllkugel berechnen (für beleuchtete Flächen); Standard ja. */
  readonly shaded?: boolean;
}

/**
 * Rechteckflächen als Dreiecksraster der Weite `cell` (m), dem Gelände folgend und `lift` darüber, alle Rechtecke in einer
 * Geometrie. Die Dreiecke zeigen nach oben (Blick von +y).
 */
export function terrainGridGeometry(rects: readonly GridRect[], cell: number, terrain: HeightSource, lift: number, options: GridOptions = {}): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const rect of rects) {
    const nx = Math.max(1, Math.round((rect.x1 - rect.x0) / cell));
    const nz = Math.max(1, Math.round((rect.z1 - rect.z0) / cell));
    const base = positions.length / 3;
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const x = rect.x0 + ((rect.x1 - rect.x0) * i) / nx;
        const z = rect.z0 + ((rect.z1 - rect.z0) * j) / nz;
        positions.push(x, terrain.heightAt(x, z) + lift, z);
      }
    }
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = base + j * (nx + 1) + i;
        const b = a + 1;
        const c = a + nx + 1;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  if (options.shaded ?? true) {
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  return geometry;
}
