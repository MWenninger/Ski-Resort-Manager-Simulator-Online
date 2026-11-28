// Ruhige Darstellung der Gäste im Lift und auf der Piste, reine Funktionen ohne Three.js.
// Bei 1× vergehen 240 Spielsekunden je echter Sekunde: Ein Gast fährt 1000 m Sessellift in unter einer Sekunde,
// eine Abfahrt dauert eine halbe Sekunde. Einzelne Gäste lassen sich so nicht ruhig zeigen, ohne dass die Anzeige
// dem Zustand davonläuft. Deshalb zeigt die Darstellung für Fahrende und Abfahrende einen Strom: Figuren in den
// Sesseln bzw. auf der Piste, die auf der Anzeigeuhr (src/app/display-clock.ts) ruhig fahren. Wie viele es sind und
// welches Können sie haben, folgt geglättet dem Zustand (Gäste je Lift bzw. Piste). Wer ansteht, geht, isst oder
// abreist, wird weiter an seiner Position aus dem Zustand gezeigt.
import type { SkillLevel } from '../core/state';
import { hashUnit } from '../core/hash';
import { laneOffset, SWING_WAVELENGTH_MIN, SWING_WAVELENGTH_SPAN } from './motion';
import { SKILL_WEIGHTS } from './guest-sim/tuning';

/**
 * Tempo der Figuren auf der Piste in Metern je Anzeige-Spielsekunde (2,5–7 m/s). Ungefähr wie die Gäste in der
 * Simulation (`SKI_SPEED` in guest-sim/tuning.ts, 2,5 bis 8 m/s); eigener Wert der Darstellung.
 */
export const FLOW_SKI_SPEED: readonly [number, number] = [2.5, 7];
/** Tempo der Fußgänger in Metern je Anzeige-Spielsekunde (wie WALK_SPEED in motion.ts, 1,5 m/s, leicht unterschiedlich je Figur). */
export const FLOW_WALK_SPEED: readonly [number, number] = [1.2, 1.8];
/** Zeitkonstante (echte Sekunden), mit der Anzahl und Können der gezeigten Figuren dem Zustand folgen. */
export const FLOW_TAU = 0.6;
/** Die gezeigte Anzahl auf einer Piste ändert sich erst, wenn der geglättete Wert so weit davon abweicht (gegen Flackern). */
export const COUNT_HYSTERESIS = 0.6;
export type SkillCounts = Record<SkillLevel, number>;

/** Können-Anteile als Zählung (aus einer Liste [Können, Anteil]; fehlende Stufen 0). */
function sharesFromWeights(weights: readonly (readonly [SkillLevel, number])[]): SkillCounts {
  const shares: SkillCounts = { beginner: 0, intermediate: 0, expert: 0 };
  for (const [skill, weight] of weights) shares[skill] = weight;
  return shares;
}

/** Können-Anteile, solange auf einem Lift oder einer Piste niemand unterwegs ist (aus SKILL_WEIGHTS der Simulation). */
export const DEFAULT_SKILL_SHARES: SkillCounts = sharesFromWeights(SKILL_WEIGHTS);

/** Belegung der Plätze auf der Bergfahrt: Fahrende / Plätze, zwischen 0 und 1. */
export function occupancyFraction(riders: number, slots: number): number {
  if (slots <= 0 || riders <= 0) return 0;
  return Math.min(1, riders / slots);
}

/**
 * Ist Platz `seat` in Fahrzeug `carrier` auf Umlauf `lap` besetzt? Fest je Umlauf (ein Sessel behält seine Gäste
 * auf der ganzen Bergfahrt), im Mittel ist der Anteil `fraction` der Plätze besetzt.
 */
export function seatOccupied(liftId: string, carrier: number, lap: number, seat: number, fraction: number): boolean {
  if (fraction <= 0) return false;
  return hashUnit(`${liftId}:${carrier}:${lap}`, `seat${seat}`) < fraction;
}

/** Können aus einem festen Zufallswert in [0, 1) und den Anteilen (müssen nicht normiert sein). */
export function skillFromShares(unit: number, shares: SkillCounts): SkillLevel {
  const total = shares.beginner + shares.intermediate + shares.expert;
  const s = total > 0 ? shares : DEFAULT_SKILL_SHARES;
  const sum = total > 0 ? total : 1;
  const u = unit * sum;
  if (u < s.beginner) return 'beginner';
  if (u < s.beginner + s.intermediate) return 'intermediate';
  return 'expert';
}

/** Summe der Können-Anteile, ab der sie als gesetzt gelten (sonst Standardanteile, siehe `skillsOrDefault`). */
export const MIN_SKILL_TOTAL = 0.01;

/** Summe der Zähler über alle Können-Stufen. */
export function skillTotal(counts: SkillCounts): number {
  return counts.beginner + counts.intermediate + counts.expert;
}

/** Die geglätteten Zähler, solange ihre Summe über `MIN_SKILL_TOTAL` liegt, sonst die Standardanteile (leere Ströme). */
export function skillsOrDefault(counts: SkillCounts): SkillCounts {
  return skillTotal(counts) > MIN_SKILL_TOTAL ? counts : DEFAULT_SKILL_SHARES;
}

/**
 * Strecke einer Strom-Figur auf einem Weg der Länge `length`: Tempo (aus der Spanne `[min, max]`) und Startpunkt sind aus dem
 * Schlüssel fest; am Ende beginnt die Figur wieder am Anfang.
 */
function loopAlong(key: string, displayTime: number, length: number, [min, max]: readonly [number, number]): number {
  if (length <= 0) return 0;
  const speed = min + (max - min) * hashUnit(key, 'speed');
  const total = Math.max(0, displayTime) * speed + hashUnit(key, 'start') * length;
  return total - Math.floor(total / length) * length;
}

/**
 * Strecke einer Strom-Figur auf einer Piste der Länge `length` zur Anzeigezeit: festes Tempo und fester Startpunkt
 * aus dem Schlüssel; unten angekommen beginnt sie wieder oben (wie ein Gast, der den Lift genommen hat).
 */
export function flowAlong(key: string, displayTime: number, length: number): number {
  return loopAlong(key, displayTime, length, FLOW_SKI_SPEED);
}

/** Strecke einer Fußgänger-Figur auf einem Weg der Länge `length`: festes Tempo und Startpunkt aus dem Schlüssel; am Ziel beginnt sie wieder am Start. */
export function walkAlong(key: string, displayTime: number, length: number): number {
  return loopAlong(key, displayTime, length, FLOW_WALK_SPEED);
}

/** Seitlicher Versatz in [-1, 1] einer Strom-Figur: feste Spur plus sanfte Schwünge (dieselbe Formel wie die Simulation, `laneOffset`). */
export function flowLateral(key: string, along: number): number {
  const lane = hashUnit(key, 'lane') * 2 - 1;
  const wavelength = SWING_WAVELENGTH_MIN + hashUnit(key, 'wave') * SWING_WAVELENGTH_SPAN;
  const phase = hashUnit(key, 'phase') * Math.PI * 2;
  return laneOffset(lane, wavelength, phase, along);
}

/** Gezeigte Anzahl: folgt dem geglätteten Wert, aber erst ab COUNT_HYSTERESIS Abweichung (keine flackernden Figuren). */
export function shownCount(previous: number, smoothed: number): number {
  if (Math.abs(smoothed - previous) <= COUNT_HYSTERESIS) return previous;
  return Math.max(0, Math.round(smoothed));
}
