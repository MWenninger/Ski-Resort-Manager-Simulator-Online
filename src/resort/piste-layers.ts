// Überlagerungs-Ebenen der Pistenbänder: Pisten liegen alle auf derselben Bodenfläche; wo sich zwei Bänder überdecken,
// entscheidet ein unterschiedlicher polygonOffset, welches oben liegt. Zwei sich überdeckende Bänder dürfen deshalb nicht dieselbe
// Ebene haben (gleiche Tiefe, andere Zerlegung = Flimmern). Rein: nur Geometrie aus `core`.
import { closestPointOnPolyline } from '../core/polyline';
import { pointAlongPolyline, polylineLength } from '../core/geometry';
import type { Piste } from '../core/state';

/** Abstand der Prüfpunkte entlang der Mittellinie (m). */
const SAMPLE_STEP = 4;

function bounds(piste: Piste): { x0: number; z0: number; x1: number; z1: number } {
  const half = piste.width / 2;
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const p of piste.points) {
    x0 = Math.min(x0, p.x - half);
    x1 = Math.max(x1, p.x + half);
    z0 = Math.min(z0, p.z - half);
    z1 = Math.max(z1, p.z + half);
  }
  return { x0, z0, x1, z1 };
}

/** Überdecken sich die Bänder zweier Pisten (Mittellinien näher als die halben Breiten zusammen)? */
export function pistesOverlap(a: Piste, b: Piste): boolean {
  const ba = bounds(a);
  const bb = bounds(b);
  if (ba.x0 > bb.x1 || bb.x0 > ba.x1 || ba.z0 > bb.z1 || bb.z0 > ba.z1) return false;
  const reach = (a.width + b.width) / 2;
  const length = polylineLength(a.points);
  const steps = Math.max(1, Math.ceil(length / SAMPLE_STEP));
  for (let i = 0; i <= steps; i++) {
    const p = pointAlongPolyline(a.points, (i * length) / steps).point;
    const hit = closestPointOnPolyline(b.points, p);
    if (hit && hit.distance < reach) return true;
  }
  return false;
}

/**
 * Ebene für eine neu gezeichnete Piste: die niedrigste, die keine bereits gezeichnete, überdeckende Piste benutzt; sind alle belegt,
 * die unter den Überdeckenden seltenste (niedrigste bei Gleichstand).
 */
export function chooseLayer(piste: Piste, drawn: Iterable<{ readonly piste: Piste; readonly layer: number }>, layers: number): number {
  const used = new Array<number>(layers).fill(0);
  for (const other of drawn) {
    if (other.piste.id === piste.id || !pistesOverlap(piste, other.piste)) continue;
    used[other.layer % layers]!++;
  }
  let best = 0;
  for (let layer = 0; layer < layers; layer++) {
    if (used[layer] === 0) return layer;
    if (used[layer]! < used[best]!) best = layer;
  }
  return best;
}
