// Klangmischung: wie laut das Lift- und Seilgeräusch ist. Rein, ohne Web Audio.
// Der Ton ist Darstellung: er liest nur den Zustand und die Kamera und schreibt nie in die Simulation.
import { clamp01, smoothstep } from '../core/math';
import type { DriveTelemetry } from './view';

export interface LiftInput {
  /** Anzahl der Lifte im Gebiet. */
  lifts: number;
  /** Kleinster Abstand der Kamera zu einer Lift-Station in Metern; null ohne Lifte. */
  nearestLift: number | null;
  /** Spieltempo; 0 = Pause. */
  speed: number;
}

/** Nähe 0 bis 1: 1 direkt dran, 0,5 bei `half` Metern, dann schnell leiser. */
export function nearness(distance: number, half: number): number {
  const d = Math.max(0, distance) / half;
  return 1 / (1 + d * d);
}

/** Lautstärke 0 bis 1 des Liftgeräuschs: nur mit Liften, lauter nahe an einer Station und mit mehreren Liften, in der Pause fast still. */
export function liftLevel(input: LiftInput): number {
  if (input.lifts <= 0 || input.nearestLift === null) return 0;
  return nearness(input.nearestLift, 220) * Math.min(1, 0.55 + 0.15 * input.lifts) * (input.speed === 0 ? 0.15 : 1);
}

/** Zielwerte einer Rauschschicht: Lautstärke 0 bis 1 (vor der Gesamtlautstärke), Bandmitte in Hz und Güte des Filters. */
export interface SnowLayer {
  readonly gain: number;
  readonly frequency: number;
  readonly q: number;
}

/** Schneegeräusch beim Fahren: Grundzischen plus Kratzen (Bremsen, Fels). */
export interface SnowMixResult {
  readonly base: SnowLayer;
  readonly scratch: SnowLayer;
}

/** Tempo in m/s, ab dem das Zischen hörbar wird, und das Tempo, bei dem es seine Obergrenze erreicht. */
export const SNOW_SPEED_MIN = 1;
export const SNOW_SPEED_MAX = 25;

const SILENT_LAYER: SnowLayer = { gain: 0, frequency: 2000, q: 0.7 };
export const SNOW_SILENCE: SnowMixResult = { base: SILENT_LAYER, scratch: SILENT_LAYER };

/** Je Untergrund: Lautstärke-, Frequenz- und Gütefaktor des Grundzischens. */
const SURFACE_BASE = {
  piste: { gain: 1, frequency: 1, q: 0.8 },
  powder: { gain: 0.65, frequency: 0.55, q: 0.5 },
  rock: { gain: 0.8, frequency: 0.85, q: 1.4 },
  air: { gain: 0.2, frequency: 0.5, q: 0.5 },
  lift: { gain: 0, frequency: 1, q: 0.8 },
} as const;

/**
 * Schneegeräusch aus den Messwerten des Fahrers (rein, ohne Web Audio): still im Stand, im Lift und außerhalb des
 * Fahrmodus; leises Zischen ab 1 m/s, mit dem Tempo lauter und heller (Obergrenze bei 25 m/s). Piste hell, Tiefschnee
 * dumpfer und leiser, Fels rauer; in der Luft stark gedämpft. Bremsen am Boden (Tempo über 2) fügt ein lauteres,
 * höheres Kratzen hinzu, Fels ein leises Dauerkratzen. Kein Wind: nur der Schnee unter den Skiern.
 */
export function snowMix(telemetry: DriveTelemetry, active: boolean): SnowMixResult {
  if (!active || telemetry.surface === 'lift') return SNOW_SILENCE;
  const speed = Math.max(0, telemetry.speed);
  // Stand: ganz still; ab 1 m/s ein leises Zischen, das bis 25 m/s wächst.
  const presence = smoothstep(0.3, SNOW_SPEED_MIN + 0.5, speed);
  if (presence <= 0) return SNOW_SILENCE;
  const x = clamp01((speed - SNOW_SPEED_MIN) / (SNOW_SPEED_MAX - SNOW_SPEED_MIN));
  const loud = 0.06 + 0.3 * Math.pow(x, 0.7);
  const surface = SURFACE_BASE[telemetry.surface];
  const base: SnowLayer = {
    gain: presence * loud * surface.gain,
    frequency: (1500 + 4500 * x) * surface.frequency,
    q: surface.q,
  };

  // Kratzen: nur am Boden; Bremsen (Tempo über 2) deutlich, Fels immer ein wenig.
  let scratchGain = 0;
  if (telemetry.grounded) {
    const brake = telemetry.braking ? smoothstep(2, 3.5, speed) : 0;
    const brakeLoud = (0.14 + 0.16 * x) * (telemetry.surface === 'powder' ? 0.6 : 1);
    const rock = telemetry.surface === 'rock' ? 0.25 * loud : 0;
    scratchGain = Math.max(brake * brakeLoud, rock * presence);
  }
  const scratch: SnowLayer = {
    gain: scratchGain,
    frequency: 3200 + 3000 * x + (telemetry.braking ? 800 : 0),
    q: 1.6,
  };
  return { base, scratch };
}

/** Wind- und Kantengeräusch beim Fahren (zusätzlich zum Schnee): Wind wächst mit dem Quadrat des Tempos, die Kante zischt hell beim schnellen Fahren. */
export interface WindMixResult {
  readonly wind: SnowLayer;
  readonly edge: SnowLayer;
}

export const WIND_SILENCE: WindMixResult = { wind: SILENT_LAYER, edge: SILENT_LAYER };
/** Tempo (m/s), ab dem der Wind hörbar wird, und das Tempo der Obergrenze (Höchsttempo). */
export const WIND_SPEED_MIN = 6;
export const WIND_SPEED_MAX = 34;
/** Obergrenzen der Lautstärke (vor der Gesamtlautstärke): bewusst leise. */
export const WIND_GAIN_MAX = 0.14;
export const EDGE_GAIN_MAX = 0.07;

/**
 * Wind (tiefes, weiches Rauschen, in der Luft etwas lauter) und Kantengeräusch (helles Zischen, nur am Boden auf Piste
 * oder Fels, nicht beim Bremsen, das kratzt schon) aus den Messwerten; still im Lift, im Stand und außerhalb des Fahrmodus.
 */
export function windMix(telemetry: DriveTelemetry, active: boolean): WindMixResult {
  if (!active || telemetry.surface === 'lift') return WIND_SILENCE;
  const x = smoothstep(WIND_SPEED_MIN, WIND_SPEED_MAX, Math.max(0, telemetry.speed));
  if (x <= 0) return WIND_SILENCE;
  const air = telemetry.grounded ? 1 : 1.25;
  const wind: SnowLayer = { gain: WIND_GAIN_MAX * x * x * air, frequency: 350 + 900 * x, q: 0.5 };
  let edgeGain = 0;
  if (telemetry.grounded && !telemetry.braking && (telemetry.surface === 'piste' || telemetry.surface === 'rock')) {
    edgeGain = EDGE_GAIN_MAX * x;
  }
  const edge: SnowLayer = { gain: edgeGain, frequency: 4200 + 2600 * x, q: 2.2 };
  return { wind, edge };
}
