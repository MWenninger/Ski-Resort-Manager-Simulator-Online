// Nahes Gelände-Detail im Fahrmodus (Plan plan-update-ipad.md): Felsbrocken und Steine über der Baumgrenze
// (`rocks.ts`) und Büsche am Waldrand (`undergrowth.ts`) als InstancedMesh um den Fahrer. Liest den Zustand, schreibt nie hinein.
//
// Kosten: höchstens drei Zeichenaufrufe (Steine, Brocken, Büsche), ein Mesh ohne Instanzen ist unsichtbar und kostet nichts; kein Schattenwurf
// (sonst käme je Schattenkarte ein Aufruf dazu). Reichweite aus `qualityProfile(...).treeNearRange` (`DETAIL_RANGE_SHARE`): hoch 143 m, mittel 110 m;
// auf „niedrig“ gar nichts. Am Rand der Reichweite blenden die Instanzen mit demselben Bildschirmraster-Muster aus wie die Bäume (`tree-fade.ts`),
// damit nichts aufpoppt. Die Zusammenstellung wird nur neu gerechnet, wenn der Fahrer `DETAIL_MOVE` Meter gewandert ist oder sich Bauten,
// Gelände oder die Qualitätsstufe geändert haben.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ViewContext } from '../app/view';
import { getSettings, onSettingsChange, qualityProfile } from '../app/settings';
import { hashUnitNumber } from '../core/hash';
import { installAtmosphere } from '../render/atmosphere';
import { createTreeFadeUniform, installTreeFade, setTreeFadeRange } from './tree-fade';
import { bushesInRect } from './undergrowth';
import { ROCK_SINK, ROCK_UNIT_RADIUS, rocksInRect, type RockSet } from './rocks';
import { clearingKey, type TreeSet } from './trees';

/** Reichweite des Details als Anteil von `treeNearRange` (hoch 143 m, mittel 110 m); auf „niedrig“ ist das Detail aus. */
export const DETAIL_RANGE_SHARE = 0.11;
/** Der Fahrer muss so weit gewandert sein (m), bis die Zusammenstellung neu berechnet wird; um so viel reicht der Ausschnitt über die Reichweite hinaus. */
export const DETAIL_MOVE = 30;
/** Ab diesem Anteil der Reichweite beginnt das Ausblenden. */
const FADE_START_SHARE = 0.65;
/** Platz je Mesh (Instanzen); der Ausschnitt hat höchstens rund 600 Kandidaten. */
const CAPACITY = 900;

/** Reichweite des Details für eine Qualitätsstufe (0 = aus). */
export function detailRange(quality: 'low' | 'medium' | 'high'): number {
  return quality === 'low' ? 0 : qualityProfile(quality).treeNearRange * DETAIL_RANGE_SHARE;
}

const ROCK_COLOR = new THREE.Color(0x9a8e82);
const ROCK_DARK = new THREE.Color(0x645a52);
const SNOW_COLOR = new THREE.Color(0xf1f5fa);

