// Raster des sichtbaren Gelände-Meshes. Reine Rechnung, damit Tests prüfen können,
// dass das Mesh zu heightAt passt (sonst schweben Lifte und Gäste).
import type { Terrain } from '../core/terrain';
import { smoothstep } from '../core/math';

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

// ---------------------------------------------------------------------------------------------------------------------
// Feines Gelände um den Fahrer: 3 × 3 Boden-Kacheln im 10-m-Netz statt 20 m. Knotenhöhen per Geomorph-Rampe:
// g = heightAt + w · (meshHeightAt − heightAt), w = 1 am Rand des Fein-Bereichs (dort liegt die Fläche exakt auf dem 20-m-Netz,
// also kein Riss zur Grobkachel und zur Kulisse), über `FINE_RAMP` m nach innen weich auf 0 (reine 10-m-Fläche aus heightAt).
// Gemessen: Randabweichung 0, Zusatzneigung durch die Mischung höchstens 0,04.

/** Kantenlänge einer Boden-Kachel in Mesh-Zellen (20 Zellen = 400 m); Grob- und Fein-Kacheln teilen dieses Raster. */
export const GROUND_TILE_CELLS = 20;
/** Kantenlänge einer Boden-Kachel in Metern. */
export const GROUND_TILE_SIZE = GROUND_TILE_CELLS * MESH_STEP;
/** Kantenlänge der Dreiecke im Fein-Bereich (m); halbes `MESH_STEP`, damit jeder 20-m-Knoten auch ein Fein-Knoten ist. */
export const FINE_STEP = MESH_STEP / 2;
/** Breite der Geomorph-Rampe vom Rand des Fein-Bereichs nach innen (m). */
export const FINE_RAMP = 150;
/** Kacheln je Richtung im Fein-Bereich (3 × 3 um die Kachel des Fahrers). */
export const FINE_TILES_ACROSS = 3;

