// Detailstufen der Lifte: Fahrzeuge und Stützen werden je nach Kameraabstand voll
// (nah), vereinfacht (mittel) oder als einfacher Körper (fern) gezeichnet. Rein (kein three.js, keine Zeit, kein Zufall): die
// Darstellung (`lift-render.ts`) fragt hier je Fahrzeug bzw. je Stützenabschnitt und Bild nach der Stufe. Die Reichweiten kommen
// aus dem Qualitätsprofil (`liftNearRange`, `liftMidRange` in src/app/settings.ts).
import type { Vec2 } from '../core/state';

export type LiftDetail = 'near' | 'mid' | 'far';

/** Reichweiten der Stufen (m): bis `near` volles Modell, bis `mid` vereinfacht, dahinter fern. */
export interface LiftDetailRanges {
  readonly near: number;
  readonly mid: number;
}

/** Stufe im Abstand `distance` (m); ohne Reichweiten immer das volle Modell (Tests, erstes Bild ohne Kamera). */
export function liftDetail(distance: number, ranges: LiftDetailRanges | undefined): LiftDetail {
  if (!ranges || !(distance >= ranges.near)) return 'near';
  return distance < ranges.mid ? 'mid' : 'far';
}

/** Stützen eines Abschnitts liegen höchstens so weit (m, waagerecht) vom ersten Mast des Abschnitts entfernt. */
export const PYLON_SECTION_SPAN = 260;
/** Höchstens so viele Stützen je Abschnitt (ein Zeichenaufruf je Abschnitt). */
export const PYLON_SECTION_MAX = 3;

/**
 * Teilt die Stützen (in Reihenfolge entlang der Fahrlinie) in Abschnitte: ein neuer Abschnitt beginnt, sobald eine Stütze mehr als
 * `PYLON_SECTION_SPAN` vom ersten Mast des laufenden Abschnitts entfernt ist oder dieser schon `PYLON_SECTION_MAX` Stützen hat.
 * Ergebnis: Indizes je Abschnitt.
 */
export function pylonSections(points: readonly Vec2[], span = PYLON_SECTION_SPAN, max = PYLON_SECTION_MAX): number[][] {
  const sections: number[][] = [];
  let current: number[] = [];
  let first: Vec2 | undefined;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p) continue;
    if (first && (current.length >= max || Math.hypot(p.x - first.x, p.z - first.z) > span)) {
      sections.push(current);
      current = [];
      first = undefined;
    }
    first ??= p;
    current.push(i);
  }
  if (current.length > 0) sections.push(current);
  return sections;
}