/** Kantiger Brocken aus einem verformten Ikosaeder; Verformung und Schnee hängen nur an der Lage der Ecken (die Teile eines Dreiecks bewegen sich gleich). */
export function buildRockGeometry(kind: 0 | 1): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1, kind === 0 ? 1 : 2);
  const geometry = base.index ? base.toNonIndexed() : base;
  if (geometry !== base) base.dispose();
  const position = geometry.getAttribute('position');
  const salt = kind === 0 ? 0x2a17 : 0x91c3;
  const amplitude = kind === 0 ? 0.2 : 0.3;
  let sumRadius = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    // Feste Verformung je Ecke aus der Lage (auf 1/1000 gerundet: gleiche Ecken bleiben verschweißt).
    const key = Math.round(x * 1000) * 73856093 + Math.round(y * 1000) * 19349663 + Math.round(z * 1000) * 83492791;
    const wobble = 1 + amplitude * (hashUnitNumber(key, salt) * 2 - 1);
    const stretchY = kind === 0 ? 0.8 : 1;
    position.setXYZ(i, x * wobble, y * wobble * stretchY, z * wobble);
    sumRadius += Math.hypot(x * wobble, z * wobble);
  }
  // Mittleren waagerechten Halbmesser auf `ROCK_UNIT_RADIUS` bringen (Kollision und Bild teilen sich dieses Maß).
  const fit = ROCK_UNIT_RADIUS / (sumRadius / position.count);
  for (let i = 0; i < position.count; i++) position.setX(i, position.getX(i) * fit), position.setZ(i, position.getZ(i) * fit);
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal');
  const colors = new Float32Array(position.count * 3);
  const mixed = new THREE.Color();
  for (let i = 0; i < position.count; i += 3) {
    const face = i / 3;
    // Unten dunkler (nass, schmutzig), dazu eine leichte Streuung je Fläche; keine Schachbrett-Wirkung.
    const faceY = (position.getY(i) + position.getY(i + 1) + position.getY(i + 2)) / 3;
    const low = Math.min(1, Math.max(0, (0.4 - faceY) / 1.2));
    mixed.copy(ROCK_COLOR).lerp(ROCK_DARK, 0.1 + 0.6 * low + 0.25 * hashUnitNumber(face, salt + 1));
    // Schnee auf den nach oben zeigenden Flächen (flache Flächen dicker, mit fester Streuung je Fläche).
    const up = normal.getY(i);
    const snow = Math.min(1, Math.max(0, (up - 0.35) / 0.35)) * (0.7 + 0.3 * hashUnitNumber(face, salt + 2));
    for (let k = 0; k < 3; k++) {
      const c = mixed.clone().lerp(SNOW_COLOR, snow);
      colors.set([c.r, c.g, c.b], (i + k) * 3);
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.deleteAttribute('uv');
  geometry.computeBoundingSphere();
  return geometry;
}

const BUSH_GREEN = new THREE.Color(0x2b4a38);
const BUSH_BROWN = new THREE.Color(0x54442f);

/** Busch: drei flache Ikosaeder (Breite 1 m, Höhe 0,6 m) um die Mitte, dunkelgrün bis braun, oben mit Schnee. */
export function buildBushGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const blobs: { x: number; z: number; y: number; r: number; tint: number }[] = [
    { x: 0, z: 0, y: 0.28, r: 0.5, tint: 0.2 },
    { x: 0.32, z: 0.1, y: 0.2, r: 0.34, tint: 0.5 },
    { x: -0.22, z: -0.24, y: 0.2, r: 0.32, tint: 0.8 },
  ];
  for (const blob of blobs) {
    const base = new THREE.IcosahedronGeometry(blob.r, 0);
    const part = base.index ? base.toNonIndexed() : base;
    if (part !== base) base.dispose();
    part.scale(1, 0.75, 1);
    part.translate(blob.x, blob.y, blob.z);
    part.computeVertexNormals();
    const position = part.getAttribute('position');
    const normal = part.getAttribute('normal');
    const colors = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i += 3) {
      const tint = Math.min(1, blob.tint + 0.25 * (hashUnitNumber(i, 0x7e3) - 0.5));
      const c = BUSH_GREEN.clone().lerp(BUSH_BROWN, tint);
      const snow = Math.min(1, Math.max(0, (normal.getY(i) - 0.6) / 0.35)) * 0.55;
      c.lerp(SNOW_COLOR, snow);
      for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (i + k) * 3);
    }
    part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    part.deleteAttribute('uv');
    parts.push(part);
  }
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('Busch-Geometrie konnte nicht zusammengefügt werden');
  merged.computeBoundingSphere();
  return merged;
}

/** Material mit Vertexfarben, Ausblenden am Rand der Reichweite und Dunst (gleiche Reihenfolge der Zusätze wie beim Wald). */
function createDetailMaterial(fade: ReturnType<typeof createTreeFadeUniform>): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  installTreeFade(material, fade, 'model');
  installAtmosphere(material, 'surface');
  return material;
}

