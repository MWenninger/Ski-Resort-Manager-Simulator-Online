// Lage der Terrassen-Kleinteile der Hütten (nur Darstellung, reine Zahlen ohne Three.js): Liegestühle mit Sonnenschirm auf den
// freien Enden der Terrasse und ein Skiständer neben dem Haus. Die Modelle (`hut-render.ts`, `hut-models.ts`) bauen die Teile
// fest in die nahe Stufe ein (die Fernstufe ist ein Kasten ohne sie), der Test prüft, dass nichts auf Tischen, Bänken oder in der Türlücke steht.
// Hütten-Koordinaten: Ursprung auf dem Gelände in der Mitte des Hauses, Front +z, Höhe y über dem Ursprung.
import {
  HUT_DOOR_GAP,
  LODGE_BENCH_DZ,
  LODGE_BENCH_LENGTH,
  LODGE_DEPTH,
  LODGE_FLOOR_RISE,
  LODGE_PORCH_CENTER_Z,
  LODGE_PORCH_DEPTH,
  LODGE_TABLE_X,
  SUMMIT_DECK_HEIGHT,
  SUMMIT_DEPTH,
  SUMMIT_LOUNGE_Z,
  SUMMIT_TABLE_X,
  SUMMIT_TERRACE_EXTRA_WIDTH,
  SUMMIT_WIDTH,
  lodgePorchWidth,
} from '../core/building-dims';
import { hashUnitNumber } from '../core/hash';

/** Liegestuhl auf der Terrasse: Mitte (x, z), Höhe der Terrassenoberfläche `y`, Blick/Längsrichtung entlang z; `yaw` dreht um die Höhenachse. */
export interface Lounger {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly yaw: number;
  /** Farbe des Polsters (Index in `LOUNGER_COLORS`). */
  readonly color: number;
}

/** Sonnenschirm: Stockfuß (x, z, y), Schirmmitte um `shift` zum Liegestuhl hin versetzt (m, in x), Farbe aus `UMBRELLA_COLORS`. */
export interface Umbrella {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly shiftX: number;
  readonly color: number;
}

/** Skiständer neben dem Haus: Mitte (x, z) auf dem Boden (y relativ zum Ursprung), Länge `length` entlang x, Zahl der Skipaare, Farben je Paar. */
export interface SkiRack {
  readonly x: number;
  readonly z: number;
  readonly length: number;
  readonly pairs: readonly number[];
}

export interface TerraceDetails {
  readonly loungers: readonly Lounger[];
  readonly umbrellas: readonly Umbrella[];
  readonly rack: SkiRack;
}

/** Polsterfarben der Liegestühle und Schirmfarben (Hex); Skifarben der Paare im Ständer. */
export const LOUNGER_COLORS: readonly number[] = [0x2f6fe0, 0xe0b92f, 0xd9483b];
export const UMBRELLA_COLORS: readonly number[] = [0xd9483b, 0x2f6fe0, 0xf1ede4, 0xe0b92f];
export const SKI_COLORS: readonly number[] = [0xc23b2e, 0x2f6fe0, 0x1f1f23, 0xe0b92f, 0x2e8b57, 0xf2f2f2];

/** Maße des Liegestuhls (m): Breite quer, Länge längs. */
export const LOUNGER_WIDTH = 0.6;
export const LOUNGER_LENGTH = 1.6;
/** Halbe Breite des Schirmdachs (m). */
export const UMBRELLA_RADIUS = 1.1;
/** Der Schirm steht so weit (m) neben der Liegestuhl-Mitte, zur Hausmitte hin (der Liegestuhl liegt halb im Schatten). */
export const UMBRELLA_POLE_OFFSET = 0.55;
/** Skiständer: Länge (m) und Tiefe. */
export const RACK_DEPTH = 0.5;

/** Oberfläche der Veranda der Berghütte (m über dem Ursprung): Bohlen (Oberkante `LODGE_FLOOR_RISE`) plus Schneehaube. */
const LODGE_DECK_TOP = LODGE_FLOOR_RISE + 0.06;
/** Berghütte: Liegestuhl-Mitte so weit (m) innerhalb des Verandarandes. */
const LODGE_LOUNGER_INSET = 0.65;
/** Berghütte: Skiständer so weit (m) neben dem Verandarand, links (−x), so dass er vor dem Fahnenmast (rechts) bleibt. */
const LODGE_RACK_GAP = 1.5;

/** Halbe Ausdehnung (m) in x: Tisch und Bank der Berghütte sind 1,8 m lang, die Loungetische des Gipfelrestaurants (Tisch 1,0, Sofa 0,9 m) 0,5 m halb. */
const LODGE_TABLE_HALF = LODGE_BENCH_LENGTH / 2;
const SUMMIT_TABLE_HALF = 0.5;

/** Farbe aus der Liste nach einem festen Zufallswert (gleich je Hütte und Stufe). */
function pick(count: number, n: number, salt: number): number {
  return Math.min(count - 1, Math.floor(hashUnitNumber(n, salt) * count));
}

