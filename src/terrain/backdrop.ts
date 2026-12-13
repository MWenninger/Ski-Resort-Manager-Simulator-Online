// Kulisse um die Karte: Der Berg setzt sich rundum fort, damit beim Herauszoomen keine Leere neben der Karte
// liegt. Reine Darstellung: Es gibt keine Simulation, kein Bauen und keinen Spielstand darauf. Die Höhe wächst aus dem
// Rand der Karte heraus (am Rand bitgleich zu `heightAt`), fällt sanft ab, bekommt Hügel aus dem Seed und löst sich
// im Dunst auf (Randfaktor aus atmosphere.ts; keine eigene Blende mehr).
//
// Seit 1.6.11 (Nebel-Prüfung im Browser): Die Form hinter dem Seiten- und Gipfelrand ist die am Rand **gespiegelte** Karte
// (vorher die Randlinie stur nach außen verlängert: Gipfel am oberen Rand wurden zu langen Prismen mit senkrechten Wänden);
// der Boden ist glatt schattiert mit Farben je Eckpunkt (vorher je 40-m-Zelle flach: im Dunst sichtbare Treppenstufen), und
// ein Waldstreifen setzt den Wald der Karte am Rand fort und läuft nach außen aus (vorher endete er in einer harten Linie).
import * as THREE from 'three';
import { HEX_ALPINE, HEX_FOREST, HEX_MEADOW, HEX_ROCK, HEX_STEEP_SNOW, HEX_VALLEY } from './colors';
import { createRng, deriveSeed } from '../core/rng';
import type { Terrain } from '../core/terrain';
import { setAtmospherePanorama } from '../render/atmosphere';
import { panoramaSpec } from '../render/sky-model';
import { MountainTerrain } from './generate';
import { groundColor } from './ground-render';
import { MESH_CELL_TRIANGLES } from './mesh-grid';
import { clamp, createNoise2D, fbm, ridged, smoothstep } from './noise';
import { createForestDensity } from './trees';

/**
 * Breite der Kulisse um die Karte (m). Der Randnebel ist `EDGE_FOG_FULL` (600 m) hinter dem Kartenende vollständig; mit
 * 1.200 m bleibt eine Reserve von 600 m, in der die Kulisse schon genau der Himmel ist und der Ring nie sichtbar endet.
 */
export const BACKDROP_RING = 1200;
/** Kantenlänge der Dreiecke (m); teilt die Karte und den Ring ohne Rest und trifft jeden zweiten Punkt des Karten-Meshes. */
export const BACKDROP_STEP = 40;
/** Mittlerer Abstand der Baumkandidaten im Fernwald (m). */
const TREE_SPACING = 90;
/**
 * Waldstreifen am Kartenrand: Raster wie der Wald der Karte (`TREE_SPACING` in trees.ts), Dichte aus der gespiegelten Karte,
 * nach außen über `EDGE_FOREST_BAND` m auf 0 auslaufend (dort ist der Randfaktor schon 1, die Kulisse ist Himmel).
 */
const EDGE_FOREST_SPACING = 10.5;
const EDGE_FOREST_BAND = 600;
/** Bis zu diesem Abstand vom Kartenrand (m) geht die Bodenfarbe von der Farbe der Karte (gespiegelt) in die Kulissenfarbe über. */
const EDGE_COLOR_BLEND = 600;

const COLOR_VALLEY = new THREE.Color(HEX_VALLEY);
const COLOR_FOREST = new THREE.Color(HEX_FOREST);
const COLOR_MEADOW = new THREE.Color(HEX_MEADOW);
const COLOR_ALPINE = new THREE.Color(HEX_ALPINE);
const COLOR_STEEP = new THREE.Color(HEX_STEEP_SNOW);
const COLOR_ROCK = new THREE.Color(HEX_ROCK);

/**
 * Punkt der Karte, dessen Form die Kulisse an (x, z) zeigt: an den Seiten und hinter dem Gipfelrand (−z) am Kartenrand
 * gespiegelt, vor dem Talrand (+z) festgehalten (das flache Tal läuft eben weiter; gespiegelt stiege es vor der Kamera an).
 * Innerhalb der Karte der Punkt selbst.
 */
