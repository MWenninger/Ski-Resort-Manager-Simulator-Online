// Zwischenspeicher der Strom-Figuren (rein, ohne Three.js). Jede Figur eines Stroms hat feste
// Zufallswerte aus ihrem Schlüssel (`<Strom>#<k>`: Tempo, Startpunkt, Spur, Schwung, Können). Früher wurden sie in jedem Bild
// neu gehasht (sechs Zeichenketten-Hashes je Figur); hier einmal je Schlüssel. Dieselben Formeln wie `display-flow.ts`.
import { hashUnit } from '../core/hash';
import type { Vec2 } from '../core/state';
import { laneOffset, SWING_WAVELENGTH_MIN, SWING_WAVELENGTH_SPAN } from './motion';

export interface FlowSeed {
  /** Tempo-Anteil 0..1 zwischen Mindest- und Höchsttempo (`hashUnit(key, 'speed')`). */
  readonly speed: number;
  /** Startpunkt als Anteil der Länge (`'start'`). */
  readonly start: number;
  /** Feste Spur −1..1 (`'lane'`). */
  readonly lane: number;
  readonly wavelength: number;
  readonly phase: number;
  /** Zufallswert für die Können-Wahl (`'skill'`). */
  readonly skill: number;
}

export function flowSeed(key: string): FlowSeed {
  return {
    speed: hashUnit(key, 'speed'),
    start: hashUnit(key, 'start'),
    lane: hashUnit(key, 'lane') * 2 - 1,
    wavelength: SWING_WAVELENGTH_MIN + hashUnit(key, 'wave') * SWING_WAVELENGTH_SPAN,
    phase: hashUnit(key, 'phase') * Math.PI * 2,
    skill: hashUnit(key, 'skill'),
  };
}

/** Strecke auf einem Rundlauf der Länge `length` zur Anzeigezeit (wie `loopAlong` in display-flow.ts). */
export function seedAlong(seed: FlowSeed, displayTime: number, length: number, [min, max]: readonly [number, number]): number {
  if (length <= 0) return 0;
  const speed = min + (max - min) * seed.speed;
  const total = Math.max(0, displayTime) * speed + seed.start * length;
  return total - Math.floor(total / length) * length;
}

/** Seitlicher Versatz −1..1 (wie `flowLateral` in display-flow.ts). */
export function seedLateral(seed: FlowSeed, along: number): number {
  return laneOffset(seed.lane, seed.wavelength, seed.phase, along);
}

/** Höchstzahl gemerkter Ströme; darüber wird geleert (Ströme verschwinden mit Abriss oder neuen Wegen). */
const MAX_STREAMS = 2_000;

/** Werte je Strom und Figurennummer; wächst nur, solange der Strom besteht. */
export class FlowSeeds {
  private readonly streams = new Map<string, FlowSeed[]>();

  /** Werte der Figuren 0..count−1 von Strom `stream` (Schlüssel `<stream>#<k>`). */
  get(stream: string, count: number): readonly FlowSeed[] {
    let seeds = this.streams.get(stream);
    if (!seeds) {
      if (this.streams.size >= MAX_STREAMS) this.streams.clear();
      seeds = [];
      this.streams.set(stream, seeds);
    }
    for (let k = seeds.length; k < count; k++) seeds.push(flowSeed(`${stream}#${k}`));
    return seeds;
  }
}

/** Linienzug mit aufsummierten Längen für die Suche nach einem Punkt in O(log n) statt O(n). */
export interface PolylineTable {
  readonly points: readonly Vec2[];
  /** Ende jedes Abschnitts (aufsummiert), nur Abschnitte mit Länge > 0. */
  readonly ends: Float64Array;
  /** Index des Anfangspunkts je Abschnitt. */
  readonly from: Int32Array;
  readonly length: number;
}

const tables = new WeakMap<readonly Vec2[], PolylineTable>();

/** Tabelle zu einem Linienzug; zwischengespeichert je Feld (Pisten bekommen bei Änderung ein neues Feld). */
export function polylineTable(points: readonly Vec2[]): PolylineTable {
  const cached = tables.get(points);
  if (cached) return cached;
  const ends: number[] = [];
  const from: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const segment = Math.hypot(b.x - a.x, b.z - a.z);
    if (segment === 0) continue;
    total += segment;
    ends.push(total);
    from.push(i - 1);
  }
  const table: PolylineTable = { points, ends: Float64Array.from(ends), from: Int32Array.from(from), length: total };
  tables.set(points, table);
  return table;
}

/** Ergebnis von `tablePoint` (wiederverwendet, keine Neuanlage je Figur). */
export interface PointOut {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
}

/** Punkt und Richtung bei `along` Metern (wie `pointAlongPolyline`: vor dem Anfang der Anfang, hinter dem Ende das Ende). */
export function tablePoint(table: PolylineTable, along: number, out: PointOut): PointOut {
  const { ends, from, points } = table;
  const n = ends.length;
  const first = points[0];
  if (n === 0 || !first) {
    out.x = first?.x ?? 0;
    out.z = first?.z ?? 0;
    out.dirX = 0;
    out.dirZ = 1;
    return out;
  }
  const d = Math.max(0, along);
  let lo = 0;
  let hi = n - 1;
  if (d >= (ends[n - 1] ?? 0)) lo = n - 1;
  else {
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((ends[mid] ?? 0) >= d) hi = mid;
      else lo = mid + 1;
    }
  }
  const i = from[lo] ?? 0;
  const a = points[i] ?? first;
  const b = points[i + 1] ?? a;
  const start = lo > 0 ? (ends[lo - 1] ?? 0) : 0;
  const segment = (ends[lo] ?? 0) - start;
  const dirX = segment > 0 ? (b.x - a.x) / segment : 0;
  const dirZ = segment > 0 ? (b.z - a.z) / segment : 1;
  const t = Math.min(d - start, segment);
  out.x = a.x + dirX * t;
  out.z = a.z + dirZ * t;
  out.dirX = dirX;
  out.dirZ = dirZ;
  return out;
}
