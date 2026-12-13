// Wald des Geländes (Darstellung): Vollmodelle nah, Mittelmodelle dahinter, Bildtafeln fern, Schneisen unter Bauten und Neubewertung nach Terraforming.
// Aus view.ts herausgelöst. Liest den Zustand, schreibt nie hinein.
// W1L-e (Version 2.5.3): drei Stufen statt zwei (vorher an hoch 520.000 bis 630.000 Dreiecke je Bild) und die Bäume liegen in Kacheln
// (je Kachel und Stufe ein InstancedMesh mit festem Umriss), damit three.js Kacheln außerhalb des Sichtkegels und der Schattenkarte nicht zeichnet.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ViewContext } from '../app/view';
import { getSettings, onSettingsChange, qualityProfile } from '../app/settings';
import { branchSnowMix } from './tree-snow';
import { hashUnitNumber } from '../core/hash';
import { createBillboardGeometry, createBillboardMaterial, createFirTexture } from './billboard';
import { createTreeFadeUniform, installTreeFade, setTreeFadeRange, TREE_FADE_BAND, TREE_FADE_BAND_INNER, type TreeFadeRole, type TreeFadeUniform } from './tree-fade';
import {
  BILLBOARD_TILE_SIZE,
  bucketTrees,
  createTileLayout,
  MESHES_PER_TILE,
  MID_TILE_SIZE,
  MODEL_TILE_SIZE,
  tileDistanceSquared,
  tileCoverage,
  treeLodLimits,
  treeLodMembership,
  treeLodRanges,
  type TileBuckets,
  type TileLayout,
} from './tree-lod';
import { clearingKey, computeClearing, TreeField, TreeIndex, type TreeSet } from './trees';
import { installAtmosphere } from '../render/atmosphere';
import type { Region } from './ground-render';

/** Einfärben eines Teils; mit `snow` liegt auf den Flächen (nach oben geneigt) Schnee, oben dichter als unten (`branchSnowMix`). */
function coloredPart(geometry: THREE.BufferGeometry, y: number, hex: number, snow = 0): THREE.BufferGeometry {
  const part = geometry.index ? geometry.toNonIndexed() : geometry;
  if (part !== geometry) geometry.dispose();
  part.translate(0, y, 0);
  part.computeVertexNormals();
  part.computeBoundingBox();
  const low = part.boundingBox!.min.y;
  const span = Math.max(1e-6, part.boundingBox!.max.y - low);
  const color = new THREE.Color(hex);
  const white = new THREE.Color(0xf4f8fc);
  const mixed = new THREE.Color();
  const count = part.getAttribute('position').count;
  const positions = part.getAttribute('position');
  const normals = part.getAttribute('normal');
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 3) {
    // Je Dreieck dicke Lage oder Anflug: Schnee auf etwa jeder zweiten, nach oben geneigten Fläche (feste Streuung, kein Zufall).
    const face = i / 3;
    const upward = snow > 0 && normals.getY(i) > 0.25;
    const heavy = (face * 7 + Math.floor(y * 3)) % 3 !== 0;
    for (let k = 0; k < 3; k++) {
      const pile = upward ? branchSnowMix(snow, (positions.getY(i + k) - low) / span, heavy) : 0;
      mixed.copy(color).lerp(white, pile);
      colors[(i + k) * 3] = mixed.r;
      colors[(i + k) * 3 + 1] = mixed.g;
      colors[(i + k) * 3 + 2] = mixed.b;
    }
  }
  part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  part.deleteAttribute('uv');
  return part;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('Baum-Geometrie konnte nicht zusammengefügt werden');
  merged.computeVertexNormals();
  return merged;
}

/**
 * Baumarten, Fuß bei y = 0, etwa 15 m hoch (für die Fernsicht leicht übertrieben):
 * Tanne = breit, drei Etagen mit Schnee auf den oberen Flächen und schneebedeckter Spitze;
 * Fichte = schlank und höher, vier schmale Etagen. Sieben- und sechseckige Kegel (wenige Dreiecke).
 */
