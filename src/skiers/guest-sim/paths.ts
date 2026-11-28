// Positionen als Funktion der Zeit: Fahrlinie, Strecke mit Spur, Fußweg; aus sim.ts herausgelöst.
// `alongResult` ist ein geteilter, veränderlicher Puffer und bleibt modulintern.
import type { SimContext } from '../../core/game';
import type { Guest, Vec2, Vec3 } from '../../core/state';
import type { Terrain } from '../../core/terrain';
import { distance, riderPoint } from '../../core/geometry';
import type { LiftInfo, Network, PisteInfo } from '../network';
import { progressAt, walkPoint } from '../motion';
import { rideInfo } from './net-lookup';
import { guestTraits, offsetFromTraits } from './traits';
import { LANE_HALF_WIDTH_SHARE } from './tuning';

/** Fortschritt der Fahrenden eines Lifts (0 für Gäste, die nicht mehr fahren). */
export function riderProgress(guest: Guest, time: number): number {
  const a = guest.activity;
  return a.kind === 'riding' ? progressAt(a, time) : 0;
}

/** Punkt auf der Fahrlinie bei `progress`; die Talfahrt nutzt dieselbe Fahrlinie rückwärts (0 = Bergstation). */
export function seatPoint(info: LiftInfo, progress: number): Vec3 {
  return riderPoint(info.ridePath, info.descent ? 1 - progress : progress);
}

/**
 * Position im Lift: exakt wie die Lift-Darstellung (Fahrlinie je Lifttyp aus core/geometry.ts:
 * Sessel/Kabine unter dem Seil, beim Schlepplift am Boden). Progress läuft über alle Abschnitte.
 */
export function setSeatPosition(guest: Guest, info: LiftInfo, progress: number): void {
  const p = seatPoint(info, progress);
  guest.position.x = p.x;
  guest.position.y = p.y;
  guest.position.z = p.z;
}

/**
 * Längen und Richtungen der Abschnitte eines Linienzugs, einmal je Strecke berechnet (pointAlongPolyline rechnete
 * für jeden Abfahrer in jedem Schritt alle Abschnittslängen mit Math.hypot neu).
 */
export interface PolylineSegments {
  readonly points: readonly Vec2[];
  readonly count: number;
  readonly length: Float64Array;
  readonly dirX: Float64Array;
  readonly dirZ: Float64Array;
}
export const segmentCache = new WeakMap<PisteInfo, PolylineSegments>();

export function segmentsOf(info: PisteInfo): PolylineSegments {
  // Der Linienzug beim Bau des Netzes (`info.points`), nicht `info.piste.points`: nach `editPiste` rechnet ein altes
  // Netz so weiter mit der alten Geometrie (Abgleich in `reconcile`).
  const points = info.points;
  const cached = segmentCache.get(info);
  // Gültig, solange derselbe Linienzug mit gleich vielen Punkten dahintersteht (das Netz wird bei Änderungen neu gebaut).
  if (cached && cached.points === points && cached.count === points.length) return cached;
  const n = points.length;
  const length = new Float64Array(n);
  const dirX = new Float64Array(n);
  const dirZ = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) {
      length[i] = NaN;
      continue;
    }
    // Gleiche Rechnung wie pointAlongPolyline (src/core/geometry.ts), damit die Positionen bitgleich bleiben.
    const segment = distance(a, b);
    length[i] = segment;
    if (segment === 0) continue;
    dirX[i] = (b.x - a.x) / segment;
    dirZ[i] = (b.z - a.z) / segment;
  }
  const result: PolylineSegments = { points, count: n, length, dirX, dirZ };
  segmentCache.set(info, result);
  return result;
}

