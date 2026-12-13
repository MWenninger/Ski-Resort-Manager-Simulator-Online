// Boden des Geländes (Darstellung): Kacheln mit Vertex-Farben, Farbwahl je Dreieck und Zusatz-Shader für das Höhenprofil.
// Aus view.ts herausgelöst; die Zerlegung der Zellen in Dreiecke kommt aus mesh-grid.ts (eine Quelle mit `meshHeightAt`).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HEX_ALPINE, HEX_FOREST, HEX_MEADOW, HEX_ROCK, HEX_STEEP_SNOW, HEX_VALLEY } from './colors';
import type { Terrain } from '../core/terrain';
import { MountainTerrain, ROCK_BAND_Z } from './generate';
import { lerp, smoothstep } from './noise';
import {
  FINE_STEP,
  GROUND_TILE_CELLS,
  MESH_CELL_TRIANGLES,
  MESH_STEP,
  fineFocusTiles,
  createFineHeightCache,
  fineNodeHeight,
  fineRampWeight,
  meshHeightAt,
  meshTriangleIndex,
  sameFineArea,
  type FineArea,
} from './mesh-grid';
import { getSettings, type Quality } from '../app/settings';
import { meadowBlend } from './trees';
import { CONTOUR_MAJOR_EVERY, CONTOUR_STEP, LAND_DIM, LAND_HATCH_COLOR, LAND_HATCH_EDGE, LAND_HATCH_PERIOD, LAND_HATCH_STRENGTH, profileColor } from './profile';
import type { Game } from '../core/game';
import { installAtmosphere, landRectsUniform, setAtmosphereLand } from '../render/atmosphere';
import { LAND_RECT_SLOTS } from '../render/atmosphere-model';
import { createQualityMaterial, createSnowMaterial } from '../render/surface-material';

/** Kantenlänge einer Boden-Kachel in Mesh-Zellen (20 Zellen = 400 m); Terraforming baut nur betroffene Kacheln neu. */
export const TILE_CELLS = GROUND_TILE_CELLS;
/** Kantenlänge eines Block-Meshes in Grobkacheln (2 × 2 = 800 m). */
export const SUPER_TILES = 2;

const COLOR_VALLEY = new THREE.Color(HEX_VALLEY);
const COLOR_FOREST = new THREE.Color(HEX_FOREST);
const COLOR_MEADOW = new THREE.Color(HEX_MEADOW);
const COLOR_ALPINE = new THREE.Color(HEX_ALPINE);
const COLOR_STEEP_SNOW = new THREE.Color(HEX_STEEP_SNOW);
/** Sehr steiler Schnee: kühles, dunkleres Blaugrau (nur eine Abdunklung des Schneetons, keine Pistenfarbe). */
const COLOR_STEEP_SNOW_DEEP = new THREE.Color(0x92a5be);
const COLOR_ROCK = new THREE.Color(HEX_ROCK);
const COLOR_ROCK_DARK = new THREE.Color(0x5e5a58);
const COLOR_ICE = new THREE.Color(0xa6d2ee);
const COLOR_FOREST_FLOOR = new THREE.Color(0xa9bcc0);
const COLOR_TMP = new THREE.Color();

/** Kleine, feste Streuung je Dreieck (kein Zufall nötig, nur Optik). */
function jitter(i: number, j: number, k: number): number {
  let h = Math.imul(i * 374761393 + j * 668265263 + k * 2246822519, 1274126177);
  h ^= h >>> 13;
  return ((h & 0xffff) / 0xffff - 0.5) * 2;
}

export type Density = (x: number, z: number) => number;

