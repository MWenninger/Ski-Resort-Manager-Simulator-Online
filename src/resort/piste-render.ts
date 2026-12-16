// Darstellung einer Piste: eine Auflage direkt auf der gezeichneten Bodenfläche. Heller Schneestreifen in der Mitte, farbige
// Randstreifen nach Schwierigkeit. Auf „mittel“ und „hoch“ zeichnet der Pisten-Shader (`piste-shader.ts`) Farbe, weichen Rand,
// Walzrillen und Zustand aus Pistenkoordinaten je Eckpunkt; „niedrig“ nutzt nur die Vertexfarben. Liest nur, schreibt nie in
// den Zustand.
import * as THREE from 'three';
import { createSnowMaterial, createSurfaceMaterial, decalOffset } from '../render/surface-material';
import type { SnowMaterialKind } from '../render/snow-model';
import { RIBBON_ROW_SPACING } from '../render/ribbon-geometry';
import { pointAlongPolyline, polylineLength } from '../core/geometry';
import { PISTE_COLORS } from '../core/piste-colors';
import { pisteCondition } from '../core/piste-condition';
import type { Piste } from '../core/state';
import type { Terrain } from '../core/terrain';
import { drapeOnLattice, drapeOrigin } from '../terrain/drape';
import { pisteLook } from './piste-look';
import {
  PISTE_ATTRIBUTES,
  PISTE_COLOR_GLSL,
  PISTE_DAY,
  PISTE_EDGE_WIDTH,
  PISTE_FRAGMENT_DECLARATION,
  PISTE_NORMAL_GLSL,
  PISTE_SHADER_KEY,
  PISTE_STRIDE,
  PISTE_VERTEX_BODY,
  PISTE_VERTEX_DECLARATION,
} from './piste-shader';

/**
 * Abstand des Bands über der gezeichneten Bodenfläche (m). Das Band ist am 10-m-Gitter des Bodens zerschnitten (`terrain/drape.ts`)
 * und liegt damit in jedem Teilstück exakt auf der Fläche (grob wie fein); gegen Z-Kampf wirken `polygonOffset` und dieser kleine
 * Abstand. Die Fahrphysik fährt auf der Bodenfläche selbst (kein Pistenaufschlag mehr): Ski und Band trennen höchstens diese 1 cm.
 */
export const PISTE_DECAL_LIFT = 0.01;
/** Wie stark der Schneestreifen zur Schwierigkeitsfarbe hin getönt wird. */
const SNOW_TINT = 0.12;
/** Wie weit Zwischenzeilen neben der Außenkante liegen dürfen, damit gerade Stücke zu einem Viereck verschmelzen (m). */
const MERGE_TOLERANCE = 0.01;
/** Abstand der Stützpunkte für die geglätteten Normalen (m): Schnee wirkt weich wie zuvor, nicht facettiert. */
const NORMAL_SPAN = 5;

/**
 * Überlagerungs-Ebenen sich kreuzender Pisten: kein Höhenstapel mehr, sondern je Ebene ein eigenes Material mit stärkerem
 * `polygonOffset`. Die Ebene wählt `resort/view.ts` mit `chooseLayer` (`piste-layers.ts`): überdeckende Bänder bekommen verschiedene.
 */
export const PISTE_LAYERS = 8;
/** `polygonOffset` der untersten Pistenebene; jede weitere Ebene eins stärker (Parkplatz 2–4, Spuren darüber in `rider/trail-render.ts`). */
export const PISTE_OFFSET_BASE = 2;

/**
 * Reihenfolge der Pistenbänder beim Zeichnen: untere Ebenen zuerst und vor allen übrigen durchsichtigen Flächen (Spuren 1, Staub 2,
 * Glas 0/1), damit der weiche Rand (Alpha) einer oberen Piste über der unteren liegt und Spuren über dem Band bleiben.
 */
export function pisteRenderOrder(layer: number): number {
  return (layer % PISTE_LAYERS) / PISTE_LAYERS - 1;
}

/**
 * Hängt den Pisten-Shader an das Schneematerial: läuft vor dem Schnee-Zusatz (`prepare` von `createSnowMaterial`), dessen
 * Rauschfunktion `snowNoise` er mitbenutzt; die Atmosphäre kommt als letzte.
 */