export function backdropSource(terrain: Pick<Terrain, 'width' | 'depth'>, x: number, z: number): { x: number; z: number } {
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  const mx = x > halfX ? 2 * halfX - x : x < -halfX ? -2 * halfX - x : x;
  const mz = z < -halfZ ? -2 * halfZ - z : z;
  return { x: clamp(mx, -halfX, halfX), z: clamp(mz, -halfZ, halfZ) };
}

/**
 * Höhenfunktion der Kulisse: am Kartenrand gleich `heightAt`, nach außen sanft abfallend mit Hügeln.
 * Die Form kommt aus der gespiegelten Grundhöhe (`backdropSource`, ohne Terraforming), aufgesetzt auf die Randhöhe: Am Rand ist der
 * Zuschlag genau 0, Terraforming am Rand verschiebt die Kulisse mit (Neuaufbau über `touchesMapEdge`), weiter innen nicht.
 * Vorher wurde die Randhöhe senkrecht zum Rand verlängert; Gipfel am oberen Rand (Spitzen bei z ≈ −2.000 bis −2.080) wurden so zu
 * 1,2 km langen Prismen mit Steilwänden, die neben und hinter den Gipfeln als verschmierte Flanken im Dunst standen.
 */
export function createBackdropHeight(terrain: Terrain, seed: number): (x: number, z: number) => number {
  const noise = createNoise2D(deriveSeed(seed, 'backdrop'));
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  const floor = terrain.minHeight - 10;
  return (x, z) => {
    const cx = clamp(x, -halfX, halfX);
    const cz = clamp(z, -halfZ, halfZ);
    const d = Math.hypot(x - cx, z - cz);
    const edge = terrain.heightAt(cx, cz);
    if (d === 0) return edge;
    const source = backdropSource(terrain, x, z);
    const shape = terrain.baseHeightAt(source.x, source.z) - terrain.baseHeightAt(cx, cz);
    const ramp = smoothstep(0, 600, d);
    const hills = 150 * fbm(noise, x / 1500, z / 1500, 4) + 260 * (ridged(noise, x / 1900 + 5, z / 1900 - 3, 4) - 0.3);
    return Math.max(floor, edge + shape + hills * ramp - 0.06 * d);
  };
}