export function groundColor(
  terrain: Terrain,
  mountain: MountainTerrain | null,
  density: Density,
  x: number,
  z: number,
  out: THREE.Color,
): void {
  const slope = terrain.slopeAt(x, z);
  const zone = terrain.zoneAt(x, z);
  let rock: number;
  switch (zone) {
    case 'valley':
      out.copy(COLOR_VALLEY);
      rock = 0;
      break;
    case 'forest':
    case 'meadow': {
      // Unter dichtem Wald wirkt der Schnee dunkler; zur Matte hin läuft das über den Übergangsstreifen (`meadowBlend`) stetig
      // ins helle Weiß aus, passend zur auslaufenden Baumdichte. Der Fels-Anteil geht mit demselben Maß von Wald- zu Mattenwerten.
      const blend = meadowBlend(terrain, x, z, zone);
      out.copy(COLOR_FOREST).lerp(COLOR_FOREST_FLOOR, density(x, z)).lerp(COLOR_MEADOW, blend);
      rock = lerp(smoothstep(1.05, 1.5, slope), smoothstep(0.65, 0.95, slope), blend);
      break;
    }
    case 'highAlpine':
      out.copy(mountain?.isGlacier(x, z) ? COLOR_ICE : COLOR_ALPINE);
      rock = smoothstep(0.55, 0.95, slope);
      break;
  }
  // Steilheit im Schnee lesbar machen (ohne eigene Farbstufen): ab etwa 20 % wird der Schnee zunehmend bläulich-grau,
  // ab etwa 45 % zusätzlich dunkler. Heller Schnee verschluckt sonst den Unterschied zwischen Hang und Fläche.
  out.lerp(COLOR_STEEP_SNOW, 0.8 * smoothstep(0.2, 0.55, slope));
  out.lerp(COLOR_STEEP_SNOW_DEEP, 0.85 * smoothstep(0.45, 0.9, slope));
  // Fels nur im Felsstreifen ganz oben (seit 1.3.5); darunter bleiben auch steile Hänge Schnee (Übergang über 40 m).
  rock *= 1 - smoothstep(ROCK_BAND_Z - 40, ROCK_BAND_Z, z);
  if (rock > 0) {
    COLOR_TMP.copy(COLOR_ROCK).lerp(COLOR_ROCK_DARK, smoothstep(1.0, 1.8, slope));
    out.lerp(COLOR_TMP, rock);
  }
}

/** Farbe eines Dreiecks mit Schwerpunkt (cx, cz); (gi, gj, k) = globale Zelle im jeweiligen Raster und Dreieck (für die Streuung). */
type TriangleShade = (cx: number, cz: number, gi: number, gj: number, k: number, out: THREE.Color) => void;

/**
 * Gemeinsamer Aufbau von Grob- und Fein-Kacheln: Zellen gi0..gi0+nx, gj0..gj0+nz im Raster `step` (globale Indizes ab dem
 * linken/unteren Kartenrand), Knotenhöhen aus `nodeHeight`, Zerlegung `MESH_CELL_TRIANGLES`, Farbe je Dreieck aus `shade`.
 */
