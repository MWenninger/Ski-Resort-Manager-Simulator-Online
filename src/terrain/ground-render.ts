// Boden des Geländes (Darstellung): Kacheln mit Vertex-Farben, Farbwahl je Dreieck und Zusatz-Shader für das Höhenprofil.
// Aus view.ts herausgelöst; die Zerlegung der Zellen in Dreiecke kommt aus mesh-grid.ts (eine Quelle mit `meshHeightAt`).
import * as THREE from 'three';
import { HEX_ALPINE, HEX_FOREST, HEX_MEADOW, HEX_ROCK, HEX_STEEP_SNOW, HEX_VALLEY } from './colors';
import type { Terrain } from '../core/terrain';
import { MountainTerrain, ROCK_BAND_Z } from './generate';
import { lerp, smoothstep } from './noise';
import { MESH_CELL_TRIANGLES, MESH_STEP } from './mesh-grid';
import { meadowBlend } from './trees';
import { CONTOUR_MAJOR_EVERY, CONTOUR_STEP, LAND_DIM, LAND_HATCH_COLOR, LAND_HATCH_EDGE, LAND_HATCH_PERIOD, LAND_HATCH_STRENGTH, profileColor } from './profile';
import type { Game } from '../core/game';
import { installAtmosphere, landRectsUniform, setAtmosphereLand } from '../render/atmosphere';
import { LAND_RECT_SLOTS } from '../render/atmosphere-model';

/** Kantenlänge einer Boden-Kachel in Mesh-Zellen (20 Zellen = 400 m); Terraforming baut nur betroffene Kacheln neu. */
export const TILE_CELLS = 20;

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
  const w = nx + 1;
  const heights = new Float32Array(w * (nz + 1));
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) heights[j * w + i] = terrain.heightAt(-halfX + (i0 + i) * MESH_STEP, -halfZ + (j0 + j) * MESH_STEP);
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
    positions[p] = -halfX + (i0 + i) * MESH_STEP;
    positions[p + 1] = heights[j * w + i]!;
    positions[p + 2] = -halfZ + (j0 + j) * MESH_STEP;
    colors[p] = color.r;
    colors[p + 1] = color.g;
    colors[p + 2] = color.b;
    profileColors[p] = profile.r;
    profileColors[p + 1] = profile.g;
    profileColors[p + 2] = profile.b;
    unbuildable[p / 3] = blocked;
    p += 3;
  };
  const triangleColor = (cx: number, cz: number, i: number, j: number, k: number): void => {
    groundColor(terrain, mountain, density, cx, cz, color);
    const v = 1 + jitter(i0 + i, j0 + j, k) * 0.025;
    color.setRGB(Math.min(1, color.r * v), Math.min(1, color.g * v), Math.min(1, color.b * v));
    profile.setHex(profileColor(terrain.slopeAt(cx, cz)));
    blocked = terrain.isBuildable(cx, cz) ? 0 : 1;
  };
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x0 = -halfX + (i0 + i) * MESH_STEP;
      const z0 = -halfZ + (j0 + j) * MESH_STEP;
      MESH_CELL_TRIANGLES.forEach((triangle, k) => {
        triangleColor(x0 + (MESH_STEP * triangle.centroid[0]) / 3, z0 + (MESH_STEP * triangle.centroid[1]) / 3, i, j, k);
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

/**
 * Zusatz für das Bodenmaterial (Höhenprofil): Der Vertex-Shader wählt per Schalter `uProfile` zwischen Normalfarbe und
 * Steilheitsfarbe (zweites Farbset `profileColor`); der Fragment-Shader zeichnet Höhenlinien aus der Höhe und schraffiert
 * nicht bebaubare Flächen. Gewählt gegenüber Linien-Geometrie, weil die Höhenlinien so ohne Zusatzgeometrie, ohne Neuaufbau
 * nach Terraforming und mit gleichmäßiger Bildschirmbreite (`fwidth`) entstehen; weit weg verschwinden sie, statt zu flimmern.
 */
export function installProfileShader(material: THREE.MeshLambertMaterial, uniform: { value: number }): void {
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
  material: THREE.MeshLambertMaterial;
  /** 0 = Normalfarbe, 1 = Höhenprofil (Schalter im Shader). */
  profileUniform: { value: number };
  dispose(): void;
}

/** Bodenmaterial mit Profil-Shader und Atmosphäre (Besitz aus dem Zustand, nach jedem Landkauf neu). Der Baustein kommt immer zuletzt. */
export function createGroundMaterial(game: Game): GroundMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const profileUniform = { value: 0 };
  installProfileShader(material, profileUniform);
  installAtmosphere(material, 'surface');
  setAtmosphereLand(game.state.land);
  const offLand = game.events.on('landBought', () => setAtmosphereLand(game.state.land));
  return {
    material,
    profileUniform,
    dispose() {
      offLand();
      material.dispose();
    },
  };
}

/** Boden in Kacheln: bei Terraforming (`terrainChanged`) werden nur Kacheln im Änderungsbereich neu gebaut. */
export class TileGrid {
  private readonly mountain: MountainTerrain | null;
  private readonly cellsX: number;
  private readonly cellsZ: number;
  private readonly tilesX: number;
  private readonly tilesZ: number;
  private readonly tiles: THREE.Mesh[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly terrain: Terrain,
    private readonly density: Density,
    private readonly material: THREE.Material,
  ) {
    this.mountain = terrain instanceof MountainTerrain ? terrain : null;
    this.cellsX = Math.round(terrain.width / MESH_STEP);
    this.cellsZ = Math.round(terrain.depth / MESH_STEP);
    this.tilesX = Math.ceil(this.cellsX / TILE_CELLS);
    this.tilesZ = Math.ceil(this.cellsZ / TILE_CELLS);
    for (let tj = 0; tj < this.tilesZ; tj++) for (let ti = 0; ti < this.tilesX; ti++) this.build(ti, tj);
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
    this.scene.add(mesh);
    this.tiles[tj * this.tilesX + ti] = mesh;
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

  /** Baut alle Kacheln neu, die die Bereiche berühren. */
  rebuild(regions: readonly Region[]): void {
    for (const index of this.tilesTouching(regions)) this.build(index % this.tilesX, Math.floor(index / this.tilesX));
  }

  dispose(): void {
    for (const tile of this.tiles) {
      this.scene.remove(tile);
      tile.geometry.dispose();
    }
  }
}