/** Änderungsbereich in Metern (wie `terrainChanged.bounds`). */
interface EdgeRegion {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

/**
 * Berührt einer der Änderungsbereiche den Kartenrand (näher als `BACKDROP_STEP`)? Nur dann ändert sich die Randhöhe, aus der
 * die Kulisse wächst; Änderungen weiter innen lassen sie unberührt.
 */
export function touchesMapEdge(terrain: Pick<Terrain, 'width' | 'depth'>, regions: readonly EdgeRegion[]): boolean {
  const halfX = terrain.width / 2 - BACKDROP_STEP;
  const halfZ = terrain.depth / 2 - BACKDROP_STEP;
  return regions.some((r) => r.x0 <= -halfX || r.x1 >= halfX || r.z0 <= -halfZ || r.z1 >= halfZ);
}

export interface Backdrop {
  /** Fernwald ein- oder ausblenden (Höhenprofil-Modus). */
  setTreesVisible(visible: boolean): void;
  /** Tauscht das Bodenmaterial der Kulisse (Qualitätswechsel); das Material gehört dem Aufrufer. */
  setGroundMaterial(material: THREE.Material): void;
  dispose(): void;
}

/**
 * Bodennetz der Kulisse: alle Zellen des Rings (die Karte selbst bleibt leer); Höhen aus `heightAt`, Dreiecke wie in
 * `MESH_CELL_TRIANGLES`. Gemeinsame Eckpunkte (Index-Puffer) mit Farbe je Eckpunkt und glatten Normalen: Flach schattierte
 * 40-m-Dreiecke mit einer Farbe je Zelle zeigten sich im halb deckenden Dunst als grobe Treppenstufen (Nebel-Prüfung 1.6.11).
 * Nah am Rand geht die Farbe von der Bodenfarbe der Karte am Spiegelpunkt (`groundColor`) in die Kulissenfarbe über, damit
 * Waldboden und Matte über den Rand weiterlaufen.
 */
function buildBackdropGround(
  scene: THREE.Scene,
  terrain: Terrain,
  heightAt: (x: number, z: number) => number,
  density: (x: number, z: number) => number,
  material: THREE.Material,
): THREE.Mesh {
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  const outerX = halfX + BACKDROP_RING;
  const outerZ = halfZ + BACKDROP_RING;
  const cellsX = Math.round((outerX * 2) / BACKDROP_STEP);
  const cellsZ = Math.round((outerZ * 2) / BACKDROP_STEP);
  const innerX = Math.round(terrain.width / BACKDROP_STEP);
  const innerZ = Math.round(terrain.depth / BACKDROP_STEP);
  const loX = Math.round((cellsX - innerX) / 2); // erste und letzte Zelle der Karte im Raster
  const loZ = Math.round((cellsZ - innerZ) / 2);
  const w = cellsX + 1;
  const rows = cellsZ + 1;
  const heights = new Float32Array(w * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < w; i++) heights[j * w + i] = heightAt(-outerX + i * BACKDROP_STEP, -outerZ + j * BACKDROP_STEP);
  }
  const insideMap = (i: number, j: number): boolean => i >= loX && i < loX + innerX && j >= loZ && j < loZ + innerZ;
  const mountain = terrain instanceof MountainTerrain ? terrain : null;
  const color = new THREE.Color();
  const mapColor = new THREE.Color();
  const treeLine = terrain.treeLine;
  // Kulissenfarbe nach Höhe und Gefälle; Übergänge stetig (harte Schwellen zeichneten das Raster nach).
  const colorAt = (y: number, slope: number): void => {
    color.copy(COLOR_VALLEY).lerp(COLOR_FOREST, smoothstep(terrain.minHeight + 40, terrain.minHeight + 100, y));
    color.lerp(COLOR_MEADOW, smoothstep(treeLine - 80, treeLine, y));
    color.lerp(COLOR_ALPINE, smoothstep(treeLine, treeLine + 400, y));
    color.lerp(COLOR_STEEP, clamp((slope - 0.45) * 1.5, 0, 1));
    color.lerp(COLOR_ROCK, smoothstep(0.9, 1.4, slope));
  };
  /** Gefälle am Rasterpunkt aus zentralen Differenzen (am Ringrand einseitig). */
  const slopeOf = (i: number, j: number): number => {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(cellsX, i + 1);
    const j0 = Math.max(0, j - 1);
    const j1 = Math.min(cellsZ, j + 1);
    const dx = (heights[j * w + i1]! - heights[j * w + i0]!) / ((i1 - i0) * BACKDROP_STEP);
    const dz = (heights[j1 * w + i]! - heights[j0 * w + i]!) / ((j1 - j0) * BACKDROP_STEP);
    return Math.hypot(dx, dz);
  };
  const positions = new Float32Array(w * rows * 3);
  const colors = new Float32Array(w * rows * 3);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < w; i++) {
      const x = -outerX + i * BACKDROP_STEP;
      const z = -outerZ + j * BACKDROP_STEP;
      const k = (j * w + i) * 3;
      positions[k] = x;
      positions[k + 1] = heights[j * w + i]!;
      positions[k + 2] = z;
      // Eckpunkte echt innerhalb der Karte gehören zu keinem Dreieck (Karte bleibt leer): keine Farbe nötig.
      if (i > loX && i < loX + innerX && j > loZ && j < loZ + innerZ) continue;
      colorAt(heights[j * w + i]!, slopeOf(i, j));
      const outside = Math.hypot(x - clamp(x, -halfX, halfX), z - clamp(z, -halfZ, halfZ));
      const blend = smoothstep(0, EDGE_COLOR_BLEND, outside);
      if (blend < 1) {
        const source = backdropSource(terrain, x, z);
        groundColor(terrain, mountain, density, source.x, source.z, mapColor);
        color.lerp(mapColor, 1 - blend);
      }
      colors[k] = color.r;
      colors[k + 1] = color.g;
      colors[k + 2] = color.b;
    }
  }
  const indices: number[] = [];
  for (let j = 0; j < cellsZ; j++) {
    for (let i = 0; i < cellsX; i++) {
      if (insideMap(i, j)) continue;
      for (const triangle of MESH_CELL_TRIANGLES) for (const [di, dj] of triangle.corners) indices.push((j + dj) * w + i + di);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  // Material vom Aufrufer (Dunst und Randfaktor: bis 600 m hinter dem Kartenende noch Geländeform, danach genau die
  // Himmelsfarbe; ab mittlerer Qualität dasselbe Schneematerial wie der Boden der Karte, damit am Rand keine Naht entsteht).
  const ground = new THREE.Mesh(geometry, material);
  ground.name = 'terrain-backdrop';
  ground.raycast = () => {}; // Maus-Picking trifft nur die Karte.
  scene.add(ground);
  return ground;
}

/** Fernwald der Kulisse: Kandidaten im Raster mit Versatz; Flecken aus Rauschen, nur unter der Baumgrenze und nicht zu steil. */
function buildBackdropForest(
  scene: THREE.Scene,
  terrain: Terrain,
  seed: number,
  heightAt: (x: number, z: number) => number,
  density: (x: number, z: number) => number,
  treeGeometry: THREE.BufferGeometry,
  treeMaterial: THREE.Material,
): THREE.InstancedMesh {
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  const outerX = halfX + BACKDROP_RING;
  const outerZ = halfZ + BACKDROP_RING;
  const treeLine = terrain.treeLine;
  const noise = createNoise2D(deriveSeed(seed, 'backdrop-forest'));
  const matrices: THREE.Matrix4[] = [];
  const shades: number[] = [];
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  // Waldstreifen am Rand: setzt den Wald der Karte fort (Raster, Größe und Dichte wie dort, Dichte am Spiegelpunkt) und dünnt
  // nach außen aus. Ohne ihn endete der dichte Wald am Kartenrand in einer geraden Kante (Nebel-Prüfung 1.6.11). Eigener
  // Zufallsstrom; jeder Kandidat zieht immer gleich viele Zahlen. Die Bäume der Karte selbst bleiben unberührt.
  const rng = createRng(deriveSeed(seed, 'backdrop-edge-forest'));
  const edgeX = halfX + EDGE_FOREST_BAND;
  const edgeZ = halfZ + EDGE_FOREST_BAND;
  for (let z = -edgeZ; z < edgeZ; z += EDGE_FOREST_SPACING) {
    for (let x = -edgeX; x < edgeX; x += EDGE_FOREST_SPACING) {
      // Zellen ganz innerhalb der Karte überspringen (ohne Zufallszahlen: die Folge hängt nur am Raster, nicht an der Karte).
      if (x > -halfX && x + EDGE_FOREST_SPACING < halfX && z > -halfZ && z + EDGE_FOREST_SPACING < halfZ) continue;
      const px = x + rng.next() * EDGE_FOREST_SPACING;
      const pz = z + rng.next() * EDGE_FOREST_SPACING;
      const roll = rng.next();
      const sizeRoll = rng.next();
      const turn = rng.next() * Math.PI * 2;
      const shade = rng.next();
      const outside = Math.hypot(px - clamp(px, -halfX, halfX), pz - clamp(pz, -halfZ, halfZ));
      if (outside <= 0 || outside >= EDGE_FOREST_BAND) continue;
      const fade = 1 - smoothstep(0, EDGE_FOREST_BAND, outside);
      if (roll >= fade) continue;
      const source = backdropSource(terrain, px, pz);
      if (roll >= fade * density(source.x, source.z)) continue;
      const py = heightAt(px, pz);
      // Größe wie im Wald der Karte (`TreeField`: 0,75 bis 1,35, zur Baumgrenze bis 35 % kleiner).
      const s = (0.75 + 0.6 * sizeRoll) * (1 - 0.35 * smoothstep(treeLine - 250, treeLine, py));
      position.set(px, py - 0.5 * s, pz);
      rotation.setFromAxisAngle(up, turn);
      scale.set(s, s * (0.9 + 0.25 * shade), s);
      matrices.push(new THREE.Matrix4().compose(position, rotation, scale));
      shades.push(0.82 + 0.3 * shade);
    }
  }

  for (let z = -outerZ + TREE_SPACING / 2; z < outerZ; z += TREE_SPACING) {
    for (let x = -outerX + TREE_SPACING / 2; x < outerX; x += TREE_SPACING) {
      const jx = noise(x * 0.9, z * 0.9);
      const jz = noise(z * 0.9 + 40, x * 0.9 - 40);
      const px = x + jx * TREE_SPACING * 0.4;
      const pz = z + jz * TREE_SPACING * 0.4;
      if (Math.abs(px) < halfX + 20 && Math.abs(pz) < halfZ + 20) continue;
      const patch = fbm(noise, px / 700, pz / 700, 3);
      if (patch < -0.05) continue;
      const py = heightAt(px, pz);
      if (py > treeLine - 120) continue;
      const slope = Math.hypot(heightAt(px + 20, pz) - py, heightAt(px, pz + 20) - py) / 20;
      if (slope > 0.7) continue;
      const s = 1.5 + 0.6 * (jx * 0.5 + 0.5);
      position.set(px, py - 0.5 * s, pz);
      rotation.setFromAxisAngle(up, jz * Math.PI);
      scale.set(s, s, s);
      matrices.push(new THREE.Matrix4().compose(position, rotation, scale));
      shades.push(0.82 + 0.3 * (jz * 0.5 + 0.5));
    }
  }
  const forest = new THREE.InstancedMesh(treeGeometry, treeMaterial, Math.max(1, matrices.length));
  forest.name = 'terrain-backdrop-trees';
  forest.frustumCulled = false;
  forest.raycast = () => {};
  forest.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, matrices.length) * 3), 3);
  const shade = new THREE.Color();
  matrices.forEach((matrix, k) => {
    forest.setMatrixAt(k, matrix);
    forest.setColorAt(k, shade.setRGB(shades[k]!, shades[k]!, shades[k]!));
  });
  forest.count = matrices.length;
  scene.add(forest);
  return forest;
}