/** Fein-Bereich: Kachelbereich (einschließlich) und sein Rechteck in Metern. */
export interface FineArea {
  readonly ti0: number;
  readonly tj0: number;
  readonly ti1: number;
  readonly tj1: number;
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

function tileCounts(terrain: Terrain): { tilesX: number; tilesZ: number; cellsX: number; cellsZ: number } {
  const cellsX = Math.round(terrain.width / MESH_STEP);
  const cellsZ = Math.round(terrain.depth / MESH_STEP);
  return { cellsX, cellsZ, tilesX: Math.ceil(cellsX / GROUND_TILE_CELLS), tilesZ: Math.ceil(cellsZ / GROUND_TILE_CELLS) };
}

/** Kachel (ti, tj), in der der Punkt liegt (außerhalb der Karte auf die Randkachel begrenzt). */
export function groundTileOf(terrain: Terrain, x: number, z: number): { ti: number; tj: number } {
  const { tilesX, tilesZ } = tileCounts(terrain);
  const ti = Math.min(tilesX - 1, Math.max(0, Math.floor((x + terrain.width / 2) / GROUND_TILE_SIZE)));
  const tj = Math.min(tilesZ - 1, Math.max(0, Math.floor((z + terrain.depth / 2) / GROUND_TILE_SIZE)));
  return { ti, tj };
}

/**
 * Fein-Bereich um (x, z): 3 × 3 Kacheln mit der Kachel des Punkts in der Mitte; am Kartenrand wird das Fenster nach innen
 * geschoben (immer 3 × 3, solange die Karte groß genug ist). Das Rechteck endet an Kachelgrenzen bzw. am Kartenrand.
 */
export function fineFocusTiles(terrain: Terrain, x: number, z: number): FineArea {
  const { tilesX, tilesZ, cellsX, cellsZ } = tileCounts(terrain);
  const { ti, tj } = groundTileOf(terrain, x, z);
  const half = Math.floor(FINE_TILES_ACROSS / 2);
  const ti0 = Math.max(0, Math.min(ti - half, tilesX - FINE_TILES_ACROSS));
  const tj0 = Math.max(0, Math.min(tj - half, tilesZ - FINE_TILES_ACROSS));
  const ti1 = Math.min(tilesX - 1, ti0 + FINE_TILES_ACROSS - 1);
  const tj1 = Math.min(tilesZ - 1, tj0 + FINE_TILES_ACROSS - 1);
  const x0 = -terrain.width / 2 + ti0 * GROUND_TILE_SIZE;
  const z0 = -terrain.depth / 2 + tj0 * GROUND_TILE_SIZE;
  const x1 = -terrain.width / 2 + Math.min(cellsX, (ti1 + 1) * GROUND_TILE_CELLS) * MESH_STEP;
  const z1 = -terrain.depth / 2 + Math.min(cellsZ, (tj1 + 1) * GROUND_TILE_CELLS) * MESH_STEP;
  return { ti0, tj0, ti1, tj1, x0, z0, x1, z1 };
}

/** Gleicher Fein-Bereich (Kachelbereich)? */
export function sameFineArea(a: FineArea | null, b: FineArea | null): boolean {
  if (!a || !b) return a === b;
  return a.ti0 === b.ti0 && a.tj0 === b.tj0 && a.ti1 === b.ti1 && a.tj1 === b.tj1;
}

/** Liegt (x, z) im Rechteck des Fein-Bereichs (Rand eingeschlossen)? */
export function insideFineArea(area: FineArea, x: number, z: number): boolean {
  return x >= area.x0 && x <= area.x1 && z >= area.z0 && z <= area.z1;
}

/**
 * Gewicht der Rampe an (x, z): 1 am Rand des Bereichs und außerhalb (Fläche = 20-m-Netz), 0 ab `FINE_RAMP` m im Inneren
 * (Fläche = 10-m-Netz aus heightAt). Gilt an allen vier Seiten, auch am Kartenrand (dort setzt die Kulisse am 20-m-Netz an).
 */
export function fineRampWeight(area: FineArea, x: number, z: number): number {
  const d = Math.min(x - area.x0, area.x1 - x, z - area.z0, area.z1 - z);
  return 1 - smoothstep(0, FINE_RAMP, d);
}

/** Gewicht der Rampe als Funktion (für Tests austauschbar, z. B. überall 1). */
export type FineWeight = (area: FineArea, x: number, z: number) => number;

/**
 * Höhe des Fein-Knotens (ix, iz) im globalen 10-m-Raster (x = −width/2 + ix · FINE_STEP): einzige Quelle für die Fein-Kacheln
 * (`buildFineGroundTile`) und `fineMeshHeightAt`. Das Gewicht gilt am Knoten, nicht am Abfragepunkt, damit die Rechenfläche
 * genau die gezeichneten Dreiecke ist.
 */
export function fineNodeHeight(terrain: Terrain, area: FineArea, ix: number, iz: number, weight: FineWeight = fineRampWeight): number {
  const x = -terrain.width / 2 + ix * FINE_STEP;
  const z = -terrain.depth / 2 + iz * FINE_STEP;
  const h = terrain.heightAt(x, z);
  const w = weight(area, x, z);
  if (w <= 0) return h;
  return h + w * (meshHeightAt(terrain, x, z) - h);
}

/**
 * Höhe der gezeichneten Fläche mit Fein-Bereich: innerhalb des Bereichs die 10-m-Dreiecke (Zerlegung `MESH_CELL_TRIANGLES`,
 * Knoten `fineNodeHeight`), außerhalb `meshHeightAt`. Am Rand stimmen beide überein (w = 1).
 */
export function fineMeshHeightAt(terrain: Terrain, area: FineArea, x: number, z: number, weight: FineWeight = fineRampWeight): number {
  if (!insideFineArea(area, x, z)) return meshHeightAt(terrain, x, z);
  return fineHeightFromNodes(terrain, area, x, z, (ix, iz) => fineNodeHeight(terrain, area, ix, iz, weight));
}

/**
 * Dreiecks-Interpolation im Fein-Bereich aus Knotenhöhen `node(ix, iz)` (globale 10-m-Indizes). Gemeinsam für `fineMeshHeightAt`
 * und den Zwischenspeicher `createFineHeightCache`: dieselbe Rechnung in derselben Reihenfolge, also bitgleiche Ergebnisse.
 */
function fineHeightFromNodes(terrain: Terrain, area: FineArea, x: number, z: number, node: (ix: number, iz: number) => number): number {
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  // Zellen nur innerhalb des Bereichs wählen (am oberen/rechten Rand die letzte Zelle davor).
  const ixMin = Math.round((area.x0 + halfX) / FINE_STEP);
  const izMin = Math.round((area.z0 + halfZ) / FINE_STEP);
  const ixMax = Math.round((area.x1 + halfX) / FINE_STEP);
  const izMax = Math.round((area.z1 + halfZ) / FINE_STEP);
  const fx = (x + halfX) / FINE_STEP;
  const fz = (z + halfZ) / FINE_STEP;
  const i = Math.min(Math.max(Math.floor(fx), ixMin), ixMax - 1);
  const j = Math.min(Math.max(Math.floor(fz), izMin), izMax - 1);
  const tx = fx - i;
  const tz = fz - j;
  const h00 = node(i, j);
  const h11 = node(i + 1, j + 1);
  if (meshTriangleIndex(tx, tz) === 0) {
    const h10 = node(i + 1, j);
    return h00 + (h10 - h00) * tx + (h11 - h10) * tz;
  }
  const h01 = node(i, j + 1);
  return h00 + (h01 - h00) * tz + (h11 - h01) * tx;
}

/**
 * Höhe der gezeichneten Fläche mit Fein-Bereich wie `fineMeshHeightAt`, aber mit allen Knotenhöhen des Bereichs vorab berechnet
 * (W2a: Physik, Pistenband und Gäste fragen die Fläche sehr oft ab). Bitgleich zu `fineMeshHeightAt` mit derselben Gewichtsfunktion.
 * Gilt nur, solange sich das Gelände nicht ändert (nach Terraforming neu anlegen).
 */
export function createFineHeightCache(terrain: Terrain, area: FineArea, weight: FineWeight = fineRampWeight): (x: number, z: number) => number {
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  const ixMin = Math.round((area.x0 + halfX) / FINE_STEP);
  const izMin = Math.round((area.z0 + halfZ) / FINE_STEP);
  const ixMax = Math.round((area.x1 + halfX) / FINE_STEP);
  const izMax = Math.round((area.z1 + halfZ) / FINE_STEP);
  const w = ixMax - ixMin + 1;
  const nodes = new Float64Array(w * (izMax - izMin + 1));
  for (let iz = izMin; iz <= izMax; iz++) {
    for (let ix = ixMin; ix <= ixMax; ix++) nodes[(iz - izMin) * w + (ix - ixMin)] = fineNodeHeight(terrain, area, ix, iz, weight);
  }
  const node = (ix: number, iz: number): number => nodes[(iz - izMin) * w + (ix - ixMin)]!;
  return (x, z) => (insideFineArea(area, x, z) ? fineHeightFromNodes(terrain, area, x, z, node) : meshHeightAt(terrain, x, z));
}