export interface NearDetail {
  /** Pro Bild: im Fahrmodus um den Fahrer zusammenstellen, sonst ausblenden. */
  update(): void;
  /** Gelände geändert (Terraforming): beim nächsten Bild neu berechnen. */
  invalidate(): void;
  /** Gezeichnete Fläche hat sich in den Bereichen geändert (Fein-Gelände wechselt): Höhen der Instanzen neu setzen. */
  surfaceChanged(): void;
  /** Höhenprofil: ausblenden. */
  setHidden(hidden: boolean): void;
  /** Messhilfe: Brocken bzw. Büsche einzeln ausblenden (nur Entwicklungsserver). */
  setPartsVisible(parts: { rocks?: boolean; bushes?: boolean }): void;
  /** Zahl der Instanzen (Steine, Brocken, Büsche), für Messungen und Tests. */
  counts(): { stones: number; boulders: number; bushes: number };
  dispose(): void;
}

export function createNearDetail(ctx: ViewContext, groundHeightAt: (x: number, z: number) => number): NearDetail {
  const { scene, terrain, game } = ctx;
  const seed = game.state.seed;
  const fade = createTreeFadeUniform(1, 1);
  const rockGeometries = [buildRockGeometry(0), buildRockGeometry(1)];
  const bushGeometry = buildBushGeometry();
  const rockMaterial = createDetailMaterial(fade);
  const bushMaterial = createDetailMaterial(fade);

  const group = new THREE.Group();
  group.name = 'terrain-detail-group';
  scene.add(group);
  const makeMesh = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
    mesh.name = name;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3);
    mesh.raycast = () => {}; // Maus-Picking trifft nur den Boden.
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    // Die Instanzen liegen alle in Kameranähe; eine genaue Hüllkugel wäre bei jedem Neuaufbau neu zu rechnen.
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };
  const stones = makeMesh('terrain-rocks-stones', rockGeometries[0]!, rockMaterial);
  const boulders = makeMesh('terrain-rocks-boulders', rockGeometries[1]!, rockMaterial);
  const bushes = makeMesh('terrain-bushes', bushGeometry, bushMaterial);

  let hidden = ctx.profile.active;
  let showRocks = true;
  let showBushes = true;
  let dirty = true;
  let lastKey = '';
  let lastRevision = -1;
  let centerX = Infinity;
  let centerZ = Infinity;
  let range = 0;
  /** Zuletzt zusammengestellte Mengen (für `surfaceChanged`, die Höhen werden dann neu gesetzt). */
  let rockSet: RockSet | null = null;
  let bushSet: TreeSet | null = null;

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  const commit = (mesh: THREE.InstancedMesh, count: number): void => {
    mesh.count = count;
    mesh.visible = count > 0 && (mesh === bushes ? showBushes : showRocks) && !hidden;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, Math.max(1, count) * 16);
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.clearUpdateRanges();
      mesh.instanceColor.addUpdateRange(0, Math.max(1, count) * 3);
      mesh.instanceColor.needsUpdate = true;
    }
  };

  /** Schreibt Matrizen und Farben beider Brocken-Meshes (Höhe aus der gezeichneten Fläche). */
  const writeRocks = (): void => {
    let nStone = 0;
    let nBoulder = 0;
    const set = rockSet;
    if (set) {
      for (let k = 0; k < set.count; k++) {
        const isStone = set.kind[k] === 0;
        const mesh = isStone ? stones : boulders;
        const slot = isStone ? nStone : nBoulder;
        if (slot >= CAPACITY) continue;
        const s = set.scale[k]!;
        const sy = s * set.flat[k]!;
        const ground = groundHeightAt(set.x[k]!, set.z[k]!);
        // Der Brocken sitzt zu einem Teil im Schnee (`ROCK_SINK`), so fällt ein kleiner Höhenunterschied zur Fläche nicht auf.
        position.set(set.x[k]!, ground + ROCK_SINK * sy, set.z[k]!);
        rotation.setFromAxisAngle(up, set.rotation[k]!);
        scale.set(s * set.stretch[k]!, sy, s / set.stretch[k]!);
        matrix.compose(position, rotation, scale);
        matrix.toArray(mesh.instanceMatrix.array as Float32Array, slot * 16);
        const v = 0.82 + 0.36 * set.shade[k]!;
        color.setRGB(v, v, v);
        color.toArray(mesh.instanceColor!.array as Float32Array, slot * 3);
        if (isStone) nStone++;
        else nBoulder++;
      }
    }
    commit(stones, nStone);
    commit(boulders, nBoulder);
  };

  const writeBushes = (): void => {
    let n = 0;
    const set = bushSet;
    if (set) {
      for (let k = 0; k < set.count && n < CAPACITY; k++) {
        const s = set.scale[k]!;
        const ground = groundHeightAt(set.x[k]!, set.z[k]!);
        position.set(set.x[k]!, ground, set.z[k]!);
        rotation.setFromAxisAngle(up, set.rotation[k]!);
        scale.set(s, s * (0.8 + 0.4 * set.shade[k]!), s);
        matrix.compose(position, rotation, scale);
        matrix.toArray(bushes.instanceMatrix.array as Float32Array, n * 16);
        const v = 0.85 + 0.3 * set.shade[k]!;
        color.setRGB(v, v, v);
        color.toArray(bushes.instanceColor!.array as Float32Array, n * 3);
        n++;
      }
    }
    commit(bushes, n);
  };

  const rebuild = (x: number, z: number): void => {
    centerX = x;
    centerZ = z;
    const reach = range + DETAIL_MOVE;
    const rect = { x0: x - reach, z0: z - reach, x1: x + reach, z1: z + reach };
    const state = game.state;
    rockSet = rocksInRect(terrain, seed, rect, state);
    bushSet = bushesInRect(terrain, seed, rect, state);
    writeRocks();
    writeBushes();
  };

  const clearAll = (): void => {
    rockSet = null;
    bushSet = null;
    centerX = Infinity;
    centerZ = Infinity;
    commit(stones, 0);
    commit(boulders, 0);
    commit(bushes, 0);
  };

  const offSettings = onSettingsChange(() => {
    dirty = true;
  });

  return {
    update() {
      const { x, z } = ctx.drive.telemetry;
      const quality = getSettings().quality;
      range = detailRange(quality);
      if (hidden || !ctx.drive.active || x === null || z === null || range <= 0) {
        if (stones.count + boulders.count + bushes.count > 0 || centerX !== Infinity) clearAll();
        dirty = true;
        return;
      }
      const key = clearingKey(game.state.pistes, game.state.lifts, game.state.parking, [...game.state.huts, ...game.state.garages], game.state.hotels);
      const moved = Math.hypot(x - centerX, z - centerZ) > DETAIL_MOVE;
      if (dirty || moved || key !== lastKey || terrain.revision !== lastRevision) {
        dirty = false;
        lastKey = key;
        lastRevision = terrain.revision;
        setTreeFadeRange(fade, range * FADE_START_SHARE, range * (1 - FADE_START_SHARE));
        rebuild(x, z);
      }
    },
    invalidate() {
      dirty = true;
    },
    surfaceChanged() {
      if (centerX === Infinity) return;
      writeRocks();
      writeBushes();
    },
    setHidden(value) {
      hidden = value;
      dirty = true;
      if (hidden) clearAll();
    },
    setPartsVisible(parts) {
      if (parts.rocks !== undefined) showRocks = parts.rocks;
      if (parts.bushes !== undefined) showBushes = parts.bushes;
      stones.visible = stones.count > 0 && showRocks && !hidden;
      boulders.visible = boulders.count > 0 && showRocks && !hidden;
      bushes.visible = bushes.count > 0 && showBushes && !hidden;
    },
    counts: () => ({ stones: stones.count, boulders: boulders.count, bushes: bushes.count }),
    dispose() {
      offSettings();
      scene.remove(group);
      for (const mesh of [stones, boulders, bushes]) mesh.dispose();
      for (const geometry of [...rockGeometries, bushGeometry]) geometry.dispose();
      rockMaterial.dispose();
      bushMaterial.dispose();
    },
  };
}