function buildFirGeometry(): THREE.BufferGeometry {
  return mergeParts([
    coloredPart(new THREE.CylinderGeometry(0.5, 0.7, 2.6, 5, 1, true), 1.3, 0x5a3f2e),
    coloredPart(new THREE.ConeGeometry(4.6, 6.2, 7, 1, true), 4.9, 0x24503a, 0.75),
    coloredPart(new THREE.ConeGeometry(3.6, 5.6, 7, 1, true), 8.4, 0x2c5e41, 0.7),
    coloredPart(new THREE.ConeGeometry(2.5, 4.6, 7, 1, true), 11.6, 0x336a48, 0.65),
    coloredPart(new THREE.ConeGeometry(1.3, 2.8, 6, 1, false), 14.2, 0xf1f5f9),
  ]);
}

function buildSpruceGeometry(): THREE.BufferGeometry {
  return mergeParts([
    coloredPart(new THREE.CylinderGeometry(0.4, 0.6, 3.2, 5, 1, true), 1.6, 0x4f392b),
    coloredPart(new THREE.ConeGeometry(3.3, 5.4, 6, 1, true), 4.8, 0x1f4a38, 0.7),
    coloredPart(new THREE.ConeGeometry(2.8, 5.0, 6, 1, true), 8.0, 0x265340, 0.7),
    coloredPart(new THREE.ConeGeometry(2.2, 4.6, 6, 1, true), 11.0, 0x2d5e47, 0.65),
    coloredPart(new THREE.ConeGeometry(1.4, 4.0, 6, 1, false), 14.0, 0x346a50, 0.6),
  ]);
}

/**
 * Mittelstufe (W1L-e): zwei offene Kegel mit sechs Seiten (12 Dreiecke, ohne Stamm), gleiche Höhe, Farben und Schneeanteile wie das Vollmodell.
 * Sie steht von `FULL_RANGE_SHARE` bis `MID_RANGE_SHARE` der Nahreichweite (`tree-lod.ts`).
 */
function buildMidFirGeometry(): THREE.BufferGeometry {
  return mergeParts([
    coloredPart(new THREE.ConeGeometry(4.4, 7.8, 6, 1, true), 5.7, 0x28533c, 0.72),
    coloredPart(new THREE.ConeGeometry(2.9, 7.8, 6, 1, true), 11.7, 0x32674a, 0.85),
  ]);
}

function buildMidSpruceGeometry(): THREE.BufferGeometry {
  return mergeParts([
    coloredPart(new THREE.ConeGeometry(3.2, 8.2, 6, 1, true), 5.7, 0x224c39, 0.7),
    coloredPart(new THREE.ConeGeometry(2.2, 8.0, 6, 1, true), 12.0, 0x2c5c46, 0.7),
  ]);
}

/** Die Aufteilung der Stufen wird neu berechnet, wenn sich die Kamera so weit bewegt hat (m); um so viel überlappen sich auch die Bereiche der Stufen. */
const TREE_LOD_MOVE = 40;

/** Grenzen der Formvielfalt je Baum (Faktoren auf Breite und Höhe, Neigung in Bogenmaß = rund 3,4 Grad). */
export const TREE_WIDTH_MIN = 0.88;
export const TREE_WIDTH_MAX = 1.12;
export const TREE_HEIGHT_MIN = 0.92;
export const TREE_HEIGHT_MAX = 1.1;
export const TREE_LEAN_MAX = 0.06;

