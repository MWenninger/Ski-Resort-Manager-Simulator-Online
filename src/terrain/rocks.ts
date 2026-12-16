// Felsbrocken und Steine (Plan plan-update-ipad.md): Standorte über der Baumgrenze und im Felsstreifen.
// Reine Rechnung ohne Three.js und DOM; die Zeichnung steht in `detail-render.ts`, und die Kollision im Fahrmodus liest dieselbe Liste
// (`rockObstaclesNear`), damit Bild und Hindernis nie auseinanderlaufen.
//
// Platzierung: ein festes Raster von Kandidaten (`ROCK_CELL` = 8 m, Index über die ganze Karte); alles Zufällige kommt aus
// `hashUnitNumber(Zellen-Id, Salz aus dem Seed)`, nie aus `Math.random` und nie aus der Reihenfolge der Abfragen. Ein Rechteck der Karte
// liefert deshalb immer dieselben Brocken, egal wie groß der Ausschnitt ist. Nur wenige Brocken sind „groß“ (Kollision); die Steine sind
// reine Zierde. Gebäude, Pisten, Lifte, Stationen, Parkplatz und Straße räumen sie über `computeClearing` frei (dieselbe Logik wie beim Wald).
import { hashUnitNumber } from '../core/hash';
import { deriveSeed } from '../core/rng';
import type { GameState } from '../core/state';
import type { Terrain } from '../core/terrain';
import { createNoise2D, fbm, smoothstep } from './noise';
import { computeClearing, FOREST_TRANSITION_WIDTH, TreeIndex, treeLineDistance, type TreeSet } from './trees';

/** Rasterabstand der Brocken-Kandidaten in Metern. */
export const ROCK_CELL = 8;
/** Mittlerer waagerechter Halbmesser der Einheitsformen (Maßstab 1); ein Brocken mit `scale` r hat den Halbmesser `ROCK_UNIT_RADIUS · r`. Wächter in `detail-render.test.ts`. */
export const ROCK_UNIT_RADIUS = 0.9;
/** Ab diesem Halbmesser (m) ist ein Brocken ein Hindernis im Fahrmodus (kleiner: nur Zierde, der Fahrer fährt darüber). */
export const ROCK_COLLISION_MIN_RADIUS = 0.6;
/** Gesamtfaktor der Dichte („nur sehr wenige“, vorher 1). */
export const ROCK_DENSITY_SCALE = 0.12;
/** Formen: 0 = flacher Stein, 1 = kantiger Brocken. */
export type RockKind = 0 | 1;

/** Zusatz zu `TreeSet` (damit `computeClearing` unverändert passt): Form, Streckung und Höhenfaktor je Brocken; `scale` ist der Maßstab der Einheitsform. */
export interface RockSet extends TreeSet {
  kind: Uint8Array;
  /** Streckung entlang der Drehrichtung (Breite × `stretch`, Tiefe ÷ `stretch`: die Fläche bleibt gleich). */
  stretch: Float32Array;
  /** Höhe im Verhältnis zum Maßstab (0,5 bis 0,9). */
  flat: Float32Array;
}

/** Was `computeClearing` an Bauten braucht (derselbe Ausschnitt des Zustands wie im Wald). */
export type RockClearing = Pick<GameState, 'pistes' | 'lifts' | 'huts' | 'garages' | 'hotels'> & Partial<Pick<GameState, 'parking'>>;

/** Rechteck in Metern (wie `TerrainBounds`). */
export interface RockRect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** Ein kollisionsrelevanter Brocken: Mitte, Höhe der Oberkante über dem Boden und Halbmesser des Kreises, auf dem er steht (m). */
export interface RockObstacle {
  readonly x: number;
  readonly z: number;
  /** Halbmesser des Kreises (Hindernis-Kreis im Fahrmodus). */
  readonly r: number;
  /** Höhe der Oberkante über dem Boden (m); flache Brocken lassen sich später überspringen. */
  readonly top: number;
  /** Stabile Kandidaten-Id (zum Abgleich mit der Zeichnung). */
  readonly id: number;
}

/**
 * Dichte der Brocken je Kandidat (0..1) an einem Punkt: nichts im Tal und im Wald; in der Matte erst hinter dem Übergangsstreifen
 * (`FOREST_TRANSITION_WIDTH`) und dann nur spärlich, an steilen Stellen mehr (Felsrippen); im Felsstreifen (Zone highAlpine) viel.
 * Ein langsames Rauschen bildet Gruppen und leere Flächen.
 */