function buildTileGeometry(
  terrain: Terrain,
  step: number,
  gi0: number,
  gj0: number,
  nx: number,
  nz: number,
  nodeHeight: (gi: number, gj: number) => number,
  shade: TriangleShade,
): THREE.BufferGeometry {
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  const w = nx + 1;
  const heights = new Float32Array(w * (nz + 1));
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) heights[j * w + i] = nodeHeight(gi0 + i, gj0 + j);
  }
  const positions = new Float32Array(nx * nz * 18);
  const colors = new Float32Array(nx * nz * 18);
  // Zweites Farbset für das Höhenprofil (Steilheitsstufe) und Kennzeichen „nicht bebaubar“; der Shader wählt per Schalter.
  const profileColors = new Float32Array(nx * nz * 18);
  const unbuildable = new Float32Array(nx * nz * 6);
  const color = new THREE.Color();
  const profile = new THREE.Color();
  let blocked = 0;
  let p = 0;
  const vertex = (i: number, j: number): void => {
    positions[p] = -halfX + (gi0 + i) * step;
    positions[p + 1] = heights[j * w + i]!;
    positions[p + 2] = -halfZ + (gj0 + j) * step;
    colors[p] = color.r;
    colors[p + 1] = color.g;
    colors[p + 2] = color.b;
    profileColors[p] = profile.r;
    profileColors[p + 1] = profile.g;
    profileColors[p + 2] = profile.b;
    unbuildable[p / 3] = blocked;
    p += 3;
  };
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x0 = -halfX + (gi0 + i) * step;
      const z0 = -halfZ + (gj0 + j) * step;
      MESH_CELL_TRIANGLES.forEach((triangle, k) => {
        const cx = x0 + (step * triangle.centroid[0]) / 3;
        const cz = z0 + (step * triangle.centroid[1]) / 3;
        shade(cx, cz, gi0 + i, gj0 + j, k, color);
        profile.setHex(profileColor(terrain.slopeAt(cx, cz)));
        blocked = terrain.isBuildable(cx, cz) ? 0 : 1;
        for (const [di, dj] of triangle.corners) vertex(i + di, j + dj);
      });
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('profileColor', new THREE.BufferAttribute(profileColors, 3));
  geometry.setAttribute('unbuildable', new THREE.BufferAttribute(unbuildable, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Farbe eines Grob-Dreiecks (Bodenfarbe am Schwerpunkt mal fester Streuung). */
function coarseShade(terrain: Terrain, mountain: MountainTerrain | null, density: Density): TriangleShade {
  return (cx, cz, gi, gj, k, out) => {
    groundColor(terrain, mountain, density, cx, cz, out);
    const v = 1 + jitter(gi, gj, k) * 0.025;
    out.setRGB(Math.min(1, out.r * v), Math.min(1, out.g * v), Math.min(1, out.b * v));
  };
}

/** Dreiecke einer Kachel (Zellen i0..i0+nx, j0..j0+nz; Zerlegung `MESH_CELL_TRIANGLES`); Höhen kommen immer aus heightAt, daher passen Kanten ohne Spalt. */
export function buildGroundTile(
  terrain: Terrain,
  mountain: MountainTerrain | null,
  density: Density,
  i0: number,
  j0: number,
  nx: number,
  nz: number,
): THREE.BufferGeometry {
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  return buildTileGeometry(
    terrain,
    MESH_STEP,
    i0,
    j0,
    nx,
    nz,
    (gi, gj) => terrain.heightAt(-halfX + gi * MESH_STEP, -halfZ + gj * MESH_STEP),
    coarseShade(terrain, mountain, density),
  );
}

/**
 * Fein-Kachel (ti, tj) des Fein-Bereichs: 10-m-Dreiecke, Knotenhöhen `fineNodeHeight` (Geomorph-Rampe), also genau die
 * Fläche von `fineMeshHeightAt`. Farbe je Dreieck wie bei den Grobkacheln; in der Rampe zur Farbe des umgebenden Grob-Dreiecks
 * gemischt (Gewicht wie die Höhe), damit am Rand weder Höhen- noch Farbkante entsteht. Jedes 10-m-Dreieck liegt ganz in einem
 * 20-m-Dreieck (gleiche Diagonalrichtung).
 */
export function buildFineGroundTile(
  terrain: Terrain,
  mountain: MountainTerrain | null,
  density: Density,
  area: FineArea,
  ti: number,
  tj: number,
): THREE.BufferGeometry {
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  const ratio = MESH_STEP / FINE_STEP;
  const fineCellsX = Math.round(terrain.width / FINE_STEP);
  const fineCellsZ = Math.round(terrain.depth / FINE_STEP);
  const gi0 = ti * GROUND_TILE_CELLS * ratio;
  const gj0 = tj * GROUND_TILE_CELLS * ratio;
  const nx = Math.min(GROUND_TILE_CELLS * ratio, fineCellsX - gi0);
  const nz = Math.min(GROUND_TILE_CELLS * ratio, fineCellsZ - gj0);
  const base = coarseShade(terrain, mountain, density);
  const coarse = new THREE.Color();
  const shade: TriangleShade = (cx, cz, gi, gj, k, out) => {
    base(cx, cz, gi, gj, k, out);
    const w = fineRampWeight(area, cx, cz);
    if (w <= 0) return;
    // Grob-Dreieck, in dem der Schwerpunkt liegt, mit seiner eigenen Streuung (wie in der Grobkachel gezeichnet).
    const fx = (cx + halfX) / MESH_STEP;
    const fz = (cz + halfZ) / MESH_STEP;
    const ci = Math.floor(fx);
    const cj = Math.floor(fz);
    const ck = meshTriangleIndex(fx - ci, fz - cj);
    const centroid = MESH_CELL_TRIANGLES[ck].centroid;
    base(-halfX + ci * MESH_STEP + (MESH_STEP * centroid[0]) / 3, -halfZ + cj * MESH_STEP + (MESH_STEP * centroid[1]) / 3, ci, cj, ck, coarse);
    out.lerp(coarse, w);
  };
  return buildTileGeometry(terrain, FINE_STEP, gi0, gj0, nx, nz, (gi, gj) => fineNodeHeight(terrain, area, gi, gj), shade);
}

/**
 * Zusatz für das Bodenmaterial (Höhenprofil): Der Vertex-Shader wählt per Schalter `uProfile` zwischen Normalfarbe und
 * Steilheitsfarbe (zweites Farbset `profileColor`); der Fragment-Shader zeichnet Höhenlinien aus der Höhe und schraffiert
 * nicht bebaubare Flächen. Gewählt gegenüber Linien-Geometrie, weil die Höhenlinien so ohne Zusatzgeometrie, ohne Neuaufbau
 * nach Terraforming und mit gleichmäßiger Bildschirmbreite (`fwidth`) entstehen; weit weg verschwinden sie, statt zu flimmern.
 */
export function installProfileShader(material: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial, uniform: { value: number }): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uProfile = uniform;
    shader.uniforms.uLandRects = landRectsUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 profileColor;
attribute float unbuildable;
uniform float uProfile;
varying vec3 vProfPos;
varying float vUnbuildable;`,
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
#ifdef USE_COLOR
  vColor.rgb = mix(color.rgb, profileColor, uProfile);
#endif
vProfPos = position;
vUnbuildable = unbuildable;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uProfile;
uniform highp vec4 uLandRects[${LAND_RECT_SLOTS}];
varying vec3 vProfPos;
varying float vUnbuildable;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if (uProfile > 0.5) {
  float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
  if (vUnbuildable > 0.5) {
    // Schraffur: diagonale Streifen im Weltraster, aus der Ferne zu einem Mittelton verwischt.
    float u = (vProfPos.x + vProfPos.z) / 16.0;
    float wu = fwidth(u);
    float tri = abs(fract(u) - 0.5) * 2.0;
    float band = smoothstep(0.62 - wu, 0.62 + wu, tri) * 0.8;
    vec3 alt = lum < 0.2 ? diffuseColor.rgb + vec3(0.16) : diffuseColor.rgb * 0.6;
    diffuseColor.rgb = mix(diffuseColor.rgb, alt, band);
  }
  // Ungekauftes Land (R4): außerhalb aller Rechtecke des eigenen Landes (Uniform aus atmosphere.ts) grau gedämpft und gestreift,
  // die Streifen in Gegenrichtung zur Schraffur oben. Gleiche Rechnung wie landHatchWave in profile.ts.
  bool owned = false;
  for (int i = 0; i < ${LAND_RECT_SLOTS}; i++) {
    vec4 r = uLandRects[i];
    if (vProfPos.x >= r.x && vProfPos.x <= r.z && vProfPos.z >= r.y && vProfPos.z <= r.w) owned = true;
  }
  if (!owned) {
    float grey = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(grey), ${LAND_DIM.toFixed(3)});
    float lu = (vProfPos.x - vProfPos.z) / ${LAND_HATCH_PERIOD.toFixed(1)};
    float lw = fwidth(lu);
    float lt = abs(fract(lu) - 0.5) * 2.0;
    float lband = smoothstep(${LAND_HATCH_EDGE.toFixed(3)} - lw, ${LAND_HATCH_EDGE.toFixed(3)} + lw, lt) * ${LAND_HATCH_STRENGTH.toFixed(3)};
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${LAND_HATCH_COLOR.map((c) => c.toFixed(3)).join(', ')}), lband);
  }
  float f = vProfPos.y / ${CONTOUR_STEP.toFixed(1)};
  float w = fwidth(f);
  if (w > 1e-5) {
    float major = float(${CONTOUR_MAJOR_EVERY});
    float dMinor = abs(fract(f - 0.5) - 0.5) / w;
    float dMajor = abs(fract(f / major - 0.5) - 0.5) / (w / major);
    float aMinor = (1.0 - smoothstep(0.4, 1.3, dMinor)) * (1.0 - smoothstep(0.15, 0.4, w)) * 0.6;
    float aMajor = (1.0 - smoothstep(0.6, 1.9, dMajor)) * (1.0 - smoothstep(0.15, 0.4, w / major)) * 0.95;
    vec3 lineColor = lum < 0.12 ? vec3(0.85) : vec3(0.07, 0.05, 0.04);
    diffuseColor.rgb = mix(diffuseColor.rgb, lineColor, max(aMinor, aMajor));
  }
}`,
      );
  };
}