function skiPairs(count: number, seed: number): number[] {
  return Array.from({ length: count }, (_, i) => pick(SKI_COLORS.length, seed * 17 + i, 401));
}

/** Stufe auf 1 bis 3 begrenzen. */
function stage(level: number): number {
  return Math.min(Math.max(Math.round(level) || 1, 1), LODGE_TABLE_X.length);
}

/** Terrassen-Kleinteile der Berghütte der Stufe `level`: je Ende der Veranda ein Liegestuhl mit Schirm, Skiständer links vom Haus. */
export function lodgeDetails(level: number): TerraceDetails {
  const l = stage(level);
  const porch = lodgePorchWidth(l);
  const loungers: Lounger[] = [];
  const umbrellas: Umbrella[] = [];
  for (const sign of [-1, 1]) {
    const x = sign * (porch / 2 - LODGE_LOUNGER_INSET);
    loungers.push({ x, z: LODGE_PORCH_CENTER_Z + 0.1, y: LODGE_DECK_TOP, yaw: 0, color: pick(LOUNGER_COLORS.length, l * 2 + (sign > 0 ? 1 : 0), 402) });
    umbrellas.push({ x: x - sign * UMBRELLA_POLE_OFFSET, z: LODGE_PORCH_CENTER_Z + 0.1, y: LODGE_DECK_TOP, shiftX: sign * (UMBRELLA_POLE_OFFSET - 0.15), color: pick(UMBRELLA_COLORS.length, l * 2 + (sign > 0 ? 1 : 0), 403) });
  }
  const rack: SkiRack = { x: -(porch / 2 + LODGE_RACK_GAP), z: LODGE_DEPTH / 2 + 0.6, length: 1.8, pairs: skiPairs(3 + 2 * l, l) };
  return { loungers, umbrellas, rack };
}

/** Mitte der Terrasse des Gipfelrestaurants in x: halbe Breite der Platte. */
const SUMMIT_TERRACE_HALF = (SUMMIT_WIDTH + SUMMIT_TERRACE_EXTRA_WIDTH) / 2;
/** Liegestuhl-Mitte des Gipfelrestaurants (x), jenseits der äußeren Loungetische und der Glasbrüstung. */
const SUMMIT_LOUNGER_X = 6.5;

/** Terrassen-Kleinteile des Gipfelrestaurants: Liegestuhl mit Schirm an beiden Enden der Terrasse, Skiständer rechts vor dem Gebäude. */
export function summitDetails(): TerraceDetails {
  const loungers: Lounger[] = [];
  const umbrellas: Umbrella[] = [];
  const z = SUMMIT_LOUNGE_Z;
  for (const sign of [-1, 1]) {
    const x = sign * SUMMIT_LOUNGER_X;
    loungers.push({ x, z, y: SUMMIT_DECK_HEIGHT, yaw: 0, color: pick(LOUNGER_COLORS.length, sign > 0 ? 7 : 6, 402) });
    umbrellas.push({ x: x - sign * UMBRELLA_POLE_OFFSET, z, y: SUMMIT_DECK_HEIGHT, shiftX: sign * (UMBRELLA_POLE_OFFSET - 0.15), color: pick(UMBRELLA_COLORS.length, sign > 0 ? 7 : 6, 403) });
  }
  const rack: SkiRack = { x: SUMMIT_TERRACE_HALF + 1.7, z: SUMMIT_DEPTH / 2 + 0.8, length: 1.8, pairs: skiPairs(6, 9) };
  return { loungers, umbrellas, rack };
}

/** Besetzter Bereich in x (von … bis …) einer Reihe Tische samt Bänken (m): äußerste Tische ± halbe Ausdehnung `half`. */
export function tableSpan(xs: readonly number[], half: number): [number, number] {
  return [Math.min(...xs) - half, Math.max(...xs) + half];
}

/** Besetzte Bereiche in x der Tischreihe der Terrasse und die z-Ausdehnung der Bänke (für die Prüfung der Freiräume). */
export function tableZone(type: 'lodge' | 'summit', level = 1): { span: [number, number]; z0: number; z1: number } {
  if (type === 'summit') return { span: tableSpan(SUMMIT_TABLE_X, SUMMIT_TABLE_HALF), z0: SUMMIT_LOUNGE_Z - 1.2, z1: SUMMIT_LOUNGE_Z + 1.2 };
  const xs = LODGE_TABLE_X[stage(level) - 1] ?? [];
  return { span: tableSpan(xs, LODGE_TABLE_HALF), z0: LODGE_PORCH_CENTER_Z + (LODGE_BENCH_DZ[0] ?? 0) - 0.2, z1: LODGE_PORCH_CENTER_Z + (LODGE_BENCH_DZ[1] ?? 0) + 0.2 };
}

/** Türlücke (halbe Breite, m) des Geländers vor der Tür. */
export const DOOR_GAP_HALF = HUT_DOOR_GAP / 2;
/** Halbe Tiefe der Veranda (m), für die Prüfung. */
export const PORCH_HALF_DEPTH = LODGE_PORCH_DEPTH / 2;