export function createRockDensity(terrain: Terrain, seed: number): (x: number, z: number) => number {
  const clump = createNoise2D(deriveSeed(seed, 'rock-clump'));
  return (x, z) => ROCK_DENSITY_SCALE * baseDensity(x, z);
  function baseDensity(x: number, z: number): number {
    const zone = terrain.zoneAt(x, z);
    if (zone !== 'meadow' && zone !== 'highAlpine') return 0;
    const slope = terrain.slopeAt(x, z);
    const group = 0.35 + 1.1 * smoothstep(-0.25, 0.45, fbm(clump, x / 120, z / 120, 3));
    if (zone === 'highAlpine') return Math.min(0.55, (0.2 + 0.3 * smoothstep(0.5, 1.2, slope)) * group);
    // Matte: oberhalb des Übergangs; an steilen Stellen Felsrippen, sonst einzelne Steine.
    const above = smoothstep(FOREST_TRANSITION_WIDTH * 0.8, FOREST_TRANSITION_WIDTH + 150, treeLineDistance(terrain, x, z));
    if (above <= 0) return 0;
    const sparse = 0.09 + 0.3 * smoothstep(0.3, 0.9, slope);
    return Math.min(0.4, sparse * above * group);
  }
}

/** Kandidatenraster der Karte: Zahl der Spalten und Zeilen (die Zeile `j` beginnt bei `z = −depth/2 + j · ROCK_CELL`). */
function gridOf(terrain: Terrain): { cols: number; rows: number; halfX: number; halfZ: number } {
  return {
    cols: Math.floor(terrain.width / ROCK_CELL),
    rows: Math.floor(terrain.depth / ROCK_CELL),
    halfX: terrain.width / 2,
    halfZ: terrain.depth / 2,
  };
}

/**
 * Alle Brocken im Rechteck (ohne Räumung durch Bauten): Kandidaten dessen Zellen das Rechteck berühren, dann nur die, deren Mitte
 * im Rechteck liegt. Jeder Zufallswert hängt nur an der Zellen-Id und am Seed.
 */
export function placeRocks(terrain: Terrain, seed: number, rect: RockRect, density = createRockDensity(terrain, seed)): RockSet {
  const { cols, rows, halfX, halfZ } = gridOf(terrain);
  const salt = deriveSeed(seed, 'rocks') | 0;
  const i0 = Math.max(0, Math.floor((rect.x0 + halfX) / ROCK_CELL));
  const i1 = Math.min(cols - 1, Math.floor((rect.x1 + halfX) / ROCK_CELL));
  const j0 = Math.max(0, Math.floor((rect.z0 + halfZ) / ROCK_CELL));
  const j1 = Math.min(rows - 1, Math.floor((rect.z1 + halfZ) / ROCK_CELL));
  const cells = Math.max(0, i1 - i0 + 1) * Math.max(0, j1 - j0 + 1);
  const id = new Uint32Array(cells);
  const x = new Float32Array(cells);
  const y = new Float32Array(cells);
  const z = new Float32Array(cells);
  const scale = new Float32Array(cells);
  const rotation = new Float32Array(cells);
  const shade = new Float32Array(cells);
  const kind = new Uint8Array(cells);
  const stretch = new Float32Array(cells);
  const flat = new Float32Array(cells);
  let n = 0;
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const cell = j * cols + i;
      const px = -halfX + (i + hashUnitNumber(cell, salt + 1)) * ROCK_CELL;
      const pz = -halfZ + (j + hashUnitNumber(cell, salt + 2)) * ROCK_CELL;
      if (px < rect.x0 || px > rect.x1 || pz < rect.z0 || pz > rect.z1) continue;
      if (hashUnitNumber(cell, salt + 3) >= density(px, pz)) continue;
      // Größenklassen: viele kleine Steine, einige mittlere Brocken, wenige große Blöcke; an steilen Stellen etwas größer.
      const sizeRoll = hashUnitNumber(cell, salt + 4);
      const sizeMix = hashUnitNumber(cell, salt + 5);
      const steep = 1 + 0.35 * smoothstep(0.5, 1.1, terrain.slopeAt(px, pz));
      let r: number;
      let form: RockKind;
      if (sizeRoll < 0.55) {
        r = 0.22 + 0.4 * sizeMix;
        form = 0;
      } else if (sizeRoll < 0.88) {
        r = 0.7 + 0.8 * sizeMix;
        form = 1;
      } else {
        r = 1.5 + 1.5 * sizeMix;
        form = 1;
      }
      id[n] = cell;
      x[n] = px;
      z[n] = pz;
      y[n] = terrain.heightAt(px, pz);
      scale[n] = r * steep;
      rotation[n] = hashUnitNumber(cell, salt + 6) * Math.PI * 2;
      shade[n] = hashUnitNumber(cell, salt + 7);
      kind[n] = form;
      stretch[n] = 0.8 + 0.45 * hashUnitNumber(cell, salt + 8);
      flat[n] = 0.5 + 0.4 * hashUnitNumber(cell, salt + 9);
      n++;
    }
  }
  return {
    count: n,
    id: id.slice(0, n),
    x: x.slice(0, n),
    y: y.slice(0, n),
    z: z.slice(0, n),
    scale: scale.slice(0, n),
    rotation: rotation.slice(0, n),
    shade: shade.slice(0, n),
    kind: kind.slice(0, n),
    stretch: stretch.slice(0, n),
    flat: flat.slice(0, n),
  };
}

