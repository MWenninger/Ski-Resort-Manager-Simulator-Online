// Fahrzustand der Ski für Spur und Staub (rein, ohne three/DOM, ohne Zufall; Paket W3d, inzwischen mit echtem Schlupf): Rutschen gegen
// Carven, Schneedecke. Die Physik wird nur gelesen. Inzwischen liefert sie echten Seitenschlupf (`groundStep`): bis zum Kantenhalt carvt
// der Ski (Querfahrt ≈ 0), darüber bleibt Querfahrt stehen. Rutschen erkennt diese Datei am Bremsen (paralleles Querstellen), am Sturz und am
// Verhältnis von Quer- zu Gesamttempo (`slipRatio`).
import { clamp, clamp01, smoothstep } from '../core/math';
import { riderSpeed, type RiderState } from './physics';

/**
 * Schlupf (Quertempo / Tempo), ab dem der Ski rutscht (Anfang, voll). Gemessen: sauberes Carven bleibt unter 0,01; Überdrehen
 * mit vollem Ausschlag liegt in der Hocke bei 0,02 bis 0,05, aufrecht bei 0,06 bis 0,15.
 */
export const SKID_SLIP_FROM = 0.01;
export const SKID_SLIP_FULL = 0.05;
/** Unter diesem Tempo (m/s) rutscht nichts sichtbar: Bremsen bis zum Stand hinterlässt keine breite Spur. */
export const SKID_MIN_SPEED = 1.5;
/** Zeitkonstante (s), mit der `smoothSkid` dem Ziel folgt: Übergänge Carven ↔ Rutschen verlaufen über etwa 0,3 s Weg. */
export const SKID_TAU = 0.1;

/** Quertempo zu Tempo (0 … 1) aus Geschwindigkeits- gegen Skirichtung, waagerecht gerechnet; unter 1 m/s 0. */
export function slipRatio(state: RiderState): number {
  const speed = Math.hypot(state.vx, state.vz);
  if (speed < 1) return 0;
  const hx = Math.cos(state.heading);
  const hz = Math.sin(state.heading);
  return clamp01(Math.abs(-state.vx * hz + state.vz * hx) / speed);
}

/** Rutschen jetzt, ungeglättet: 0 = Carven (Kante greift), 1 = Rutschen (Bremsen, Überdrehen, Sturz). In der Luft 0. */
export function skidTarget(state: RiderState): number {
  if (!state.grounded) return 0;
  const speed = riderSpeed(state);
  const moving = smoothstep(SKID_MIN_SPEED, SKID_MIN_SPEED * 2, speed);
  if (state.braking || state.fallen === true) return moving;
  return smoothstep(SKID_SLIP_FROM, SKID_SLIP_FULL, slipRatio(state)) * moving;
}

/** Glättet `skidTarget` mit der Anzeigezeit (Zeitkonstante `SKID_TAU`), damit die Spur nicht von Punkt zu Punkt springt. */
export function smoothSkid(previous: number, target: number, dt: number): number {
  const start = Number.isFinite(previous) ? previous : 0;
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  return clamp(start + (target - start) * (1 - Math.exp(-step / SKID_TAU)), 0, 1);
}
