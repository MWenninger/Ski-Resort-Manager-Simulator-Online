// Maße der Liftstützen an einer einzigen Stelle: die Zeichnung (`src/resort/pylon-render.ts`, `lift-render.ts`) und die Hindernisse
// des Fahrmodus (`src/rider/obstacles.ts`) lesen sie von hier. Der Wächtertest
// `src/resort/pylon-dims.test.ts` vergleicht sie mit der gebauten Geometrie. Maße in Metern, reine Konstanten und Funktionen.
import type { LiftType } from './state';

/** Durchmesser des konischen Rohrmastes am Fuß je Lifttyp (m); oben `MAST_TOP_RATIO` davon. */
export const PYLON_THICKNESS: Readonly<Record<LiftType, number>> = {
  drag: 0.45,
  chair4: 0.6,
  chair6: 0.7,
  chair8: 0.8,
  gondola: 0.95,
};

/** Abstand der Stützen entlang eines geraden Seils bzw. der Schleppliftlinie je Lifttyp (m, waagerecht). */
export const PYLON_SPACING: Readonly<Record<LiftType, number>> = {
  drag: 60,
  chair4: 125,
  chair6: 125,
  chair8: 125,
  gondola: 180,
};

/** Durchmesser des Mastes oben im Verhältnis zum Fuß (konischer Rohrmast). */
export const MAST_TOP_RATIO = 0.62;
/** Betonfundament: Kantenlänge im Verhältnis zum Mastdurchmesser, Mindestkante, Höhe und Höhe der Oberkante über dem Gelände (m). */
export const FOUNDATION_WIDTH_RATIO = 2.4;
export const FOUNDATION_MIN_WIDTH = 1.4;
export const FOUNDATION_HEIGHT = 1;
export const FOUNDATION_TOP = 0.45;

/** Kantenlänge des quadratischen Betonfundaments bei Mastdicke `thickness` (m): 2,4 × Dicke, mindestens 1,4 m (1,4 bis 2,28 m). */
export function foundationWidth(thickness: number): number {
  return Math.max(FOUNDATION_MIN_WIDTH, thickness * FOUNDATION_WIDTH_RATIO);
}

/** Kantenlänge des Fundaments eines Lifttyps (m). */
export function pylonFoundationWidth(type: LiftType): number {
  return foundationWidth(PYLON_THICKNESS[type]);
}

/** Radius des Mastes am Fuß eines Lifttyps (m, 0,225 bis 0,475); der Mast steht ganz im Fundament. */
export function pylonMastRadius(type: LiftType): number {
  return PYLON_THICKNESS[type] / 2;
}
