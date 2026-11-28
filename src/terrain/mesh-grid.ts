// Raster des sichtbaren Gelände-Meshes. Reine Rechnung, damit Tests prüfen können,
// dass das Mesh zu heightAt passt (sonst schweben Lifte und Gäste).
import type { Terrain } from '../core/terrain';

/** Kantenlänge der Mesh-Dreiecke in Metern (gröber als das Rechenraster). */
export const MESH_STEP = 20;

/**
 * Zerlegung einer Rasterzelle in zwei Dreiecke entlang der Diagonale (i, j)–(i+1, j+1): die einzige Quelle für die Kachel-Geometrie
 * (`buildGroundTile` in ground-render.ts), die Kulisse (backdrop.ts) und `meshHeightAt`. `corners` sind Eckpunkte als Versatz
 * (di, dj) gegen den Uhrzeigersinn von oben gesehen, `centroid` der Schwerpunkt in Dritteln der Zellkante (x, z).
 * Index 0 = Dreieck unter der Diagonale (tx ≥ tz), Index 1 = darüber.
 */
export const MESH_CELL_TRIANGLES = [
  { corners: [[0, 0], [1, 1], [1, 0]], centroid: [2, 1] },
  { corners: [[0, 0], [0, 1], [1, 1]], centroid: [1, 2] },
] as const;

/** Welches Dreieck einer Zelle (Index in `MESH_CELL_TRIANGLES`) den Punkt mit den Zellanteilen (tx, tz) enthält. */
export function meshTriangleIndex(tx: number, tz: number): 0 | 1 {
  return tx >= tz ? 0 : 1;
}

/**
 * Höhe des Meshes an (x, z): Jede Rasterzelle ist entlang der Diagonale
 * (i, j)–(i+1, j+1) in zwei Dreiecke geteilt (`MESH_CELL_TRIANGLES`), genau wie die Kacheln in ground-render.ts.
 */
export function meshHeightAt(terrain: Terrain, x: number, z: number): number {
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  const cellsX = Math.round(terrain.width / MESH_STEP);
  const cellsZ = Math.round(terrain.depth / MESH_STEP);
  const fx = Math.min(Math.max((x + halfX) / MESH_STEP, 0), cellsX);
  const fz = Math.min(Math.max((z + halfZ) / MESH_STEP, 0), cellsZ);
  const i = Math.min(Math.floor(fx), cellsX - 1);
  const j = Math.min(Math.floor(fz), cellsZ - 1);
  const tx = fx - i;
  const tz = fz - j;
  const at = (ii: number, jj: number): number => terrain.heightAt(-halfX + ii * MESH_STEP, -halfZ + jj * MESH_STEP);
  const h00 = at(i, j);
  const h11 = at(i + 1, j + 1);
  if (meshTriangleIndex(tx, tz) === 0) {
    // Dreieck (i,j), (i+1,j), (i+1,j+1)
    const h10 = at(i + 1, j);
    return h00 + (h10 - h00) * tx + (h11 - h10) * tz;
  }
  // Dreieck (i,j), (i,j+1), (i+1,j+1)
  const h01 = at(i, j + 1);
  return h00 + (h01 - h00) * tz + (h11 - h01) * tx;
}