/** Behält nur die Brocken mit `keep[k] === 0` (Ergebnis von `computeClearing`: 1 = geräumt). */
function withoutCleared(set: RockSet, cleared: Uint8Array): RockSet {
  let n = 0;
  for (let k = 0; k < set.count; k++) if (cleared[k] !== 1) n++;
  const out: RockSet = {
    count: n,
    id: new Uint32Array(n),
    x: new Float32Array(n),
    y: new Float32Array(n),
    z: new Float32Array(n),
    scale: new Float32Array(n),
    rotation: new Float32Array(n),
    shade: new Float32Array(n),
    kind: new Uint8Array(n),
    stretch: new Float32Array(n),
    flat: new Float32Array(n),
  };
  let m = 0;
  for (let k = 0; k < set.count; k++) {
    if (cleared[k] === 1) continue;
    out.id[m] = set.id[k]!;
    out.x[m] = set.x[k]!;
    out.y[m] = set.y[k]!;
    out.z[m] = set.z[k]!;
    out.scale[m] = set.scale[k]!;
    out.rotation[m] = set.rotation[k]!;
    out.shade[m] = set.shade[k]!;
    out.kind[m] = set.kind[k]!;
    out.stretch[m] = set.stretch[k]!;
    out.flat[m] = set.flat[k]!;
    m++;
  }
  return out;
}

/** Die gezeichneten Brocken im Rechteck: `placeRocks` abzüglich dessen, was Pisten, Lifte, Stationen, Gebäude, Parkplatz und Straße räumen. */
export function rocksInRect(terrain: Terrain, seed: number, rect: RockRect, clearing: RockClearing, density?: (x: number, z: number) => number): RockSet {
  const set = placeRocks(terrain, seed, rect, density);
  if (set.count === 0) return set;
  const cleared = computeClearing(set, new TreeIndex(set), clearing.pistes, clearing.lifts, clearing.parking, clearing.huts, clearing.garages, clearing.hotels);
  return withoutCleared(set, cleared);
}

/** Halbmesser des Kreises, den ein Brocken am Boden einnimmt (m). */
export function rockFootprintRadius(scale: number): number {
  return ROCK_UNIT_RADIUS * scale;
}

/** Höhe der Oberkante über dem Boden (m): der Brocken sitzt zu über einem Drittel seiner Höhe im Schnee (`ROCK_SINK`). */
export const ROCK_SINK = 0.4;
export function rockTopHeight(scale: number, flat: number): number {
  return scale * flat * (1 + ROCK_SINK);
}

/**
 * Hindernisse im Fahrmodus: die großen Brocken (Halbmesser ab `ROCK_COLLISION_MIN_RADIUS`) im Umkreis `range` um (x, z), nach
 * Entfernung aufsteigend. Quelle ist `rocksInRect`, also genau die gezeichnete Menge: ein Hindernis ohne Brocken im Bild und ein
 * Brocken im Bild, der keiner ist, kann es nur geben, wenn er kleiner als die Mindestgröße ist.
 * Wer das einhängt, hält das Ergebnis zwischen (Schlüssel: `clearingKey` plus gerundete Fahrerzelle), die Rechnung ist für einen
 * Aufruf je Bild zu schade.
 */
export function rockObstaclesNear(terrain: Terrain, seed: number, clearing: RockClearing, x: number, z: number, range: number): RockObstacle[] {
  const set = rocksInRect(terrain, seed, { x0: x - range, z0: z - range, x1: x + range, z1: z + range }, clearing);
  const out: RockObstacle[] = [];
  for (let k = 0; k < set.count; k++) {
    const r = rockFootprintRadius(set.scale[k]!);
    if (r < ROCK_COLLISION_MIN_RADIUS) continue;
    const dx = set.x[k]! - x;
    const dz = set.z[k]! - z;
    if (dx * dx + dz * dz > range * range) continue;
    out.push({ x: set.x[k]!, z: set.z[k]!, r, top: rockTopHeight(set.scale[k]!, set.flat[k]!), id: set.id[k]! });
  }
  out.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
  return out;
}
