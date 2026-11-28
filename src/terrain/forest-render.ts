// Wald des Geländes (Darstellung): Baummodelle nah, Bildtafeln fern, Schneisen unter Bauten und Neubewertung nach Terraforming.
// Aus view.ts herausgelöst. Liest den Zustand, schreibt nie hinein.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ViewContext } from '../app/view';
import { getSettings, onSettingsChange, qualityProfile } from '../app/settings';
import { createBillboardGeometry, createBillboardMaterial, createFirTexture, FAR_TARGET } from './billboard';
import { createTreeFadeUniform, installTreeFade, lodRanges, setTreeFadeRange, TREE_FADE_BAND } from './tree-fade';
import { clearingKey, computeClearing, TreeField, TreeIndex, type TreeSet } from './trees';
import { installAtmosphere } from '../render/atmosphere';
import type { Region } from './ground-render';

/** Einfärben eines Teils; mit `snow` liegt auf einem Teil der Flächen (nach oben geneigt) Schnee. */
function coloredPart(geometry: THREE.BufferGeometry, y: number, hex: number, snow = 0): THREE.BufferGeometry {
  const part = geometry.index ? geometry.toNonIndexed() : geometry;
  if (part !== geometry) geometry.dispose();
  part.translate(0, y, 0);
  part.computeVertexNormals();
  const color = new THREE.Color(hex);
  const white = new THREE.Color(0xf4f8fc);
  const mixed = new THREE.Color();
  const count = part.getAttribute('position').count;
  const normals = part.getAttribute('normal');
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 3) {
    // Je Dreieck eine Farbe: Schnee auf etwa jeder zweiten, nach oben geneigten Fläche (feste Streuung, kein Zufall).
    const face = i / 3;
    const pile = snow > 0 && normals.getY(i) > 0.25 && (face * 7 + Math.floor(y * 3)) % 3 !== 0 ? snow : 0;
    mixed.copy(color).lerp(white, pile);
    for (let k = 0; k < 3; k++) {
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

/** Die Aufteilung nah/fern wird neu berechnet, wenn sich die Kamera so weit bewegt hat (m); um so viel überlappen sich auch die Bereiche der Meshes. */
const TREE_LOD_MOVE = 40;

/** Alle Baum-Matrizen einmal vorberechnen; beim Freiräumen werden nur sichtbare kopiert. */
function buildTreeMatrices(trees: TreeSet): { matrices: Float32Array; colors: Float32Array } {
  const matrices = new Float32Array(trees.count * 16);
  const colors = new Float32Array(trees.count * 3);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (let k = 0; k < trees.count; k++) {
    const s = trees.scale[k]!;
    const shade = trees.shade[k]!;
    position.set(trees.x[k]!, trees.y[k]! - 0.5 * s, trees.z[k]!);
    rotation.setFromAxisAngle(up, trees.rotation[k]!);
    scale.set(s, s * (0.9 + 0.25 * shade), s);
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
  /** 0 = Tanne nah, 1 = Fichte nah, 2 = Bildtafel fern. */
  treeGeometries: THREE.BufferGeometry[];
  /** Bildtafel-Viereck (`treeGeometries[FAR_TARGET]`) für den Fernwald der Kulisse. */
  farGeometry: THREE.BufferGeometry;
  /** Material der Kulisse jenseits des Kartenrands: Bildtafeln ohne Einblenden (keine Nahzone). */
  backdropMaterial: THREE.Material;
  /** Einblend-Uniform des Übergangsbands und die Materialien der nahen Modelle und der fernen Bildtafeln. */
  treeFade: ReturnType<typeof createTreeFadeUniform>;
  treeMaterial: THREE.MeshLambertMaterial;
  billboardMaterial: THREE.Material;
  dispose(): void;
}

export function createForestResources(): ForestResources {
  // Nah: Modelle (Tanne, Fichte); fern: Bildtafeln mit Tannen-Silhouette, gemeinsam mit der Kulisse.
  const treeGeometries = [buildFirGeometry(), buildSpruceGeometry(), createBillboardGeometry()];
  // Übergang nah/fern (1.4.10): im Band hinter der Nahzone blenden die Modelle aus und die Bildtafeln ein (Bildschirmraster-Muster).
  const treeFade = createTreeFadeUniform(qualityProfile(getSettings().quality).treeNearRange);
  const treeMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  installTreeFade(treeMaterial, treeFade, 'model');
  installAtmosphere(treeMaterial, 'surface');
  const firTexture = createFirTexture();
  const billboardMaterial = createBillboardMaterial(firTexture, treeFade);
  // Die Kulisse jenseits des Kartenrands hat keine Nahzone: eigene Bildtafeln ohne Einblenden.
  const backdropMaterial = createBillboardMaterial(firTexture);
  return {
    treeGeometries,
    farGeometry: treeGeometries[FAR_TARGET]!,
    backdropMaterial,
    treeFade,
    treeMaterial,
    billboardMaterial,
    dispose() {
      for (const geometry of treeGeometries) geometry.dispose();
      treeMaterial.dispose();
      billboardMaterial.dispose();
      backdropMaterial.dispose();
      firTexture.dispose();
    },
  };
}

export interface Forest {
  /** Pro Bild: Schneisen neu berechnen, wenn sich Bauten geändert haben, und nah/fern neu verteilen, wenn die Kamera weit gewandert ist. */
  refresh(): void;
  /** Terraforming: Bäume in den Bereichen neu bewerten und den Wald neu aufbauen. */
  applyRegions(regions: readonly Region[]): void;
  /** Höhenprofil: Bäume aus- oder einblenden (nichts wird neu gebaut). */
  setTreesVisible(visible: boolean): void;
  dispose(): void;
}

export function createForest(ctx: ViewContext, resources: ForestResources): Forest {
  const { scene, terrain, game, camera } = ctx;
  const { treeGeometries, treeFade, treeMaterial, billboardMaterial } = resources;

  // Bäume: Kandidaten fest, nach Terraforming nur im Bereich neu bewertet.
  const field = new TreeField(terrain, game.state.seed);
  let trees: TreeSet = field.toSet();
  let treeIndex = new TreeIndex(trees);
  let matrices: Float32Array = new Float32Array(0);
  let colors: Float32Array = new Float32Array(0);
  /** 0 = Tanne nah, 1 = Fichte nah, 2 = Bildtafeln fern. */
  const forests: THREE.InstancedMesh[] = [];
  let capacity = 0;
  /** Art je Baum (fest aus der stabilen Kandidaten-Id, nicht aus dem Index im verdichteten Satz): jeder dritte Baum ist eine Fichte. */
  const speciesOf = (k: number): number => ((Math.imul(trees.id[k]!, 2654435761) >>> 16) % 3 === 0 ? 1 : 0);
  const buildForest = (): void => {
    trees = field.toSet();
    treeIndex = new TreeIndex(trees);
    const built = buildTreeMatrices(trees);
    matrices = built.matrices;
    colors = built.colors;
    if (forests.length === 0 || capacity < trees.count) {
      for (const old of forests) {
        scene.remove(old);
        old.dispose();
      }
      forests.length = 0;
      capacity = Math.max(1, trees.count);
      treeGeometries.forEach((geometry, index) => {
        const mesh = new THREE.InstancedMesh(geometry, index === FAR_TARGET ? billboardMaterial : treeMaterial, capacity);
        mesh.name = 'terrain-trees';
        mesh.frustumCulled = false;
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
        mesh.raycast = () => {}; // Maus-Picking trifft nur den Boden.
        mesh.castShadow = index < FAR_TARGET; // Bildtafeln liegen außerhalb der Schattenkarte und werfen keinen Schatten.
        mesh.count = 0;
        mesh.visible = !ctx.profile.active;
        scene.add(mesh);
        forests.push(mesh);
      });
    }
  };
  buildForest();

  /** Kennung der Bauten beim letzten Berechnen der Schneisen; `null` erzwingt eine Neuberechnung. */
  let lastKey: string | null = null;

  let cleared: Uint8Array = new Uint8Array(0);
  /** Kamerastandort der letzten Aufteilung in nah und fern. */
  const lodPosition = new THREE.Vector3(Infinity, 0, 0);
  const distribute = (): void => {
    lodPosition.copy(camera.position);
    const counts = [0, 0, 0];
    const nearRange = qualityProfile(getSettings().quality).treeNearRange;
    setTreeFadeRange(treeFade, nearRange);
    // Modelle bis Ende des Übergangsbands, Bildtafeln ab Beginn der Nahzone (beides mit Kamerabewegung als Reserve); im Band
    // steht ein Baum in beiden Meshes, der Shader blendet nach dem genauen Abstand (`tree-fade.ts`).
    const { modelMaxSquared, billboardMinSquared } = lodRanges(nearRange, TREE_FADE_BAND, TREE_LOD_MOVE);
    const place = (k: number, target: number): void => {
      const mesh = forests[target]!;
      const slot = counts[target]!++;
      (mesh.instanceMatrix.array as Float32Array).set(matrices.subarray(k * 16, k * 16 + 16), slot * 16);
      const colorArray = mesh.instanceColor!.array as Float32Array;
      colorArray[slot * 3] = colors[k * 3]!;
      colorArray[slot * 3 + 1] = colors[k * 3 + 1]!;
      colorArray[slot * 3 + 2] = colors[k * 3 + 2]!;
    };
    for (let k = 0; k < trees.count; k++) {
      if (cleared[k] === 1) continue;
      const dx = trees.x[k]! - camera.position.x;
      const dy = trees.y[k]! - camera.position.y;
      const dz = trees.z[k]! - camera.position.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < modelMaxSquared) place(k, speciesOf(k));
      if (d2 >= billboardMinSquared) place(k, FAR_TARGET);
    }
    forests.forEach((mesh, index) => {
      mesh.count = counts[index]!;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    });
  };
  const refreshClearing = (): void => {
    // Schneisen unter Pisten, Liften, Hütten, Garagen, Hotels und dem Parkplatz; neu berechnet, sobald sich einer davon ändert.
    const key = clearingKey(game.state.pistes, game.state.lifts, game.state.parking, [...game.state.huts, ...game.state.garages], game.state.hotels);
    if (key !== lastKey) {
      lastKey = key;
      cleared = computeClearing(trees, treeIndex, game.state.pistes, game.state.lifts, game.state.parking, game.state.huts, game.state.garages, game.state.hotels);
      lodPosition.set(Infinity, 0, 0);
    }
    // Nah/fern neu verteilen, wenn sich die Kamera merklich bewegt hat oder die Bäume sich geändert haben.
    if (lodPosition.distanceToSquared(camera.position) > TREE_LOD_MOVE * TREE_LOD_MOVE) distribute();
  };
  refreshClearing();
  // Qualitätsstufe geändert: Nah/fern neu verteilen.
  const offSettings = onSettingsChange(() => lodPosition.set(Infinity, 0, 0));

  return {
    refresh: refreshClearing,
    applyRegions(regions) {
      for (const region of regions) field.update(region);
      buildForest();
      lastKey = null;
    },
    setTreesVisible(visible) {
      for (const mesh of forests) mesh.visible = visible;
    },
    dispose() {
      offSettings();
      for (const mesh of forests) {
        scene.remove(mesh);
        mesh.dispose();
      }
    },
  };
}