/** Änderungsbereich in Metern (wie `terrainChanged.bounds`). */
export interface Region {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface GroundMaterial {
  /** Material der aktuellen Qualitätsstufe (Lambert auf „niedrig“, sonst Schneematerial); ändert sich beim Wechsel. */
  readonly material: THREE.Material;
  /** 0 = Normalfarbe, 1 = Höhenprofil (Schalter im Shader). */
  profileUniform: { value: number };
  /** Meldet den Tausch des Materials bei Wechsel der Qualität (Aufrufer hängen es an ihre Netze). Gibt die Abmeldung zurück. */
  onSwap(listener: (material: THREE.Material) => void): () => void;
  dispose(): void;
}

/**
 * Bodenmaterial mit Profil-Shader und Atmosphäre (Besitz aus dem Zustand, nach jedem Landkauf neu). Reihenfolge der Zusätze:
 * Profil-Shader, Schnee-Normalen (nur Standard-Material), Atmosphäre zuletzt. Der Profil-Schalter gilt für beide Materialien.
 */
export function createGroundMaterial(game: Game): GroundMaterial {
  const profileUniform = { value: 0 };
  const quality = createQualityMaterial((kind) => {
    if (kind === 'standard') return createSnowMaterial({ vertexColors: true, flatShading: true }, 'terrain', (m) => installProfileShader(m, profileUniform));
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    installProfileShader(material, profileUniform);
    installAtmosphere(material, 'surface');
    return material;
  });
  setAtmosphereLand(game.state.land);
  const offLand = game.events.on('landBought', () => setAtmosphereLand(game.state.land));
  return {
    get material() {
      return quality.current;
    },
    profileUniform,
    onSwap: (listener) => quality.onSwap(listener),
    dispose() {
      offLand();
      quality.dispose();
    },
  };
}

/** Fein-Gelände nur ab mittlerer Qualität (bei „niedrig“ bleibt es beim 20-m-Netz). */
export function fineTerrainAllowed(quality: Quality): boolean {
  return quality !== 'low';
}

export interface TileGridOptions {
  /** Ob Fein-Gelände erlaubt ist (wird bei jedem `setFocus` gefragt); Standard: Qualität aus den Einstellungen nicht „niedrig“. */
  fineEnabled?: () => boolean;
  /**
   * Die gezeichnete Fläche hat sich in den Bereichen geändert (Fein-Bereich ein-, aus- oder umgeschaltet; W2a): Auflagen wie das
   * Pistenband setzen dort ihre Höhen neu. Wird synchron im Umschalten gerufen, also im selben Bild wie der Tausch der Kacheln.
   */
  onSurfaceChange?: (regions: readonly Region[]) => void;
}

/** Angezeigter Fein-Bereich: Kachel-Nummer (`tj * tilesX + ti`) → Fein-Mesh in der Szene. */
interface FineShown {
  readonly area: FineArea;
  readonly meshes: Map<number, THREE.Mesh>;
}

/** Fein-Bereich im Aufbau: fertige Geometrien (noch nicht in der Szene) und Warteschlange (Mitte zuerst). */
interface FinePending {
  readonly area: FineArea;
  readonly geometries: Map<number, THREE.BufferGeometry>;
  readonly queue: number[];
}

/**
 * Boden in Kacheln: bei Terraforming (`terrainChanged`) werden nur Kacheln im Änderungsbereich neu gebaut.
 * Fein-Gelände: `setFocus` wählt 3 × 3 Kacheln um den Fahrer; `update` baut davon höchstens eine Fein-Kachel je Aufruf
 * (kein Ruckler). Erst wenn alle fertig sind, wird in einem Schritt umgeschaltet: neue Fein-Kacheln sichtbar, ihre Grobkacheln
 * `visible = false`, frei gewordene Grobkacheln wieder sichtbar. Bis dahin bleibt der alte Fein-Bereich stehen, nie ein halber
 * (eine innere Fein-Kachel neben einer Grobkachel hätte Spalten bis einige Meter). `groundHeightAt` folgt immer der gezeichneten
 * Fläche, damit Zeichnung und Physik gemeinsam wechseln (Leitplanke 5).
 */
export class TileGrid {
  private readonly mountain: MountainTerrain | null;
  private readonly cellsX: number;
  private readonly cellsZ: number;
  private readonly tilesX: number;
  private readonly tilesZ: number;
  private readonly tiles: THREE.Mesh[] = [];
  /** Blöcke aus `SUPER_TILES` × `SUPER_TILES` Grobkacheln als ein Mesh (W8b: weniger Zeichenaufrufe); gleiche Dreiecke wie die Einzelkacheln. */
  private readonly supers: THREE.Mesh[] = [];
  private readonly superX: number;
  private readonly superZ: number;
  private readonly fineEnabled: () => boolean;
  private readonly onSurfaceChange: (regions: readonly Region[]) => void;
  private shown: FineShown | null = null;
  /** Höhe der gezeigten Fein-Fläche mit vorab berechneten Knoten (bitgleich zu `fineMeshHeightAt`); null ohne Fein-Bereich. */
  private fineHeight: ((x: number, z: number) => number) | null = null;
  private pending: FinePending | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly terrain: Terrain,
    private readonly density: Density,
    private material: THREE.Material,
    options: TileGridOptions = {},
  ) {
    this.mountain = terrain instanceof MountainTerrain ? terrain : null;
    this.cellsX = Math.round(terrain.width / MESH_STEP);
    this.cellsZ = Math.round(terrain.depth / MESH_STEP);
    this.tilesX = Math.ceil(this.cellsX / TILE_CELLS);
    this.tilesZ = Math.ceil(this.cellsZ / TILE_CELLS);
    this.fineEnabled = options.fineEnabled ?? (() => fineTerrainAllowed(getSettings().quality));
    this.onSurfaceChange = options.onSurfaceChange ?? (() => {});
    this.superX = Math.ceil(this.tilesX / SUPER_TILES);
    this.superZ = Math.ceil(this.tilesZ / SUPER_TILES);
    for (let tj = 0; tj < this.tilesZ; tj++) for (let ti = 0; ti < this.tilesX; ti++) this.build(ti, tj);
    for (let index = 0; index < this.superX * this.superZ; index++) this.buildSuper(index);
    this.refreshVisibility();
  }