/** Alle Baum-Matrizen einmal vorberechnen; beim Freiräumen werden nur sichtbare kopiert. */
function buildTreeMatrices(trees: TreeSet): { matrices: Float32Array; colors: Float32Array } {
  const matrices = new Float32Array(trees.count * 16);
  const colors = new Float32Array(trees.count * 3);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const tiltAxis = new THREE.Vector3();
  const tilt = new THREE.Quaternion();
  for (let k = 0; k < trees.count; k++) {
    const s = trees.scale[k]!;
    const shade = trees.shade[k]!;
    const id = trees.id[k]!;
    // Formvielfalt, fest aus der Baum-Id (`hashUnitNumber`): Breite, Höhe und leichte Neigung um den Fuß; kostet weder Dreiecke noch Zeichenaufrufe.
    const width = TREE_WIDTH_MIN + (TREE_WIDTH_MAX - TREE_WIDTH_MIN) * hashUnitNumber(id, 11);
    const heightRoll = TREE_HEIGHT_MIN + (TREE_HEIGHT_MAX - TREE_HEIGHT_MIN) * hashUnitNumber(id, 12);
    const lean = TREE_LEAN_MAX * hashUnitNumber(id, 13);
    const leanDirection = hashUnitNumber(id, 14) * Math.PI * 2;
    position.set(trees.x[k]!, trees.y[k]! - 0.5 * s, trees.z[k]!);
    rotation.setFromAxisAngle(up, trees.rotation[k]!);
    tiltAxis.set(Math.cos(leanDirection), 0, Math.sin(leanDirection));
    tilt.setFromAxisAngle(tiltAxis, lean);
    rotation.premultiply(tilt);
    scale.set(s * width, s * (0.9 + 0.25 * shade) * heightRoll, s * width);
    matrix.compose(position, rotation, scale);
    matrix.toArray(matrices, k * 16);
    const v = 0.82 + 0.3 * shade;
    colors[k * 3] = v;
    colors[k * 3 + 1] = v;
    colors[k * 3 + 2] = v;
  }
  return { matrices, colors };
}

/** Geometrien, Materialien und Textur des Waldes; die Kulisse (backdrop.ts) nutzt die Bildtafeln mit. */
export interface ForestResources {
  /** Vollmodelle (0 = Tanne, 1 = Fichte) und Mittelmodelle (0 = Tanne, 1 = Fichte). */
  fullGeometries: THREE.BufferGeometry[];
  midGeometries: THREE.BufferGeometry[];
  /** Bildtafel-Viereck für die fernen Bäume und für den Fernwald der Kulisse. */
  farGeometry: THREE.BufferGeometry;
  /** Material der Kulisse jenseits des Kartenrands: Bildtafeln ohne Einblenden (keine Nahzone). */
  backdropMaterial: THREE.Material;
  /** Einblend-Uniformen: außen (Mittel → Bildtafel) und innen (Voll → Mittel). */
  treeFade: TreeFadeUniform;
  treeFadeInner: TreeFadeUniform;
  fullMaterial: THREE.MeshLambertMaterial;
  midMaterial: THREE.MeshLambertMaterial;
  billboardMaterial: THREE.Material;
  dispose(): void;
}

/** Material der Baummodelle (Vertexfarben, Dunst) mit dem Einblenden seiner Stufe. */
function createModelMaterial(role: TreeFadeRole, outer: TreeFadeUniform, inner: TreeFadeUniform): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  if (role === 'mid') installTreeFade(material, outer, 'mid', inner);
  else installTreeFade(material, inner, 'model');
  installAtmosphere(material, 'surface');
  return material;
}

export function createForestResources(): ForestResources {
  const fullGeometries = [buildFirGeometry(), buildSpruceGeometry()];
  const midGeometries = [buildMidFirGeometry(), buildMidSpruceGeometry()];
  const farGeometry = createBillboardGeometry();
  // Übergänge (1.4.10, 2.5.3): im inneren Band hinter der Nahzone der Vollmodelle blenden diese aus und die Mittelmodelle ein, im äußeren
  // Band hinter der Nahzone der Mittelmodelle diese aus und die Bildtafeln ein (Bildschirmraster-Muster, `tree-fade.ts`).
  const ranges = treeLodRanges(qualityProfile(getSettings().quality).treeNearRange);
  const treeFade = createTreeFadeUniform(ranges.midEnd, TREE_FADE_BAND);
  const treeFadeInner = createTreeFadeUniform(ranges.fullEnd, TREE_FADE_BAND_INNER);
  const fullMaterial = createModelMaterial('model', treeFade, treeFadeInner);
  const midMaterial = createModelMaterial('mid', treeFade, treeFadeInner);
  const firTexture = createFirTexture();
  const billboardMaterial = createBillboardMaterial(firTexture, treeFade);
  // Die Kulisse jenseits des Kartenrands hat keine Nahzone: eigene Bildtafeln ohne Einblenden.
  const backdropMaterial = createBillboardMaterial(firTexture);
  return {
    fullGeometries,
    midGeometries,
    farGeometry,
    backdropMaterial,
    treeFade,
    treeFadeInner,
    fullMaterial,
    midMaterial,
    billboardMaterial,
    dispose() {
      for (const geometry of [...fullGeometries, ...midGeometries, farGeometry]) geometry.dispose();
      fullMaterial.dispose();
      midMaterial.dispose();
      billboardMaterial.dispose();
      backdropMaterial.dispose();
      firTexture.dispose();
    },
  };
}

