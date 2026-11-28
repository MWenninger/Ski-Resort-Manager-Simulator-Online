// Bewegung der Gäste als Funktion der Zeit (ereignisbasierte Simulation). Reine Funktionen, kein Three.js, kein DOM.
// Die Simulation schreibt beim Start einer Bewegung Startzeit und Ankunftszeit in die Aktivität (`since`, `until`);
// Fortschritt und Position für die aktuelle Zeit folgen daraus, ohne dass der Gast in jedem Schritt angefasst wird.
import type { Guest, GuestActivity, Vec2 } from '../core/state';

/** Gehgeschwindigkeit zu Fuß in m/s. */
export const WALK_SPEED = 1.5;
/** Bis hier gilt ein Ziel zu Fuß als erreicht (m). */
export const ARRIVE_DISTANCE = 1.5;

/** Spurformel: Anteil der festen Spur und der Schwünge am seitlichen Versatz (zusammen 1). */
export const LANE_SHARE = 0.65;
export const SWING_SHARE = 0.35;
/** Wellenlänge der Schwünge (m): kürzeste und Spanne darüber, je Gast bzw. Figur fest aus der Id. */
export const SWING_WAVELENGTH_MIN = 14;
export const SWING_WAVELENGTH_SPAN = 14;

/**
 * Seitlicher Versatz in [-1, 1] auf der Piste: feste Spur `lane` (−1 bis 1) plus sanfte Schwünge mit Wellenlänge und
 * Phase, nach der Strecke `along` (m). Eine Formel für die Simulation (traits.ts) und die Darstellung (display-flow.ts).
 */
export function laneOffset(lane: number, wavelength: number, phase: number, along: number): number {
  const value = lane * LANE_SHARE + Math.sin(along / wavelength + phase) * SWING_SHARE;
  return Math.max(-1, Math.min(1, value));
}

/** Aktivitäten mit Fortschritt und Zeitfenster (Lift, Piste). */
type Timed = { progress: number; since?: number; until?: number };

/**
 * Fortschritt (0 bis 1) einer Fahrt im Lift oder einer Abfahrt zur Zeit `time`: gleichmäßig von `progress` (Zeit `since`)
 * bis 1 (Zeit `until`). Fehlen die Zeitfelder, gilt `progress` unverändert.
 */
export function progressAt(a: Timed, time: number): number {
  const { since, until } = a;
  if (since === undefined || until === undefined) return a.progress;
  if (time >= until) return 1;
  if (time <= since) return a.progress;
  return a.progress + ((1 - a.progress) * (time - since)) / (until - since);
}

/** Zeit, zu der eine Fahrt bzw. Abfahrt den Fortschritt `progress` erreicht (≥ `since`); `until`, wenn nie. */
export function timeAtProgress(a: Timed & { since: number; until: number }, progress: number): number {
  if (progress >= 1 || a.progress >= 1) return a.until;
  if (progress <= a.progress) return a.since;
  return a.since + ((progress - a.progress) / (1 - a.progress)) * (a.until - a.since);
}

/** Gehende Aktivität mit Startpunkt: Gehen, Hütten-Anmarsch (noch nicht angekommen) und Abreise. */
export function isWalkingActivity(a: GuestActivity): a is Extract<GuestActivity, { kind: 'walking' | 'leaving' }> | (Extract<GuestActivity, { kind: 'eating' }> & { until: null }) {
  return a.kind === 'walking' || a.kind === 'leaving' || (a.kind === 'eating' && a.until === null);
}

/**
 * Wo ein Gast zu Fuß zur Zeit `time` ist: geradeaus von `from` (bzw. `fallback`) in Richtung Ziel, mit WALK_SPEED ab
 * `since`; am Ziel (auf ARRIVE_DISTANCE heran) steht er genau darauf. Gibt null, wenn die Aktivität keine Gehbewegung ist.
 */
export function walkPoint(a: GuestActivity, fallback: Vec2, time: number): Vec2 | null {
  if (!isWalkingActivity(a)) return null;
  const from = a.from ?? fallback;
  const dx = a.target.x - from.x;
  const dz = a.target.z - from.z;
  const d = Math.hypot(dx, dz);
  const walked = a.since === undefined ? 0 : Math.max(0, time - a.since) * WALK_SPEED;
  if (d <= Math.max(walked, ARRIVE_DISTANCE) || d === 0) return { x: a.target.x, z: a.target.z };
  return { x: from.x + (dx / d) * walked, z: from.z + (dz / d) * walked };
}

/** Position eines gehenden Gasts zur Zeit `time` (Darstellung); null, wenn er nicht geht. Sonst gilt `guest.position`. */
export function guestWalkPoint(guest: Pick<Guest, 'activity' | 'position'>, time: number): Vec2 | null {
  return walkPoint(guest.activity, guest.position, time);
}