/** Wie pointAlongPolyline, aber mit vorberechneten Abschnitten; schreibt Punkt und Richtung nach `out`. */
export function alongPolyline(info: PisteInfo, along: number, out: { px: number; pz: number; dx: number; dz: number }): void {
  const seg = segmentsOf(info);
  const points = seg.points;
  const first = points[0];
  if (!first) throw new Error('pointAlongPolyline: leerer Linienzug');
  let remaining = Math.max(0, along);
  let dx = 0;
  let dz = 1;
  for (let i = 1; i < seg.count; i++) {
    const segment = seg.length[i] ?? NaN;
    // Lücke im Linienzug (kommt nicht vor): wie im Original überspringen.
    if (Number.isNaN(segment) || segment === 0) continue;
    dx = seg.dirX[i] ?? 0;
    dz = seg.dirZ[i] ?? 0;
    if (remaining <= segment) {
      const a = points[i - 1] ?? first;
      out.px = a.x + dx * remaining;
      out.pz = a.z + dz * remaining;
      out.dx = dx;
      out.dz = dz;
      return;
    }
    remaining -= segment;
  }
  const last = points[points.length - 1] ?? first;
  out.px = last.x;
  out.pz = last.z;
  out.dx = dx;
  out.dz = dz;
}
const alongResult = { px: 0, pz: 0, dx: 0, dz: 1 };

/** Punkt (x, z) eines Abfahrers auf der Strecke bei `progress`, mit seitlichem Versatz seiner Spur. */
export function skiPoint(guest: Guest, info: PisteInfo, progress: number): Vec2 {
  const along = progress * info.length;
  alongPolyline(info, along, alongResult);
  const offset = offsetFromTraits(guestTraits(guest), along) * info.piste.width * LANE_HALF_WIDTH_SHARE;
  return { x: alongResult.px - alongResult.dz * offset, z: alongResult.pz + alongResult.dx * offset };
}

export function setSkiPosition(ctx: SimContext, guest: Guest, info: PisteInfo, progress: number): void {
  const p = skiPoint(guest, info, progress);
  guest.position.x = p.x;
  guest.position.z = p.z;
  guest.position.y = ctx.terrain.heightAt(p.x, p.z);
}

/**
 * Position eines Gasts zur Zeit `time` aus Bewegungsstart und -ende (reine Funktion, schreibt nichts). Fahrende und
 * Abfahrende brauchen das Netz (Fahrlinie bzw. Strecke); ohne passenden Eintrag gilt `guest.position`.
 */
export function guestPosition(terrain: Pick<Terrain, 'heightAt'>, net: Network | null, guest: Guest, time: number): Vec3 {
  const a = guest.activity;
  if (a.kind === 'walking' || a.kind === 'leaving' || (a.kind === 'eating' && a.until === null)) {
    const p = walkPoint(a, guest.position, time);
    if (p) return { x: p.x, y: terrain.heightAt(p.x, p.z), z: p.z };
  } else if (a.kind === 'riding') {
    const info = net ? rideInfo(net, a.liftId) : undefined;
    if (info) return seatPoint(info, progressAt(a, time));
  } else if (a.kind === 'skiing') {
    const info = net?.pisteById.get(a.pisteId);
    if (info) {
      const p = skiPoint(guest, info, progressAt(a, time));
      return { x: p.x, y: terrain.heightAt(p.x, p.z), z: p.z };
    }
  }
  return { x: guest.position.x, y: guest.position.y, z: guest.position.z };
}

/** Schreibt die Position zur aktuellen Zeit in `guest.position` (vor einem Wechsel der Aktivität mitten in einer Bewegung). */
export function materialize(ctx: SimContext, net: Network, guest: Guest): void {
  const p = guestPosition(ctx.terrain, net, guest, ctx.state.time);
  guest.position.x = p.x;
  guest.position.y = p.y;
  guest.position.z = p.z;
}

/** Setzt den Gast genau aufs Ziel eines Fußwegs. */
export function arriveAt(ctx: SimContext, guest: Guest, target: Vec2): void {
  guest.position.x = target.x;
  guest.position.z = target.z;
  guest.position.y = ctx.terrain.heightAt(target.x, target.z);
}