export interface Forest {
  /** Pro Bild: Schneisen neu berechnen, wenn sich Bauten geändert haben, und die Stufen neu verteilen, wenn die Kamera weit gewandert ist. */
  refresh(): void;
  /** Terraforming: Bäume in den Bereichen neu bewerten und den Wald neu aufbauen. */
  applyRegions(regions: readonly Region[]): void;
  /** Höhenprofil: Bäume aus- oder einblenden (nichts wird neu gebaut). */
  setTreesVisible(visible: boolean): void;
  dispose(): void;
}

/** Kachelung der Bäume: Raster, Baumlisten je Kachel und Umriss (Mitte und Radius einer Kugel um alle Bäume der Kachel, Reserve für Baumhöhe und Bildtafel). */
interface TreeTiles {
  layout: TileLayout;
  buckets: TileBuckets;
  /** Je Kachel: Mittelpunkt x, y, z und Radius der Hüllkugel (4 Werte). */
  spheres: Float32Array;
  /** Je Kachel: kleinste und größte Höhe der Bäume (2 Werte; leere Kachel: +∞, −∞). */
  heights: Float32Array;
}

/** Zusatz zur Hüllkugel: Baumhöhe (bis etwa 20 m bei Größe 1,3) und Breite der Bildtafel. */
const TILE_SPHERE_PADDING = 30;

function buildTiles(trees: TreeSet, size: number, terrainWidth: number, terrainDepth: number): TreeTiles {
  const layout = createTileLayout(terrainWidth, terrainDepth, size);
  const buckets = bucketTrees(layout, trees.count, trees.x, trees.z);
  const tiles = layout.cols * layout.rows;
  const spheres = new Float32Array(tiles * 4);
  const heights = new Float32Array(tiles * 2);
  for (let t = 0; t < tiles; t++) {
    let x0 = Infinity;
    let y0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let z1 = -Infinity;
    for (let i = buckets.start[t]!; i < buckets.start[t + 1]!; i++) {
      const k = buckets.order[i]!;
      x0 = Math.min(x0, trees.x[k]!);
      x1 = Math.max(x1, trees.x[k]!);
      y0 = Math.min(y0, trees.y[k]!);
      y1 = Math.max(y1, trees.y[k]!);
      z0 = Math.min(z0, trees.z[k]!);
      z1 = Math.max(z1, trees.z[k]!);
    }
    heights[t * 2] = y0;
    heights[t * 2 + 1] = y1;
    if (x0 > x1) continue; // leere Kachel: nie gezeichnet
    spheres[t * 4] = (x0 + x1) / 2;
    spheres[t * 4 + 1] = (y0 + y1) / 2;
    spheres[t * 4 + 2] = (z0 + z1) / 2;
    spheres[t * 4 + 3] = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + TILE_SPHERE_PADDING;
  }
  return { layout, buckets, spheres, heights };
}