  /** Kachel-Nummern, die zum Block `index` gehören. */
  private superMembers(index: number): number[] {
    const si = index % this.superX;
    const sj = Math.floor(index / this.superX);
    const members: number[] = [];
    for (let tj = sj * SUPER_TILES; tj < Math.min(this.tilesZ, (sj + 1) * SUPER_TILES); tj++) {
      for (let ti = si * SUPER_TILES; ti < Math.min(this.tilesX, (si + 1) * SUPER_TILES); ti++) members.push(tj * this.tilesX + ti);
    }
    return members;
  }

  private superOf(tile: number): number {
    return Math.floor(Math.floor(tile / this.tilesX) / SUPER_TILES) * this.superX + Math.floor((tile % this.tilesX) / SUPER_TILES);
  }

  /** Baut das Block-Mesh aus den Geometrien seiner Kacheln (Anhängen der Eckpunkte, nichts wird neu berechnet). */
  private buildSuper(index: number): void {
    const parts = this.superMembers(index).map((tile) => this.tiles[tile]!.geometry);
    const merged = mergeGeometries(parts, false);
    if (!merged) return;
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    const old = this.supers[index];
    if (old) {
      old.geometry.dispose();
      old.geometry = merged;
      return;
    }
    const mesh = new THREE.Mesh(merged, this.material);
    mesh.name = 'terrain-ground';
    mesh.receiveShadow = true;
    mesh.userData.tiles = this.superMembers(index).length;
    this.scene.add(mesh);
    this.supers[index] = mesh;
  }

