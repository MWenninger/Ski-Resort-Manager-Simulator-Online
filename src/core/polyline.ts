// Linienzug-Hilfen für Pisten (Abzweige, Einrasten, Wegstücke). Reine Mathematik, waagerecht gerechnet.
import { lerp } from './math';
import type { Vec2 } from './state';

/** Nächster Punkt auf einem Linienzug: Abstand zum Punkt, Position und Strecke vom Anfang (m). */
export interface PolylineHit {
  readonly distance: number;
  readonly point: Vec2;
  /** Waagerechte Strecke vom Anfang des Linienzugs bis zum Treffer. */
  readonly along: number;
}

/** Lage des Fußpunkts von `p` auf der Strecke a–b als Anteil 0…1 (bei a = b: 0). */
function projectionParameter(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const lengthSquared = abx * abx + abz * abz;
  return lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / lengthSquared));
}

export function closestPointOnPolyline(points: readonly Vec2[], target: Vec2): PolylineHit | null {
  const first = points[0];
  if (!first) return null;
  let best: PolylineHit = { distance: Math.hypot(target.x - first.x, target.z - first.z), point: { x: first.x, z: first.z }, along: 0 };
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const segment = Math.sqrt(abx * abx + abz * abz);
    const t = projectionParameter(target, a, b);
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const d = Math.hypot(target.x - px, target.z - pz);
    if (d < best.distance) best = { distance: d, point: { x: px, z: pz }, along: walked + segment * t };
    walked += segment;
  }
  return best;
}

/** Teilstück eines Linienzugs zwischen zwei Strecken vom Anfang (from ≤ to); Anfangs- und Endpunkt exakt. */
export function slicePolyline(points: readonly Vec2[], from: number, to: number): Vec2[] {
  const result: Vec2[] = [];
  let walked = 0;
  const push = (p: Vec2): void => {
    const last = result[result.length - 1];
    if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 1e-6) result.push({ x: p.x, z: p.z });
  };
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p) continue;
    const prev = points[i - 1];
    if (prev) {
      const segment = Math.hypot(p.x - prev.x, p.z - prev.z);
      const start = walked;
      const end = walked + segment;
      if (segment > 0 && end >= from && start <= to) {
        const at = (s: number): Vec2 => {
          const t = (s - start) / segment;
          return { x: prev.x + (p.x - prev.x) * t, z: prev.z + (p.z - prev.z) * t };
        };
        if (result.length === 0) push(at(Math.max(from, start)));
        push(at(Math.min(to, end)));
      }
      walked = end;
    }
  }
  if (result.length === 0 && points[0]) push(points[0]);
  return result;
}

/** Kleinster Abstand (waagerecht) eines Punktes zur Strecke a–b; bei a = b der Abstand zu a. */
function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const t = projectionParameter(p, a, b);
  return Math.hypot(p.x - (a.x + (b.x - a.x) * t), p.z - (a.z + (b.z - a.z) * t));
}

/**
 * Douglas-Peucker: vereinfacht einen Linienzug auf wenige Punkte, sodass kein weggelassener Punkt
 * weiter als `tolerance` (m) vom Ergebnis entfernt liegt. Anfang und Ende bleiben immer erhalten,
 * die Reihenfolge bleibt, die Eingabe wird nicht verändert. Rein und deterministisch.
 */
export function simplifyPolyline(points: readonly Vec2[], tolerance: number): Vec2[] {
  if (points.length <= 2) return points.map((p) => ({ x: p.x, z: p.z }));
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  // Iterativ statt rekursiv: Mausspuren können einige hundert Punkte haben.
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const range = stack.pop();
    if (!range) break;
    const [from, to] = range;
    const a = points[from];
    const b = points[to];
    if (!a || !b) continue;
    let worst = -1;
    let worstDistance = tolerance;
    for (let i = from + 1; i < to; i++) {
      const p = points[i];
      if (!p) continue;
      const d = distanceToSegment(p, a, b);
      if (d > worstDistance) {
        worstDistance = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = true;
      stack.push([from, worst], [worst, to]);
    }
  }
  const result: Vec2[] = [];
  points.forEach((p, i) => {
    if (keep[i]) result.push({ x: p.x, z: p.z });
  });
  return result;
}