export function createForest(ctx: ViewContext, resources: ForestResources): Forest {
  const { scene, terrain, game, camera } = ctx;
  const { fullGeometries, midGeometries, farGeometry, treeFade, treeFadeInner, fullMaterial, midMaterial, billboardMaterial } = resources;

  // Bäume: Kandidaten fest, nach Terraforming nur im Bereich neu bewertet.
  const field = new TreeField(terrain, game.state.seed);
  let trees: TreeSet = field.toSet();
  let treeIndex = new TreeIndex(trees);
  let matrices: Float32Array = new Float32Array(0);
  let colors: Float32Array = new Float32Array(0);
  /** Alle Wald-Meshes hängen in einer Gruppe (Höhenprofil blendet sie gemeinsam aus). */
  const group = new THREE.Group();
  group.name = 'terrain-trees-group';
  group.visible = !ctx.profile.active;
  scene.add(group);
  let modelTiles: TreeTiles = buildTiles(trees, MODEL_TILE_SIZE, terrain.width, terrain.depth);
  let midTiles: TreeTiles = buildTiles(trees, MID_TILE_SIZE, terrain.width, terrain.depth);
  let billboardTiles: TreeTiles = buildTiles(trees, BILLBOARD_TILE_SIZE, terrain.width, terrain.depth);
  /** Je Kachel der Vollmodelle (400 m) zwei Meshes (Index `kachel * 2 + art`), ebenso je Kachel der Mittelmodelle (800 m), je Bildtafel-Kachel eines; angelegt, sobald die Kachel etwas zeigt. */
  let modelMeshes: (THREE.InstancedMesh | undefined)[] = [];
  let midMeshes: (THREE.InstancedMesh | undefined)[] = [];
  let billboardMeshes: (THREE.InstancedMesh | undefined)[] = [];
  /** Art je Baum (fest aus der stabilen Kandidaten-Id, nicht aus dem Index im verdichteten Satz): jeder dritte Baum ist eine Fichte. */
  const speciesOf = (k: number): number => ((Math.imul(trees.id[k]!, 2654435761) >>> 16) % 3 === 0 ? 1 : 0);

  const disposeMeshes = (): void => {
    for (const mesh of [...modelMeshes, ...midMeshes, ...billboardMeshes]) {
      if (!mesh) continue;
      group.remove(mesh);
      mesh.dispose();
    }
    modelMeshes = [];
    midMeshes = [];
    billboardMeshes = [];
  };
  /** Je Bildtafel-Kachel: 1, wenn das Mesh schon alle Bäume der Kachel (ohne Geräumte) enthält. */
  let billboardSettled: Uint8Array = new Uint8Array(0);
  const buildForest = (): void => {
    trees = field.toSet();
    treeIndex = new TreeIndex(trees);
    const built = buildTreeMatrices(trees);
    matrices = built.matrices;
    colors = built.colors;
    disposeMeshes();
    modelTiles = buildTiles(trees, MODEL_TILE_SIZE, terrain.width, terrain.depth);
    midTiles = buildTiles(trees, MID_TILE_SIZE, terrain.width, terrain.depth);
    billboardTiles = buildTiles(trees, BILLBOARD_TILE_SIZE, terrain.width, terrain.depth);
    modelMeshes = new Array<THREE.InstancedMesh | undefined>(modelTiles.layout.cols * modelTiles.layout.rows * MESHES_PER_TILE).fill(undefined);
    midMeshes = new Array<THREE.InstancedMesh | undefined>(midTiles.layout.cols * midTiles.layout.rows * MESHES_PER_TILE).fill(undefined);
    billboardMeshes = new Array<THREE.InstancedMesh | undefined>(billboardTiles.layout.cols * billboardTiles.layout.rows).fill(undefined);
    billboardSettled = new Uint8Array(billboardMeshes.length);
  };
  buildForest();

  /** Legt das Mesh einer Kachel an (Platz für alle Bäume der Kachel, feste Hüllkugel, damit three.js die Kachel aussortieren kann). */
  const createTileMesh = (tiles: TreeTiles, tile: number, geometry: THREE.BufferGeometry, material: THREE.Material, castShadow: boolean): THREE.InstancedMesh => {
    const capacity = Math.max(1, tiles.buckets.start[tile + 1]! - tiles.buckets.start[tile]!);
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = 'terrain-trees';
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.raycast = () => {}; // Maus-Picking trifft nur den Boden.
    mesh.castShadow = castShadow;
    mesh.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(tiles.spheres[tile * 4]!, tiles.spheres[tile * 4 + 1]!, tiles.spheres[tile * 4 + 2]!),
      tiles.spheres[tile * 4 + 3]!,
    );
    mesh.count = 0;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };

  /** Kopiert Matrix und Farbe des Baums `k` in den Platz `slot` des Meshes. */
  const place = (mesh: THREE.InstancedMesh, slot: number, k: number): void => {
    (mesh.instanceMatrix.array as Float32Array).set(matrices.subarray(k * 16, k * 16 + 16), slot * 16);
    const colorArray = mesh.instanceColor!.array as Float32Array;
    colorArray[slot * 3] = colors[k * 3]!;
    colorArray[slot * 3 + 1] = colors[k * 3 + 1]!;
    colorArray[slot * 3 + 2] = colors[k * 3 + 2]!;
  };

  /** Setzt Zahl und Aktualisierungsbereich (nur die belegten Instanzen werden zur Grafikkarte geschickt). */
  const commit = (mesh: THREE.InstancedMesh, count: number): void => {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count === 0) return;
    for (const attribute of [mesh.instanceMatrix, mesh.instanceColor!]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  };

  /** Kennung der Bauten beim letzten Berechnen der Schneisen; `null` erzwingt eine Neuberechnung. */
  let lastKey: string | null = null;

  let cleared: Uint8Array = new Uint8Array(0);
  /** Kamerastandort der letzten Aufteilung in Stufen. */
  const lodPosition = new THREE.Vector3(Infinity, 0, 0);
  const counts = new Uint32Array(MESHES_PER_TILE);
  const distribute = (): void => {
    lodPosition.copy(camera.position);
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    const ranges = treeLodRanges(qualityProfile(getSettings().quality).treeNearRange);
    setTreeFadeRange(treeFadeInner, ranges.fullEnd, TREE_FADE_BAND_INNER);
    setTreeFadeRange(treeFade, ranges.midEnd, TREE_FADE_BAND);
    // Vollmodell bis Ende des inneren Bands, Mittelmodell von dessen Beginn bis Ende des äußeren Bands, Bildtafel ab Beginn des äußeren
    // Bands (alles mit Kamerabewegung als Reserve); im Band steht ein Baum in beiden Stufen, der Shader blendet nach dem genauen Abstand.
    const limits = treeLodLimits(ranges, TREE_LOD_MOVE);

    // Vollmodelle (werfen als einzige Schatten): nur Kacheln, die in Reichweite der Vollstufe liegen (der waagerechte Abstand ist nie größer als der wahre).
    const { layout, buckets } = modelTiles;
    const tileCount = layout.cols * layout.rows;
    for (let tile = 0; tile < tileCount; tile++) {
      const base = tile * MESHES_PER_TILE;
      counts.fill(0);
      if (tileDistanceSquared(layout, tile, cx, cz) < limits.fullMaxSquared) {
        for (let i = buckets.start[tile]!; i < buckets.start[tile + 1]!; i++) {
          const k = buckets.order[i]!;
          if (cleared[k] === 1) continue;
          const dx = trees.x[k]! - cx;
          const dy = trees.y[k]! - cy;
          const dz = trees.z[k]! - cz;
          if (!treeLodMembership(dx * dx + dy * dy + dz * dz, limits).full) continue;
          const species = speciesOf(k);
          const mesh = (modelMeshes[base + species] ??= createTileMesh(modelTiles, tile, fullGeometries[species]!, fullMaterial, true));
          place(mesh, counts[species]!++, k);
        }
      }
      for (let m = 0; m < MESHES_PER_TILE; m++) {
        const mesh = modelMeshes[base + m];
        if (mesh) commit(mesh, counts[m]!);
      }
    }

    // Mittelmodelle: größere Kacheln (weniger Zeichenaufrufe), ohne Schattenwurf.
    const mid = midTiles;
    const midCount = mid.layout.cols * mid.layout.rows;
    for (let tile = 0; tile < midCount; tile++) {
      const base = tile * MESHES_PER_TILE;
      counts.fill(0);
      if (tileDistanceSquared(mid.layout, tile, cx, cz) < limits.midMaxSquared) {
        for (let i = mid.buckets.start[tile]!; i < mid.buckets.start[tile + 1]!; i++) {
          const k = mid.buckets.order[i]!;
          if (cleared[k] === 1) continue;
          const dx = trees.x[k]! - cx;
          const dy = trees.y[k]! - cy;
          const dz = trees.z[k]! - cz;
          if (!treeLodMembership(dx * dx + dy * dy + dz * dz, limits).mid) continue;
          const species = speciesOf(k);
          const mesh = (midMeshes[base + species] ??= createTileMesh(mid, tile, midGeometries[species]!, midMaterial, false));
          place(mesh, counts[species]!++, k);
        }
      }
      for (let m = 0; m < MESHES_PER_TILE; m++) {
        const mesh = midMeshes[base + m];
        if (mesh) commit(mesh, counts[m]!);
      }
    }

    // Bildtafeln: Kacheln ganz innerhalb der Nahzone haben keine (dreidimensional geprüft, `tileCoverage`); Kacheln ganz dahinter zeigen alle Bäume und bleiben dann unverändert
    // liegen (`billboardSettled`), solange sich die Schneisen nicht ändern: bei Fahrt über die Karte wird nur der Rand neu geschrieben.
    const far = billboardTiles;
    const farCount = far.layout.cols * far.layout.rows;
    for (let tile = 0; tile < farCount; tile++) {
      if (far.buckets.start[tile + 1] === far.buckets.start[tile]) continue; // leere Kachel
      const coverage = tileCoverage(far.layout, tile, cx, cy, cz, far.heights[tile * 2]!, far.heights[tile * 2 + 1]!, limits.billboardMinSquared);
      const allFar = coverage === 'all';
      if (allFar && billboardSettled[tile] === 1) continue;
      let count = 0;
      if (coverage !== 'none') {
        for (let i = far.buckets.start[tile]!; i < far.buckets.start[tile + 1]!; i++) {
          const k = far.buckets.order[i]!;
          if (cleared[k] === 1) continue;
          if (!allFar) {
            const dx = trees.x[k]! - cx;
            const dy = trees.y[k]! - cy;
            const dz = trees.z[k]! - cz;
            if (!treeLodMembership(dx * dx + dy * dy + dz * dz, limits).billboard) continue;
          }
          const mesh = (billboardMeshes[tile] ??= createTileMesh(far, tile, farGeometry, billboardMaterial, false));
          place(mesh, count++, k);
        }
      }
      billboardSettled[tile] = allFar ? 1 : 0;
      const mesh = billboardMeshes[tile];
      if (mesh) commit(mesh, count);
    }
  };
  const refreshClearing = (): void => {
    // Schneisen unter Pisten, Liften, Hütten, Garagen, Hotels und dem Parkplatz; neu berechnet, sobald sich einer davon ändert.
    const key = clearingKey(game.state.pistes, game.state.lifts, game.state.parking, [...game.state.huts, ...game.state.garages], game.state.hotels);
    if (key !== lastKey) {
      lastKey = key;
      cleared = computeClearing(trees, treeIndex, game.state.pistes, game.state.lifts, game.state.parking, game.state.huts, game.state.garages, game.state.hotels);
      billboardSettled.fill(0);
      lodPosition.set(Infinity, 0, 0);
    }
    // Stufen neu verteilen, wenn sich die Kamera merklich bewegt hat oder die Bäume sich geändert haben.
    if (lodPosition.distanceToSquared(camera.position) > TREE_LOD_MOVE * TREE_LOD_MOVE) distribute();
  };
  refreshClearing();
  // Qualitätsstufe geändert: Stufen neu verteilen.
  const offSettings = onSettingsChange(() => lodPosition.set(Infinity, 0, 0));

  return {
    refresh: refreshClearing,
    applyRegions(regions) {
      for (const region of regions) field.update(region);
      buildForest();
      lastKey = null;
    },
    setTreesVisible(visible) {
      group.visible = visible;
    },
    dispose() {
      offSettings();
      disposeMeshes();
      scene.remove(group);
    },
  };
}