  /**
   * Sichtbarkeit: Ein Block ist sichtbar, solange keine seiner Kacheln durch eine Fein-Kachel ersetzt ist; sonst zeigen
   * seine nicht ersetzten Kacheln einzeln (dann stehen sie in der Szene, sonst nicht). Ersetzte Kacheln sind nie sichtbar.
   */
  private refreshVisibility(): void {
    const covered = (tile: number): boolean => this.shown?.meshes.has(tile) === true;
    for (let index = 0; index < this.supers.length; index++) {
      const members = this.superMembers(index);
      const whole = !members.some(covered);
      const block = this.supers[index];
      if (block) block.visible = whole;
      for (const tile of members) {
        const mesh = this.tiles[tile];
        if (!mesh) continue;
        const wanted = !whole && !covered(tile);
        if (wanted && !mesh.parent) this.scene.add(mesh);
        else if (!wanted && mesh.parent) this.scene.remove(mesh);
      }
    }
  }

  /** Tauscht das Bodenmaterial an allen Kacheln (Qualitätswechsel); später gebaute Fein-Kacheln nehmen es ebenfalls. */
  setMaterial(material: THREE.Material): void {
    this.material = material;
    for (const tile of [...this.tiles, ...this.supers]) tile.material = material;
    for (const mesh of this.shown?.meshes.values() ?? []) mesh.material = material;
  }