/** Baut Boden und Fernwald der Kulisse in die Szene. Der Fernwald besteht aus Bildtafeln (`treeGeometry` = Viereck, `treeMaterial` = Billboard-Material aus `billboard.ts`); beides wird nicht freigegeben. */
export function createBackdrop(
  scene: THREE.Scene,
  terrain: Terrain,
  seed: number,
  treeGeometry: THREE.BufferGeometry,
  treeMaterial: THREE.Material,
  groundMaterial: THREE.Material,
): Backdrop {
  const heightAt = createBackdropHeight(terrain, seed);
  const density = createForestDensity(terrain, seed);
  const ground = buildBackdropGround(scene, terrain, heightAt, density, groundMaterial);
  const forest = buildBackdropForest(scene, terrain, seed, heightAt, density, treeGeometry, treeMaterial);
  // Fernberge: keine Netze, sondern Teil der Himmelsfunktion (render/sky-model.ts); hier nur die Seed-Werte setzen.
  setAtmospherePanorama(panoramaSpec(seed, terrain.minHeight, terrain.maxHeight, terrain.treeLine));
  return {
    setTreesVisible(visible) {
      forest.visible = visible;
    },
    setGroundMaterial(material) {
      ground.material = material;
    },
    dispose() {
      scene.remove(ground, forest);
      setAtmospherePanorama(null);
      ground.geometry.dispose();
      forest.dispose();
    },
  };
}