function installPisteShader(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    // Tageszeit: ein Uniform für alle Pistenebenen und Qualitätswechsel.
    shader.uniforms.uPisteDay = PISTE_DAY;
    const anchors = ['#include <common>', '#include <begin_vertex>'].every((a) => shader.vertexShader.includes(a))
      && ['#include <common>', '#include <color_fragment>', '#include <normal_fragment_maps>'].every((a) => shader.fragmentShader.includes(a));
    if (!anchors) console.warn(`installPisteShader: Anker fehlt im Shader von ${material.type}, kein Pistenmuster`);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PISTE_VERTEX_DECLARATION}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${PISTE_VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PISTE_FRAGMENT_DECLARATION}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${PISTE_COLOR_GLSL}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${PISTE_NORMAL_GLSL}`);
  };
  material.customProgramCacheKey = () => PISTE_SHADER_KEY;
}

/**
 * Pistenmaterial: Lambert (Standard, „niedrig“, nur Vertexfarben) oder Schneematerial mit Pisten-Shader („mittel“ und
 * „hoch“). `layer` wählt die Überlagerungs-Ebene (stärkerer `polygonOffset` je Ebene, gegen den Boden). Beide Arten laufen im
 * durchsichtigen Durchgang (nach dem Boden) und schreiben KEINE Tiefe (seit 2.5.45): Gegen Boden und Objekte wird weiter getestet,
 * untereinander entscheidet allein die Zeichenreihenfolge (`pisteRenderOrder`). Vorher trennte zwei sich überdeckende Pisten nur eine
 * Stufe `polygonOffset`; in der Ferne reichte die Tiefengenauigkeit dafür nicht, übereinander gebaute Pisten flackerten. Ein Durchgang
 * trotz `DoubleSide`.
 */
export function createPisteMaterial(kind: SnowMaterialKind = 'lambert', layer = 0): THREE.Material {
  const parameters = {
    vertexColors: true,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    ...decalOffset(PISTE_OFFSET_BASE + (layer % PISTE_LAYERS)),
  };
  if (kind === 'lambert') return createSurfaceMaterial(parameters);
  return createSnowMaterial({ ...parameters, forceSinglePass: true }, 'piste', installPisteShader);
}

/** Höhe der gezeichneten Bodenfläche an (x, z) (`ViewContext.drive.groundHeight`, sonst `meshHeightAt`). */
export type GroundHeight = (x: number, z: number) => number;

/** Rechteck in Weltkoordinaten (m). */
export interface PisteRect {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

export interface PisteVisual {
  readonly mesh: THREE.Mesh;
  /** Umriss des Bands (x-z), für die Auswahl der Pisten, die ein geänderter Bodenbereich berührt. */
  readonly bounds: PisteRect;
  /** Setzt die Höhen aller Eckpunkte in `regions` neu auf `ground` (Fein-Bereich gewechselt). Gibt zurück, ob sich etwas änderte. */
  resample(ground: GroundHeight, regions: readonly PisteRect[]): boolean;
  dispose(): void;
}

interface Column {
  /** Querversatz von der Mittellinie in Metern (positiv = Richtung (tz, −tx) der Zeichenrichtung, also links im Sinne von `rightOf`). */
  offset: number;
  color: THREE.Color;
}

/**
 * Querschnitte des Bands in der x-z-Ebene, Werte je Eckpunkt (Vertexfarbe und Pistenkoordinaten, `PISTE_STRIDE`) und Flächen (vor dem
 * Zerschneiden am Bodengitter). Benachbarte einfarbige Vierecke einer Reihe werden zu einem Viereck zusammengefasst (Rand, Mitte,
 * Rand), gerade Stücke über viele Zeilen. Alle Werte sind je Piste fest oder linear in Länge und Querlage, laufen also beim
 * Zusammenfassen und Zerschneiden exakt mit. Der Zustand steckt nur in festen Werten je Piste (Schneefarbe, Musterstärken): eine
 * zerfahrene Piste hat so viele Dreiecke wie eine gute (W3b; vorher Helligkeitsrauschen je Ecke, bis 3,4-fach Dreiecke).
 */
function bandLayout(piste: Piste): { xz: Float64Array; values: Float32Array; polygons: number[][] } {
  const half = piste.width / 2;
  const edge = new THREE.Color(PISTE_COLORS[piste.difficulty]);
  const look = pisteLook(pisteCondition(piste));
  const snow = new THREE.Color(look.snow).lerp(edge, SNOW_TINT);
  const edgeWidth = PISTE_EDGE_WIDTH;

  // Spalten quer zur Piste; Randstreifen und Mittelstreifen haben scharfe Grenzen (doppelte Spalten).
  const columns: Column[] = [];
  /** Paare benachbarter Spalten, zwischen denen Flächen entstehen. */
  const quads: Array<[number, number]> = [];
  const addStrip = (from: number, to: number, color: THREE.Color): void => {
    columns.push({ offset: from, color }, { offset: to, color });
    quads.push([columns.length - 2, columns.length - 1]);
  };
  addStrip(-half, -half + edgeWidth, edge);
  addStrip(-half + edgeWidth, half - edgeWidth, snow);
  addStrip(half - edgeWidth, half, edge);

  const count = columns.length;
  const length = polylineLength(piste.points);
  const rows = Math.max(1, Math.ceil(length / RIBBON_ROW_SPACING));
  const centers = [];
  for (let i = 0; i <= rows; i++) centers.push(pointAlongPolyline(piste.points, (i * length) / rows).point);
  const xz = new Float64Array((rows + 1) * count * 2);
  const values = new Float32Array((rows + 1) * count * PISTE_STRIDE);
  for (let i = 0; i <= rows; i++) {
    const before = centers[Math.max(0, i - 1)]!;
    const after = centers[Math.min(rows, i + 1)]!;
    const center = centers[i]!;
    const tx = after.x - before.x;
    const tz = after.z - before.z;
    const norm = Math.hypot(tx, tz) || 1;
    const sideX = tz / norm;
    const sideZ = -tx / norm;
    for (let c = 0; c < count; c++) {
      const column = columns[c]!;
      const v = i * count + c;
      xz[v * 2] = center.x + sideX * column.offset;
      xz[v * 2 + 1] = center.z + sideZ * column.offset;
      // Reihenfolge wie `PISTE_ATTRIBUTES`, davor die Vertexfarbe.
      values.set(
        [
          column.color.r, column.color.g, column.color.b,
          (i * length) / rows, column.offset / half, half, look.corduroy,
          sideX, sideZ,
          look.groove, look.noise, look.bump,
          edge.r, edge.g, edge.b,
          snow.r, snow.g, snow.b,
        ],
        v * PISTE_STRIDE,
      );
    }
  }
  const sameColor = (a: number, b: number): boolean =>
    values[a * PISTE_STRIDE] === values[b * PISTE_STRIDE]
    && values[a * PISTE_STRIDE + 1] === values[b * PISTE_STRIDE + 1]
    && values[a * PISTE_STRIDE + 2] === values[b * PISTE_STRIDE + 2];
  const polygons: number[][] = [];
  /**
   * Einfarbige Fläche über die Spalten a..b, von Zeile `r0` bis `r1`. Sie wächst über weitere Zeilen, solange deren Randpunkte auf
   * den Geraden der Außenkanten bleiben (gerade Pistenstücke werden ein langes Viereck; die Höhe trägt ohnehin das Bodengitter).
   */
  interface Span {
    a: number;
    b: number;
    r0: number;
    r1: number;
  }
  const point = (row: number, column: number): { x: number; z: number } => ({ x: xz[(row * count + column) * 2]!, z: xz[(row * count + column) * 2 + 1]! });
  /** Liegen die Spaltenpunkte der Zeilen r0+1 … r1−1 höchstens `MERGE_TOLERANCE` m neben der Geraden von Zeile r0 nach r1? */
  const straight = (column: number, r0: number, r1: number): boolean => {
    const p = point(r0, column);
    const q = point(r1, column);
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const len = Math.hypot(dx, dz);
    if (len === 0) return false;
    for (let r = r0 + 1; r < r1; r++) {
      const m = point(r, column);
      if (Math.abs((m.x - p.x) * dz - (m.z - p.z) * dx) / len > MERGE_TOLERANCE) return false;
      // Die Zeilen müssen auch der Reihe nach vorankommen (kein Rücklauf in engen Kurven).
      if ((m.x - p.x) * dx + (m.z - p.z) * dz <= 0) return false;
    }
    return true;
  };
  const close = (span: Span): void => {
    polygons.push([span.r0 * count + span.a, span.r1 * count + span.a, span.r1 * count + span.b, span.r0 * count + span.b]);
  };
  let open: Span[] = [];
  for (let i = 0; i < rows; i++) {
    // Einfarbige Spannen dieser Zeile (benachbarte gleichfarbige Vierecke zusammengefasst); andere Vierecke als zwei Dreiecke.
    const spans: Span[] = [];
    for (const [a, b] of quads) {
      const a0 = i * count + a;
      const b0 = i * count + b;
      const a1 = (i + 1) * count + a;
      const b1 = (i + 1) * count + b;
      if (!(sameColor(a0, b0) && sameColor(a0, a1) && sameColor(a0, b1))) {
        // Ein Viereck, Farben auf den beiden Dreiecken mit der Diagonale a1–b0 gemischt (wie zuvor (a0, a1, b0) und (b0, a1, b1)).
        polygons.push([a1, b1, b0, a0]);
        continue;
      }
      const last = spans[spans.length - 1];
      if (last && last.b === a && sameColor(i * count + last.a, a0)) last.b = b;
      else if (last && sameColor(i * count + last.a, a0) && columns[last.b]!.offset === columns[a]!.offset) last.b = b;
      else spans.push({ a, b, r0: i, r1: i + 1 });
    }
    const next: Span[] = [];
    for (const span of spans) {
      const prev = open.find((o) => o.a === span.a && o.b === span.b && o.r1 === i && sameColor(o.r0 * count + o.a, i * count + span.a));
      if (prev && straight(span.a, prev.r0, i + 1) && straight(span.b, prev.r0, i + 1)) {
        prev.r1 = i + 1;
        next.push(prev);
        open = open.filter((o) => o !== prev);
      } else next.push(span);
    }
    for (const span of open) close(span);
    open = next;
  }
  for (const span of open) close(span);
  return { xz, values, polygons };
}

/** Liegt (x, z) in einem der Rechtecke? */
function inRegions(regions: readonly PisteRect[], x: number, z: number): boolean {
  for (const r of regions) if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return true;
  return false;
}

function overlaps(a: PisteRect, b: PisteRect): boolean {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.z0 <= b.z1 && a.z1 >= b.z0;
}

/**
 * Baut das Band einer Piste: Querschnitte alle `RIBBON_ROW_SPACING` m, am 10-m-Bodengitter zerschnitten, Eckpunkte auf
 * `ground` + `PISTE_DECAL_LIFT`. Normalen geglättet aus `terrain.heightAt` (unabhängig vom Fein-Bereich, also beim Umschalten fest).
 */
export function createPisteVisual(piste: Piste, terrain: Terrain, material: THREE.Material, ground: GroundHeight): PisteVisual {
  const layout = bandLayout(piste);
  const origin = drapeOrigin(terrain);
  const draped = drapeOnLattice({ xz: layout.xz, attributes: layout.values, stride: PISTE_STRIDE, polygons: layout.polygons }, origin.x, origin.z);
  const count = draped.xz.length / 2;
  // Werte je Eckpunkt in einzelne Attribute aufteilen (Vertexfarbe für „niedrig“, Pistenkoordinaten für den Shader).
  const split = (start: number, size: number): THREE.BufferAttribute => {
    const array = new Float32Array(count * size);
    for (let v = 0; v < count; v++) {
      for (let k = 0; k < size; k++) array[v * size + k] = draped.attributes[v * PISTE_STRIDE + start + k]!;
    }
    return new THREE.BufferAttribute(array, size);
  };
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (let v = 0; v < count; v++) {
    const x = draped.xz[v * 2]!;
    const z = draped.xz[v * 2 + 1]!;
    positions[v * 3] = x;
    positions[v * 3 + 1] = ground(x, z) + PISTE_DECAL_LIFT;
    positions[v * 3 + 2] = z;
    const dx = (terrain.heightAt(x + NORMAL_SPAN, z) - terrain.heightAt(x - NORMAL_SPAN, z)) / (2 * NORMAL_SPAN);
    const dz = (terrain.heightAt(x, z + NORMAL_SPAN) - terrain.heightAt(x, z - NORMAL_SPAN)) / (2 * NORMAL_SPAN);
    const inv = 1 / Math.hypot(dx, 1, dz);
    normals[v * 3] = -dx * inv;
    normals[v * 3 + 1] = inv;
    normals[v * 3 + 2] = -dz * inv;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  const geometry = new THREE.BufferGeometry();
  const positionAttribute = new THREE.BufferAttribute(positions, 3);
  geometry.setAttribute('position', positionAttribute);
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', split(0, 3));
  let start = 3;
  for (const [name, size] of PISTE_ATTRIBUTES) {
    geometry.setAttribute(name, split(start, size));
    start += size;
  }
  geometry.setIndex(new THREE.BufferAttribute(draped.indices, 1));
  geometry.computeBoundingSphere();
  const bounds: PisteRect = { x0, z0, x1, z1 };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = piste.id;
  return {
    mesh,
    bounds,
    resample(sampler, regions) {
      if (!regions.some((r) => overlaps(r, bounds))) return false;
      let changed = false;
      for (let v = 0; v < count; v++) {
        const x = draped.xz[v * 2]!;
        const z = draped.xz[v * 2 + 1]!;
        if (!inRegions(regions, x, z)) continue;
        positions[v * 3 + 1] = sampler(x, z) + PISTE_DECAL_LIFT;
        changed = true;
      }
      if (changed) {
        positionAttribute.needsUpdate = true;
        geometry.computeBoundingSphere();
      }
      return changed;
    },
    dispose: () => {
      mesh.removeFromParent();
      geometry.dispose();
    },
  };
}