  /** Baut die Kachel (ti, tj) neu bzw. erstmals auf. */
  private build(ti: number, tj: number): void {
    const i0 = ti * TILE_CELLS;
    const j0 = tj * TILE_CELLS;
    const geometry = buildGroundTile(
      this.terrain,
      this.mountain,
      this.density,
      i0,
      j0,
      Math.min(TILE_CELLS, this.cellsX - i0),
      Math.min(TILE_CELLS, this.cellsZ - j0),
    );
    const old = this.tiles[tj * this.tilesX + ti];
    if (old) {
      old.geometry.dispose();
      old.geometry = geometry;
      return;
    }
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.name = 'terrain-ground';
    mesh.receiveShadow = true;
    mesh.userData.tiles = 1;
    // Einzelkacheln stehen nur in der Szene, solange ihr Block nicht ganz gezeigt wird (`refreshVisibility`).
    this.tiles[tj * this.tilesX + ti] = mesh;
  }

  private buildFine(area: FineArea, index: number): THREE.BufferGeometry {
    return buildFineGroundTile(this.terrain, this.mountain, this.density, area, index % this.tilesX, Math.floor(index / this.tilesX));
  }

  /** Kachel-Nummern eines Fein-Bereichs, die mittlere zuerst, dann nach Abstand zur Mitte. */
  private areaTiles(area: FineArea): number[] {
    const ci = (area.ti0 + area.ti1) / 2;
    const cj = (area.tj0 + area.tj1) / 2;
    const list: number[] = [];
    for (let tj = area.tj0; tj <= area.tj1; tj++) for (let ti = area.ti0; ti <= area.ti1; ti++) list.push(tj * this.tilesX + ti);
    const dist = (index: number): number => Math.abs((index % this.tilesX) - ci) + Math.abs(Math.floor(index / this.tilesX) - cj);
    return list.sort((a, b) => dist(a) - dist(b) || a - b);
  }

  /** Kacheln-Nummern (`tj * tilesX + ti`), die ein Änderungsbereich berührt, mit einer Zelle Rand. */
  tilesTouching(regions: readonly Region[]): Set<number> {
    const halfX = this.terrain.width / 2;
    const halfZ = this.terrain.depth / 2;
    const dirty = new Set<number>();
    for (const region of regions) {
      // Eine Zelle Rand: Höhe und Farbe der Randdreiecke hängen an den Nachbarpunkten.
      const tileOf = (meters: number, half: number, tiles: number, delta: number): number =>
        Math.min(tiles - 1, Math.max(0, Math.floor((Math.floor((meters + half) / MESH_STEP) + delta) / TILE_CELLS)));
      for (let tj = tileOf(region.z0, halfZ, this.tilesZ, -1); tj <= tileOf(region.z1, halfZ, this.tilesZ, 1); tj++) {
        for (let ti = tileOf(region.x0, halfX, this.tilesX, -1); ti <= tileOf(region.x1, halfX, this.tilesX, 1); ti++) dirty.add(tj * this.tilesX + ti);
      }
    }
    return dirty;
  }

