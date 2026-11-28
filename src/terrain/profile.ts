// Höhenprofil-Modus (Taste H): Boden wie eine geografische Karte zum Bauen. Reine Regeln und Texte ohne Three.js und DOM,
// damit sie in Node testbar sind; die Darstellung (Vertexfarben, Höhenlinien und Land-Streifen im Shader) steht in ground-render.ts.
// Die TypeScript-Gegenstücke zu den Shader-Formeln (Streifenwelle, Höhenlinien-Treffer) stehen nur für Tests in `profile-reference.ts`.
import { BLUE_MAX_SLOPE, difficultyForSlope, RED_MAX_SLOPE } from '../core/geometry';
import { PISTE_COLORS } from '../core/piste-colors';
import { MAX_BUILD_SLOPE } from './generate';

/** Abstand der Höhenlinien in Metern. */
export const CONTOUR_STEP = 20;
/** Jede wievielte Höhenlinie kräftig gezeichnet wird (5 × 20 m = alle 100 m). */
export const CONTOUR_MAJOR_EVERY = 5;
/**
 * Unter diesem Gefälle gilt der Boden als flach und bleibt neutral (10 %, rund 6°). Blau beginnt in `difficultyForSlope`
 * schon bei 0 %; im Höhenprofil soll aber ein Hang erst gefärbt werden, wenn man auf ihm überhaupt merklich abfährt.
 */
export const PROFILE_FLAT_SLOPE = 0.1;

/** Stufen der Steilheit im Höhenprofil: neutral, die drei Pistenarten, darüber nicht mehr bebaubar. */
export type SlopeBand = 'flat' | 'blue' | 'red' | 'black' | 'steep';

/** Alle Stufen von flach nach steil (Reihenfolge der Legende). */
export const SLOPE_BANDS: readonly SlopeBand[] = ['flat', 'blue', 'red', 'black', 'steep'];

/**
 * Steilheitsstufe aus dem Gefälle (0.25 = 25 %): unter `PROFILE_FLAT_SLOPE` flach, danach die Schwierigkeit der Piste
 * nach `difficultyForSlope` (blau unter 25 %, rot bis 40 %, schwarz darüber), über `MAX_BUILD_SLOPE` (90 %) zu steil zum Bauen.
 */
export function slopeBand(slope: number): SlopeBand {
  if (slope > MAX_BUILD_SLOPE) return 'steep';
  if (slope < PROFILE_FLAT_SLOPE) return 'flat';
  return difficultyForSlope(slope);
}

/**
 * Ungekauftes Land im Höhenprofil: Der Boden dort wird zum Grau gedämpft (`LAND_DIM`) und zusätzlich
 * gestreift, in der Gegenrichtung zur Schraffur „nicht bebaubar“ (x − z statt x + z) und breiter, damit sich beide
 * unterscheiden lassen. Die Streifen sind eine Funktion der Weltlage (kein Textur-Raster), im Shader (ground-render.ts) mit denselben
 * Konstanten gerechnet; die Umrisse sind die Rechtecke des eigenen Landes (`ownedRects`, dieselbe Uniform wie der Randnebel).
 */
export const LAND_HATCH_PERIOD = 24;
/** Schwelle der Dreieckswelle (0 bis 1), ab der ein Streifen beginnt: kleiner = breitere Streifen. */
export const LAND_HATCH_EDGE = 0.55;
/** Wie stark der Boden dort zum Grau (Helligkeit der Farbe) gedämpft wird, 0 bis 1. */
export const LAND_DIM = 0.55;
/** Wie stark die Streifen dunkeln, 0 bis 1 (Mischung zur Streifenfarbe `LAND_HATCH_COLOR`). */
export const LAND_HATCH_STRENGTH = 0.5;
/** Farbe der Streifen (RGB 0 bis 1), kühles dunkles Schiefergrau. */
export const LAND_HATCH_COLOR = [0.24, 0.27, 0.32] as const;

