// Anzeige-Umrisse für die Bau-Vorschau: Hütten-Reichweite und Kreise. Reine Geometrie ohne Regeln, ohne Three.js
// und DOM; gelesen nur von `src/camera/` (Werkzeug-Maschine, Garagen-Radius).
import { distance, liftStations } from '../core/geometry';
import { closestPointOnPolyline } from '../core/polyline';
import type { GameState, Vec2 } from '../core/state';
import { HUT_MAX_DISTANCE } from './huts';

/** Bis zu dieser Entfernung (m) vom Mauszeiger wird die erlaubte Reichweite gezeigt. */
export const HUT_REACH_VIEW_RADIUS = 600;
/** Stützpunkte eines Halbkreises bzw. Viertelkreises der Umrisse. */
const ARC_STEPS = 10;

function arc(center: Vec2, radius: number, from: number, to: number, steps: number): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = from + ((to - from) * i) / steps;
    points.push({ x: center.x + Math.cos(angle) * radius, z: center.z + Math.sin(angle) * radius });
  }
  return points;
}

/**
 * Umriss des Bereichs höchstens `radius` um eine Mittellinie: rechts versetzt hin, Halbkreis ums Ende,
 * links versetzt zurück, Halbkreis um den Anfang (geschlossen). Versatz je Punkt entlang der gemittelten
 * Normalen – für eine Anzeige genau genug.
 */
export function offsetOutline(points: readonly Vec2[], radius: number): Vec2[] {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return [];
  if (points.length < 2) return [...arc(first, radius, 0, Math.PI * 2, ARC_STEPS * 2)];
  const normals = points.map((_, i) => {
    const a = points[Math.max(0, i - 1)] ?? first;
    const b = points[Math.min(points.length - 1, i + 1)] ?? last;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz) || 1;
    return { x: -dz / length, z: dx / length };
  });
  const side = (sign: number): Vec2[] =>
    points.map((p, i) => {
      const n = normals[i] ?? { x: 0, z: 0 };
      return { x: p.x + n.x * radius * sign, z: p.z + n.z * radius * sign };
    });
  const right = side(1);
  const left = side(-1).reverse();
  const endNormal = normals[normals.length - 1] ?? { x: 0, z: 1 };
  const startNormal = normals[0] ?? { x: 0, z: 1 };
  const endAngle = Math.atan2(endNormal.z, endNormal.x);
  const startAngle = Math.atan2(-startNormal.z, -startNormal.x);
  // Um das Ende von rechts (+Normale) über vorne nach links; um den Anfang von links über hinten nach rechts.
  const endCap = arc(last, radius, endAngle, endAngle - Math.PI, ARC_STEPS);
  const startCap = arc(first, radius, startAngle, startAngle - Math.PI, ARC_STEPS);
  return [...right, ...endCap, ...left, ...startCap, right[0] ?? first];
}

/**
 * Erlaubte Reichweite für Hütten als Linienzüge (Anzeige im Hütten-Werkzeug): je Piste in der Nähe von `near`
 * der Umriss im Abstand HUT_MAX_DISTANCE um die Mittellinie, je Station ein Kreis.
 */
export function hutReachOutlines(world: Pick<GameState, 'lifts' | 'pistes'>, near: Vec2, viewRadius = HUT_REACH_VIEW_RADIUS): Vec2[][] {
  const outlines: Vec2[][] = [];
  for (const piste of world.pistes) {
    const hit = closestPointOnPolyline(piste.points, near);
    if (!hit || hit.distance > viewRadius) continue;
    outlines.push(offsetOutline(piste.points, HUT_MAX_DISTANCE));
  }
  for (const lift of world.lifts) {
    for (const station of liftStations(lift)) {
      if (distance(station, near) > viewRadius) continue;
      outlines.push(arc(station, HUT_MAX_DISTANCE, 0, Math.PI * 2, ARC_STEPS * 2));
    }
  }
  return outlines;
}

// Für die Werkzeug-Vorschau: Umriss eines Kreises (Weichkante nicht eingezeichnet).
export function circleOutline(centre: Vec2, radius: number, segments = 32): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    points.push({ x: centre.x + Math.cos(a) * radius, z: centre.z + Math.sin(a) * radius });
  }
  return points;
}