  /** Baut alle Kacheln neu, die die Bereiche berühren; gezeigte Fein-Kacheln sofort, Fein-Kacheln im Aufbau kommen zurück in die Warteschlange. */
  rebuild(regions: readonly Region[]): void {
    const touched = this.tilesTouching(regions);
    for (const index of touched) this.build(index % this.tilesX, Math.floor(index / this.tilesX));
    for (const index of new Set([...touched].map((tile) => this.superOf(tile)))) this.buildSuper(index);
    if (this.shown) {
      for (const [index, mesh] of this.shown.meshes) {
        if (!touched.has(index)) continue;
        mesh.geometry.dispose();
        mesh.geometry = this.buildFine(this.shown.area, index);
      }
      // Knotenhöhen neu (das Gelände hat sich geändert); Auflagen baut ihre Ansicht nach `terrainChanged` ohnehin neu.
      this.fineHeight = createFineHeightCache(this.terrain, this.shown.area);
    }
    if (this.pending) {
      for (const [index, geometry] of this.pending.geometries) {
        if (!touched.has(index)) continue;
        geometry.dispose();
        this.pending.geometries.delete(index);
        this.pending.queue.push(index);
      }
    }
  }

  /**
   * Fein-Gelände um (x, z) anfordern (jedes Bild aufrufbar): wechselt die Kachel des Fahrers, wird der neue Bereich über
   * `update` aufgebaut. Ist Fein-Gelände nicht erlaubt (Qualität niedrig), wirkt es wie `clearFocus`.
   */
  setFocus(x: number, z: number): void {
    if (!this.fineEnabled()) {
      this.clearFocus();
      return;
    }
    const area = fineFocusTiles(this.terrain, x, z);
    if (this.pending && sameFineArea(area, this.pending.area)) return;
    this.dropPending();
    if (sameFineArea(area, this.shown?.area ?? null)) return;
    this.pending = { area, geometries: new Map(), queue: this.areaTiles(area) };
  }

  /** Baut höchstens eine Fein-Kachel; ist danach der Bereich vollständig, wird umgeschaltet. Gibt zurück, ob gebaut wurde. */
  update(): boolean {
    const pending = this.pending;
    if (!pending) return false;
    const index = pending.queue.shift();
    let built = false;
    if (index !== undefined) {
      pending.geometries.set(index, this.buildFine(pending.area, index));
      built = true;
    }
    if (pending.queue.length === 0) this.swapIn(pending);
    return built;
  }

  /** Alle Fein-Kacheln des angeforderten Bereichs sind gebaut und gezeigt (kein Aufbau offen). */
  fineReady(): boolean {
    return this.shown !== null && this.pending === null;
  }

  /** Höhe der gezeichneten Bodenfläche: im gezeigten Fein-Bereich `fineMeshHeightAt`, sonst `meshHeightAt`. */
  groundHeightAt(x: number, z: number): number {
    return this.fineHeight ? this.fineHeight(x, z) : meshHeightAt(this.terrain, x, z);
  }

  /** Zurück zu den Grobkacheln: Fein-Kacheln und offener Aufbau werden freigegeben. */
  clearFocus(): void {
    this.dropPending();
    this.hideShown();
  }

  private swapIn(pending: FinePending): void {
    const old = this.shown?.area ?? null;
    this.hideShown(false);
    const meshes = new Map<number, THREE.Mesh>();
    for (const [index, geometry] of pending.geometries) {
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.name = 'terrain-ground-fine';
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      meshes.set(index, mesh);
    }
    this.shown = { area: pending.area, meshes };
    this.refreshVisibility();
    this.fineHeight = createFineHeightCache(this.terrain, pending.area);
    this.pending = null;
    this.onSurfaceChange(old ? [old, pending.area] : [pending.area]);
  }

  /** Nimmt den Fein-Bereich weg; `notify` meldet die Änderung (beim Umschalten meldet `swapIn` beide Bereiche zusammen). */
  private hideShown(notify = true): void {
    if (!this.shown) return;
    const area = this.shown.area;
    for (const mesh of this.shown.meshes.values()) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    this.shown = null;
    this.refreshVisibility();
    this.fineHeight = null;
    if (notify) this.onSurfaceChange([area]);
  }

  private dropPending(): void {
    if (!this.pending) return;
    for (const geometry of this.pending.geometries.values()) geometry.dispose();
    this.pending = null;
  }

  dispose(): void {
    this.clearFocus();
    for (const tile of [...this.tiles, ...this.supers]) {
      this.scene.remove(tile);
      tile.geometry.dispose();
    }
  }
}