/**
 * Vereinfacht eine Mausspur für eine Piste: Douglas-Peucker mit `tolerance`; hat das Ergebnis mehr als
 * `maxPoints` Punkte, wird die Toleranz verdoppelt, bis es passt (bei maxPoints ≥ 2 endet das immer).
 */
export function simplifyStroke(points: readonly Vec2[], tolerance: number, maxPoints: number): Vec2[] {
  const limit = Math.max(2, Math.floor(maxPoints));
  let tol = Math.max(tolerance, 0.01);
  let result = simplifyPolyline(points, tol);
  while (result.length > limit) {
    tol *= 2;
    result = simplifyPolyline(points, tol);
  }
  return result;
}

/** Waagerechter Abstand. */
export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

/** Waagerechte Länge eines Linienzugs. */
export function polylineLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) length += distance(a, b);
  }
  return length;
}

/**
 * Punkt nach `along` Metern (waagerecht) auf dem Linienzug, mit Fahrtrichtung (Einheitsvektor).
 * Werte außerhalb werden auf Anfang bzw. Ende geklemmt.
 */
export function pointAlongPolyline(points: readonly Vec2[], along: number): { point: Vec2; direction: Vec2 } {
  const first = points[0];
  if (!first) throw new Error('pointAlongPolyline: leerer Linienzug');
  let remaining = Math.max(0, along);
  let direction: Vec2 = { x: 0, z: 1 };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const segment = distance(a, b);
    if (segment === 0) continue;
    direction = { x: (b.x - a.x) / segment, z: (b.z - a.z) / segment };
    if (remaining <= segment) {
      return { point: { x: a.x + direction.x * remaining, z: a.z + direction.z * remaining }, direction };
    }
    remaining -= segment;
  }
  const last = points[points.length - 1] ?? first;
  return { point: { x: last.x, z: last.z }, direction };
}

/** Punkt eines Weges in Stationskoordinaten (`side` quer, `along` längs); `rise` (optional) ist die Höhe (0 = Gelände, 1 = Deck). */
export interface PathPoint {
  readonly side: number;
  readonly along: number;
  readonly rise?: number;
}

/** Lage auf einem Weg in Stationskoordinaten mit Richtung des Teilstücks (Einheitsvektor); `rise` ist 0, wenn der Weg keine Höhe führt. */
export interface PathPose {
  readonly side: number;
  readonly along: number;
  readonly rise: number;
  readonly headingSide: number;
  readonly headingAlong: number;
}

/**
 * Punkt auf dem Weg `points` (Stationskoordinaten) beim Anteil `f` (0 bis 1, geklemmt) der waagerechten Länge, mit Richtung
 * des Teilstücks; `rise` wird mitgemischt. Entartete Teilstücke (Länge 0) werden übersprungen; hat der Weg keine Länge,
 * liegt der Punkt am letzten Wegpunkt und blickt in `endHeading` (Standard: längs).
 */
export function pointOnPath(
  points: readonly PathPoint[],
  f: number,
  endHeading: { readonly side: number; readonly along: number } = { side: 0, along: 1 },
): PathPose {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as PathPoint;
    const b = points[i] as PathPoint;
    total += Math.hypot(b.side - a.side, b.along - a.along);
  }
  let rest = Math.min(1, Math.max(0, f)) * total;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as PathPoint;
    const b = points[i] as PathPoint;
    const segment = Math.hypot(b.side - a.side, b.along - a.along);
    if (segment <= 1e-9) continue;
    if (rest <= segment || i === points.length - 1) {
      const t = Math.min(1, rest / segment);
      return {
        side: lerp(a.side, b.side, t),
        along: lerp(a.along, b.along, t),
        rise: lerp(a.rise ?? 0, b.rise ?? 0, t),
        headingSide: (b.side - a.side) / segment,
        headingAlong: (b.along - a.along) / segment,
      };
    }
    rest -= segment;
  }
  const last = points[points.length - 1] ?? { side: 0, along: 0, rise: 0 };
  return { side: last.side, along: last.along, rise: last.rise ?? 0, headingSide: endHeading.side, headingAlong: endHeading.along };
}