/** Mischt zwei Farben 0xRRGGBB (t = 0 ergibt a, t = 1 ergibt b). */
export function mixHex(a: number, b: number, t: number): number {
  const channel = (shift: number): number => {
    const ca = (a >> shift) & 0xff;
    const cb = (b >> shift) & 0xff;
    return Math.round(ca + (cb - ca) * t) & 0xff;
  };
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** Neutraler, heller Grund für flache Flächen (leicht kühles Grau, damit Linien und Farben gut sichtbar bleiben). */
const NEUTRAL = 0xe9edf0;
/** Anteil der Pistenfarbe an der Stufenfarbe: kräftig genug zum Lesen, hell genug für die Höhenlinien. */
const BAND_TINT = 0.62;

/** Bodenfarbe je Steilheitsstufe, aus den Pistenfarben der Darstellung (`PISTE_COLORS`) abgeleitet. */
export const SLOPE_BAND_COLORS: Readonly<Record<SlopeBand, number>> = {
  flat: NEUTRAL,
  blue: mixHex(NEUTRAL, PISTE_COLORS.blue, BAND_TINT),
  red: mixHex(NEUTRAL, PISTE_COLORS.red, BAND_TINT),
  black: mixHex(NEUTRAL, PISTE_COLORS.black, BAND_TINT),
  // Zu steil: dunkles Rotbraun (zwischen Schwarz und Rot); zusätzlich schraffiert, weil unbebaubar.
  steep: mixHex(PISTE_COLORS.black, PISTE_COLORS.red, 0.4),
};

/** Farbe des Bodens im Höhenprofil an einem Punkt mit diesem Gefälle. */
export function profileColor(slope: number): number {
  return SLOPE_BAND_COLORS[slopeBand(slope)];
}

/** Gefälle (Verhältnis) als Winkel in Grad. */
export function slopeDegrees(slope: number): number {
  return (Math.atan(slope) * 180) / Math.PI;
}

/** Ein Eintrag der Legende. */
export interface LegendEntry {
  band: SlopeBand;
  /** Kurzname, z. B. „Blau“. */
  label: string;
  /** Bereich als Text mit Prozent und Grad, z. B. „10–25 % (6–14°)“. */
  range: string;
  /** Bodenfarbe der Stufe (0xRRGGBB). */
  color: number;
}

const percent = (slope: number): number => Math.round(slope * 100);
const degrees = (slope: number): number => Math.round(slopeDegrees(slope));

/** Gefälle-Grenzen der Stufen aus dem Code: flach/blau, blau/rot (25 %), rot/schwarz (40 %), schwarz/zu steil (90 %). */
export const BAND_LIMITS = { flat: PROFILE_FLAT_SLOPE, blue: BLUE_MAX_SLOPE, red: RED_MAX_SLOPE, black: MAX_BUILD_SLOPE } as const;

/** Legende des Höhenprofils: Stufen mit Bereich und Farbe, dazu der Hinweis auf die Höhenlinien. */
export function profileLegend(): { entries: LegendEntry[]; contours: string; hatch: string; land: string } {
  const { flat, blue, red, black } = BAND_LIMITS;
  return {
    entries: [
      { band: 'flat', label: 'Flach', range: `unter ${percent(flat)} % (${degrees(flat)}°)`, color: SLOPE_BAND_COLORS.flat },
      { band: 'blue', label: 'Blau', range: `${percent(flat)}–${percent(blue)} % (${degrees(flat)}–${degrees(blue)}°)`, color: SLOPE_BAND_COLORS.blue },
      { band: 'red', label: 'Rot', range: `${percent(blue)}–${percent(red)} % (${degrees(blue)}–${degrees(red)}°)`, color: SLOPE_BAND_COLORS.red },
      { band: 'black', label: 'Schwarz', range: `${percent(red)}–${percent(black)} % (${degrees(red)}–${degrees(black)}°)`, color: SLOPE_BAND_COLORS.black },
      { band: 'steep', label: 'Zu steil zum Bauen', range: `über ${percent(black)} % (${degrees(black)}°)`, color: SLOPE_BAND_COLORS.steep },
    ],
    contours: `Höhenlinien alle ${CONTOUR_STEP} m, alle ${CONTOUR_STEP * CONTOUR_MAJOR_EVERY} m kräftig`,
    hatch: 'Schraffiert: nicht bebaubar',
    land: 'Grau gestreift: Land noch nicht gekauft',
  };
}
