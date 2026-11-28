// REFERENZIMPLEMENTIERUNG NUR FÜR TESTS: TypeScript-Rechnung zu den Teilen des Höhenprofil-Shaders in
// `ground-render.ts` (Streifen auf ungekauftem Land, Höhenlinien). Diese Datei wird ausschließlich von Tests importiert; kein
// Spielcode ruft sie auf. Der Shader rechnet mit denselben Konstanten aus `profile.ts`, die Formeln selbst sind aber nur von Hand
// gespiegelt: Ändert jemand den Shader-Text, muss er diese Datei nachziehen, kein Test erkennt ein Auseinanderlaufen.
import { ownsPoint, type LandState } from '../core/land';
import { TERRAIN_MAP_DEPTH, TERRAIN_MAP_WIDTH } from '../core/terrain-edits';
import {
  CONTOUR_MAJOR_EVERY,
  CONTOUR_STEP,
  LAND_DIM,
  LAND_HATCH_COLOR,
  LAND_HATCH_EDGE,
  LAND_HATCH_PERIOD,
  LAND_HATCH_STRENGTH,
  mixHex,
} from './profile';

/** Liegt der Punkt auf ungekauftem Land (innerhalb der Karte, aber nicht im eigenen Land)? Außerhalb der Karte nicht. */
export function isUnownedLand(land: Pick<LandState, 'blocks'> | undefined, x: number, z: number): boolean {
  if (Math.abs(x) > TERRAIN_MAP_WIDTH / 2 || Math.abs(z) > TERRAIN_MAP_DEPTH / 2) return false;
  return !ownsPoint(land, x, z);
}

/** Streifenwelle 0 bis 1 an einer Weltlage (Dreieck, Spiegel des Shaders): 1 mitten im Streifen. */
export function landHatchWave(x: number, z: number): number {
  const u = (x - z) / LAND_HATCH_PERIOD;
  return Math.abs(u - Math.floor(u) - 0.5) * 2;
}

/** Streifen an einer Weltlage: 1 im Streifen, sonst 0 (hart, im Shader mit Bildpunkt-Glättung weich). */
export function landHatchStripe(x: number, z: number): 0 | 1 {
  return landHatchWave(x, z) >= LAND_HATCH_EDGE ? 1 : 0;
}

/**
 * Mischanteil der Streifenfarbe an einem Punkt: 0 auf eigenem Land (und außerhalb der Karte), auf ungekauftem Land
 * `LAND_HATCH_STRENGTH` im Streifen und 0 dazwischen.
 */
export function unownedHatchAmount(land: Pick<LandState, 'blocks'> | undefined, x: number, z: number): number {
  return isUnownedLand(land, x, z) ? landHatchStripe(x, z) * LAND_HATCH_STRENGTH : 0;
}

/** Bodenfarbe eines Punkts im Profil mit gedämpftem Grau und Streifen (Spiegel des Shaders, für Tests und Legende). */
export function unownedColor(base: number, stripe: 0 | 1): number {
  const lum = (((base >> 16) & 0xff) * 0.3 + ((base >> 8) & 0xff) * 0.59 + (base & 0xff) * 0.11) / 255;
  const grey = Math.round(lum * 255);
  const dimmed = mixHex(base, (grey << 16) | (grey << 8) | grey, LAND_DIM);
  if (!stripe) return dimmed;
  const hatch = (Math.round(LAND_HATCH_COLOR[0] * 255) << 16) | (Math.round(LAND_HATCH_COLOR[1] * 255) << 8) | Math.round(LAND_HATCH_COLOR[2] * 255);
  return mixHex(dimmed, hatch, LAND_HATCH_STRENGTH);
}

/** Liegt eine Höhe auf einer Höhenlinie? `level` ist die Höhe der Linie, `major` gilt für jede fünfte (alle 100 m). */
export interface ContourHit {
  level: number;
  major: boolean;
}

/**
 * Prüft, ob die Höhe `height` (m) höchstens `tolerance` (m) von einer Höhenlinie entfernt liegt (Linien alle `CONTOUR_STEP` m).
 * Gleiche Rechnung wie im Shader, dort mit der Toleranz von einem Bildpunkt.
 */
export function contourAt(height: number, tolerance = 0.5): ContourHit | null {
  const index = Math.round(height / CONTOUR_STEP);
  const level = index * CONTOUR_STEP;
  if (Math.abs(height - level) > tolerance) return null;
  return { level, major: ((index % CONTOUR_MAJOR_EVERY) + CONTOUR_MAJOR_EVERY) % CONTOUR_MAJOR_EVERY === 0 };
}
