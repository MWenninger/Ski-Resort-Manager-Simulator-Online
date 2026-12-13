// Tiefschnee des Fahrmodus (rein, ohne three/DOM, ohne Zufall): wo liegt Pulverschnee und wie tief sinkt die Figur ein.
// Nur Darstellung: die Physik kennt den Tiefschnee schon (Reibung, Höchsttempo abseits), hier kommt nur die Optik dazu.
import { clamp01, smoothstep } from '../core/math';
import type { RiderState } from './physics';
import { riderSpeed } from './physics';

/** Einsinktiefe im Entwurfsmaß der Figur (m, 1,75 m große Figur): 12 cm. */
export const SINK_DESIGN_DEPTH = 0.12;
/** Maßstab der Figur (Spiegel von `RIDER_FIGURE_SCALE` in `rider-render.ts`; ein Test hält beide gleich). */
export const SNOW_FIGURE_SCALE = 1.03;
/** Einsinktiefe der Figur im Tiefschnee im Weltmaß (m). */
export const POWDER_SINK_DEPTH = SINK_DESIGN_DEPTH * SNOW_FIGURE_SCALE;

/** Zeitkonstante, mit der die Figur einsinkt (s). */
export const SINK_IN_TAU = 0.3;
/** Zeitkonstante, mit der sie wieder auftaucht (s, auf der Piste oder in der Luft schneller). */
export const SINK_OUT_TAU = 0.15;
/** Bei diesem Tempo (m/s) „schwimmt“ die Figur auf und sinkt nur noch um `FAST_SINK_FRACTION` ein. */
export const SINK_FLOAT_SPEED = 20;
/** Anteil der Einsinktiefe bei Schwimmtempo. */
export const FAST_SINK_FRACTION = 0.6;

/** Fahrer steht oder fährt im Tiefschnee: am Boden, abseits jeder Piste, kein Fels. */
export function isPowder(state: RiderState): boolean {
  return state.grounded && state.pisteId === null && !state.rock;
}

/** Zieltiefe (m) ohne Glättung: 0 außerhalb des Tiefschnees, im Pulver je nach Tempo 60 % bis 100 % der vollen Tiefe. */
export function targetSinkDepth(state: RiderState): number {
  if (!isPowder(state)) return 0;
  const float = smoothstep(0, SINK_FLOAT_SPEED, riderSpeed(state));
  return POWDER_SINK_DEPTH * (1 - (1 - FAST_SINK_FRACTION) * float);
}

/**
 * Einsinktiefe der Figur (m) für das nächste Bild: nähert sich der Zieltiefe exponentiell (weich ein- und ausgeblendet).
 * `previous` ist der Wert des letzten Bildes (Anfang 0). Immer in 0 … POWDER_SINK_DEPTH.
 */
export function sinkDepth(state: RiderState, previous: number, dt: number): number {
  const target = targetSinkDepth(state);
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const tau = target > previous ? SINK_IN_TAU : SINK_OUT_TAU;
  const k = 1 - Math.exp(-step / tau);
  const start = Number.isFinite(previous) ? previous : 0;
  return clamp01((start + (target - start) * k) / POWDER_SINK_DEPTH) * POWDER_SINK_DEPTH;
}
