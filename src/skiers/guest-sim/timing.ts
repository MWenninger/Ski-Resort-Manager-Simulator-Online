// Dauer von Abfahrt und Liftfahrt, Tempo der Gäste und Teilpisten-Grenzen; aus sim.ts herausgelöst.
import type { SimContext } from '../../core/game';
import type { Guest, SkillLevel } from '../../core/state';
import type { LiftInfo, PisteInfo } from '../network';
import { timeAtProgress } from '../motion';
import type { Skiing } from './data';
import { alongPolyline } from './paths';
import { guestTraits } from './traits';
import {
  BEGINNER_BRAKE,
  BEGINNER_MIN_FACTOR,
  BEGINNER_STEEP,
  EPS,
  MIN_SKI_SPEED,
  NO_SPEED_RIDE_SECONDS,
  PROFILE_SPACING,
  SKI_SPEED,
  SLOPE_BASE_FACTOR,
  SLOPE_GAIN,
  SLOPE_GAIN_CAP,
} from './tuning';

// ---------------------------------------------------------------- Abfahrtszeit

/**
 * Summen ∫ ds / Tempofaktor(Gefälle) über die Strecke (Mittellinie, alle PROFILE_SPACING m ein Messpunkt), getrennt für
 * Anfänger und alle anderen. Die Abfahrtszeit eines Gasts ist die Summe geteilt durch sein Grundtempo; das ist
 * dieselbe Zeit, die früher die Summe der Sekunden-Schritte ergab (das Tempo erreicht nie die Untergrenze).
 */
export interface RunProfile {
  readonly beginner: number;
  readonly other: number;
}
export const profileCache = new WeakMap<PisteInfo, RunProfile>();

export function runProfile(ctx: SimContext, info: PisteInfo): RunProfile {
  const known = profileCache.get(info);
  if (known) return known;
  const n = Math.max(2, Math.ceil(info.length / PROFILE_SPACING));
  const step = info.length / n;
  let beginner = 0;
  let other = 0;
  const out = { px: 0, pz: 0, dx: 0, dz: 1 };
  for (let k = 0; k < n; k++) {
    alongPolyline(info, (k + 0.5) * step, out);
    const gradient = Math.max(0, ctx.terrain.slopeAt(out.px, out.pz));
    beginner += step / speedFactor('beginner', gradient);
    other += step / speedFactor('intermediate', gradient);
  }
  const profile: RunProfile = { beginner, other };
  profileCache.set(info, profile);
  return profile;
}

/** Dauer (Spielsekunden) der restlichen Abfahrt ab `progress`. */
export function runSeconds(ctx: SimContext, guest: Guest, info: PisteInfo, progress: number): number {
  const profile = runProfile(ctx, info);
  const total = guest.skill === 'beginner' ? profile.beginner : profile.other;
  return (Math.max(0, 1 - progress) * total) / baseSpeed(guest);
}

// ---------------------------------------------------------------- Lift-Fahrzeit

/** Dauer (Spielsekunden) der restlichen Fahrt im Lift ab `progress`. */
export function rideSeconds(info: LiftInfo, progress: number): number {
  const speed = info.lift.speed;
  if (!(speed > 0)) return NO_SPEED_RIDE_SECONDS;
  return (Math.max(0, 1 - progress) * info.cableLength) / speed;
}

/** Grundtempo des Gasts in m/s (feste Eigenschaft innerhalb der Spanne seines Könnens). */
export function baseSpeed(guest: Guest): number {
  const [min, max] = SKI_SPEED[guest.skill];
  return min + (max - min) * guestTraits(guest).speedUnit;
}

/** Faktor auf das Grundtempo nach Gefälle (≥ 0); Anfänger bremsen in steilen Stellen. */
export function speedFactor(skill: SkillLevel, gradient: number): number {
  if (skill === 'beginner') return gradient > BEGINNER_STEEP ? Math.max(BEGINNER_MIN_FACTOR, 1 - (gradient - BEGINNER_STEEP) * BEGINNER_BRAKE) : 1;
  return SLOPE_BASE_FACTOR + Math.min(gradient, SLOPE_GAIN_CAP) * SLOPE_GAIN;
}

/**
 * Tempo auf der Piste in m/s nach Können und Gefälle; Anfänger bremsen in steilen Stellen.
 * Auch ohne Gefälle (flache blaue Piste) nie unter MIN_SKI_SPEED.
 */
export function skiSpeed(guest: Guest, slope: number): number {
  return Math.max(MIN_SKI_SPEED, baseSpeed(guest) * speedFactor(guest.skill, Math.max(0, slope)));
}

// ---------------------------------------------------------------- Teilpisten

/** Index der Teilpiste, auf der die Strecke bei `progress` verläuft (nie unter `from`). */
export function partAtProgress(info: PisteInfo, progress: number, from = 0): number {
  const parts = info.pisteIds.length;
  let part = Math.min(from, parts - 1);
  let end = 0;
  for (let i = 0; i <= part; i++) end += info.partLengths[i] ?? 0;
  while (part + 1 < parts && progress >= end / info.length - EPS) {
    part++;
    end += info.partLengths[part] ?? 0;
  }
  return part;
}

/** Zeit, zu der die Abfahrt die nächste Teilpisten-Grenze erreicht (Infinity bei einer einzelnen Piste oder auf der letzten Teilpiste). */
export function nextPartTime(a: Skiing, info: PisteInfo): number {
  const parts = info.pisteIds.length;
  if (parts <= 1 || a.since === undefined || a.until === undefined) return Infinity;
  const part = a.part ?? partAtProgress(info, a.progress);
  if (part + 1 >= parts) return Infinity;
  let end = 0;
  for (let i = 0; i <= part; i++) end += info.partLengths[i] ?? 0;
  const boundary = end / info.length;
  if (boundary <= a.progress) return a.since;
  return timeAtProgress({ progress: a.progress, since: a.since, until: a.until }, boundary);
}
