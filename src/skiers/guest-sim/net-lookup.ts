// Nachschlagen im Netz (Ziele, Einstiege, Fahrlinien) und Abstandsprüfungen, aus sim.ts herausgelöst.
import type { Id, Vec2 } from '../../core/state';
import { distance } from '../../core/geometry';
import { baseLiftId, DESCENT_LIFT_TYPES, isDescentId } from '../../core/lift-ids';
import { createDescent, type LiftInfo, type Network } from '../network';

export function walksTo(point: Vec2 | null, target: Vec2): boolean {
  return point !== null && Math.abs(point.x - target.x) < 1e-6 && Math.abs(point.z - target.z) < 1e-6;
}

/** Ziel ist die Bergstation einer Gondel (Einstieg der Talfahrt, auch wenn sie gerade gesperrt ist)? */
export function walksToDescentTop(net: Network, target: Vec2): boolean {
  return net.lifts.some((info) => DESCENT_LIFT_TYPES.includes(info.lift.type) && walksTo(info.lift.top, target));
}

/**
 * Lift, Abschnitt ab der Mittelstation oder Talfahrt, dessen Einstieg das Ziel ist (Talstation, Mittelstation bzw.
 * Bergstation einer Gondel). Erst die Einstiege bergauf, dann die Talfahrten.
 */
export function liftAtTarget(net: Network, target: Vec2): LiftInfo | undefined {
  for (const info of net.boardable) if (walksTo(info.lift.bottom, target)) return info;
  for (const info of net.descents) if (walksTo(info.lift.bottom, target)) return info;
  return undefined;
}

/** Talfahrten, die gerade gesperrt sind, deren Fahrende aber noch zu Ende fahren (je Eintrag bergauf einmal gebaut). */
export const closedDescentCache = new WeakMap<LiftInfo, LiftInfo>();

/**
 * Eintrag des Netzes für Fahrende: wie `net.liftById`, dazu die Talfahrt einer Gondel, deren Talfahrt gesperrt ist
 * (`descentAllowed: false`): Wer schon in der Kabine sitzt, fährt zu Ende. Folgt nur aus dem Netz (also dem Zustand).
 */
export function rideInfo(net: Network, liftId: Id): LiftInfo | undefined {
  const info = net.liftById.get(liftId);
  if (info || !isDescentId(liftId)) return info;
  const up = net.liftById.get(baseLiftId(liftId));
  if (!up || up.descent || !DESCENT_LIFT_TYPES.includes(up.lift.type)) return undefined;
  let down = closedDescentCache.get(up);
  if (!down) {
    down = createDescent(up);
    closedDescentCache.set(up, down);
  }
  return down;
}

/**
 * Sicher weiter als `limit` voneinander entfernt? Vergleicht das Quadrat des Abstands mit etwas Spielraum (1e-9), so dass
 * true nur kommt, wenn auch distance(a, b) (Math.hypot) größer als `limit` ist. Spart Math.hypot in heißen Schleifen.
 */
export function surelyFartherThan(a: Vec2, b: Vec2, limit: number): boolean {
  if (!(limit >= 0)) return false;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return dx * dx + dz * dz > limit * limit * (1 + 1e-9);
}

/** Gleich wie distance(a, b) <= limit, mit schneller Vorprüfung (surelyFartherThan). */
export function withinDistance(a: Vec2, b: Vec2, limit: number): boolean {
  if (surelyFartherThan(a, b, limit)) return false;
  return distance(a, b) <= limit;
}
