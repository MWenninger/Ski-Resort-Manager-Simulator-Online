// Startrichtung des Fahrmodus beim Werkzeug „Fahren“: bergab am angeklickten Punkt (reine Funktion, nur Gelände lesen).
import type { Terrain } from '../core/terrain';

/** Abstand der Höhenproben für das Gefälle (m). */
const PROBE = 5;
/** Flacher als dieses Gefälle (Höhe je Meter) gilt als eben: dann zeigt der Fahrer talwärts (+z). */
const MIN_GRADE = 0.02;

/** Blickrichtung bergab als Winkel in der x-z-Ebene (0 = +x, π/2 = +z); bei zu flachem Gelände π/2. */
export function downhillHeading(terrain: Pick<Terrain, 'heightAt'>, x: number, z: number): number {
  const gradX = (terrain.heightAt(x + PROBE, z) - terrain.heightAt(x - PROBE, z)) / (2 * PROBE);
  const gradZ = (terrain.heightAt(x, z + PROBE) - terrain.heightAt(x, z - PROBE)) / (2 * PROBE);
  if (Math.hypot(gradX, gradZ) < MIN_GRADE) return Math.PI / 2;
  return Math.atan2(-gradZ, -gradX);
}
