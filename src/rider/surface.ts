// Boden unter dem Fahrer (rein): gezeichnete Höhe, Flächennormale, Fels, Piste.
// Die Höhe kommt per Einspeisung (`heightAt`), damit die Physik auf der gezeichneten Fläche fährt
// (die Ansicht reicht `drive.groundHeight` bzw. `meshHeightAt(terrain, x, z)` hinein).
// Inzwischen liegt das Pistenband als Auflage auf genau dieser Fläche (+1 cm, `resort/piste-render.ts`): die Piste zählt hier nur noch
// für die Art des Untergrunds (Piste, Tiefschnee, Fels), nicht für die Höhe.
import { closestPointOnPolyline } from '../core/polyline';
import type { Piste } from '../core/state';
import type { Terrain } from '../core/terrain';
import { NORMAL_SAMPLE } from './tuning';

/** Höhe der befahrenen Fläche an (x, z). */
export type HeightSampler = (x: number, z: number) => number;

/** Umgebung der Fahrphysik. */
export interface RiderEnv {
  /** Für Zonen und Kartengröße. */
  readonly terrain: Terrain;
  /** Höhe der gezeichneten Fläche (im Spiel `meshHeightAt`). */
  readonly heightAt: HeightSampler;
  readonly pistes: readonly Piste[];
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Piste unter dem Fahrer: nächste Piste, deren Mittellinie höchstens halbe Breite entfernt ist. */
export interface PisteHit {
  readonly piste: Piste;
  /** Waagerechter Abstand zur Mittellinie (m). */
  readonly distance: number;
  /** Strecke entlang der Mittellinie vom Pistenanfang (m). */
  readonly along: number;
}

/** Einheitsnormale der Fläche (nach oben) aus zentralen Differenzen der Höhe. */
export function groundNormal(heightAt: HeightSampler, x: number, z: number): Vec3 {
  const e = NORMAL_SAMPLE;
  const gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
  const gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
  const len = Math.hypot(gx, 1, gz);
  return { x: -gx / len, y: 1 / len, z: -gz / len };
}

/** Gefälle (Höhe zu Strecke) der Fläche an (x, z). */
export function groundSlope(heightAt: HeightSampler, x: number, z: number): number {
  const n = groundNormal(heightAt, x, z);
  return Math.hypot(n.x, n.z) / n.y;
}

/** Fels: im Gelände-Vertrag die Zone `highAlpine` (es gibt keine eigene Zone „rock“). */
export function isRock(terrain: Terrain, x: number, z: number): boolean {
  return terrain.zoneAt(x, z) === 'highAlpine';
}

/** Nächste Piste unter (x, z) innerhalb halber Breite, sonst null. */
export function pisteAt(pistes: readonly Piste[], x: number, z: number): PisteHit | null {
  let best: PisteHit | null = null;
  const target = { x, z };
  for (const piste of pistes) {
    const hit = closestPointOnPolyline(piste.points, target);
    if (!hit || hit.distance > piste.width / 2) continue;
    if (!best || hit.distance < best.distance) best = { piste, distance: hit.distance, along: hit.along };
  }
  return best;
}
