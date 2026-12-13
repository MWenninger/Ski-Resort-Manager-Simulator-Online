// Steuerung des Fahrmodus (rein): gehaltene Tasten (event.code) → `RiderInput` der Fahrphysik.
// A/Pfeil links lenkt nach links, D/Pfeil rechts nach rechts (bei beiden zugleich 0), S/Pfeil unten bremst, W/Pfeil oben ist die Hocke (`tuck`); unter `PUSH_MAX_SPEED` macht die Fahrphysik daraus
// Schieben mit den Stöcken. Der Lenkwert wird über die Zeit geglättet (`smoothSteer`), damit ein Tastendruck nicht sofort den vollen Einschlag gibt.
import { clamp, clamp01 } from '../core/math';
import type { RiderInput } from './physics';

export const LEFT_CODES: readonly string[] = ['KeyA', 'ArrowLeft'];
export const RIGHT_CODES: readonly string[] = ['KeyD', 'ArrowRight'];
export const BRAKE_CODES: readonly string[] = ['KeyS', 'ArrowDown'];
export const TUCK_CODES: readonly string[] = ['KeyW', 'ArrowUp'];

/** Wie schnell der Lenkwert dem Ziel folgt, wenn der Ausschlag wächst, im Stand/langsam (Einheiten je Sekunde: 0 → 1 in knapp 0,17 s). */
export const STEER_RISE_RATE = 6;
/** Anstieg bei Tempo ab `STEER_SPEED_REF` (0 → 1 in ~0,33 s): bei hohem Tempo lenkt gehaltenes Drücken langsamer ein. */
export const STEER_RISE_RATE_FAST = 3;
/** Tempo (m/s), ab dem der Anstieg `STEER_RISE_RATE_FAST` beträgt; dazwischen linear. */
export const STEER_SPEED_REF = 30;
/** Wie schnell er zurückgeht bzw. die Richtung wechselt (0,1 s von 1 bis 0). */
export const STEER_FALL_RATE = 10;

/** Alle Tasten, die der Fahrmodus belegt (die Ansicht verhindert dafür das Scrollen der Seite). */
export function isDriveKey(code: string): boolean {
  return [...LEFT_CODES, ...RIGHT_CODES, ...BRAKE_CODES, ...TUCK_CODES].includes(code);
}

function anyHeld(held: ReadonlySet<string>, codes: readonly string[]): boolean {
  return codes.some((code) => held.has(code));
}

/** Ziel des Lenkwerts: -1 links, 1 rechts, 0 bei keiner oder beiden Richtungen. */
export function steerTarget(held: ReadonlySet<string>): number {
  const left = anyHeld(held, LEFT_CODES);
  const right = anyHeld(held, RIGHT_CODES);
  if (left === right) return 0;
  return right ? 1 : -1;
}

/** Anstiegsrate (1/s) des Lenkwerts bei Tempo `speed` (m/s): langsam `STEER_RISE_RATE`, ab `STEER_SPEED_REF` `STEER_RISE_RATE_FAST`. */
export function steerRiseRate(speed: number): number {
  const t = clamp01(Number.isFinite(speed) ? speed / STEER_SPEED_REF : 0);
  return STEER_RISE_RATE + (STEER_RISE_RATE_FAST - STEER_RISE_RATE) * t;
}

/**
 * Bewegt den Lenkwert in `dt` Sekunden auf `target` zu (Wachsen langsamer als Zurückgehen; Richtungswechsel zählt als Zurückgehen).
 * `speed` (m/s, Standard 0) verlangsamt den Anstieg bei hohem Tempo; das Zurückgehen bleibt gleich schnell.
 */
export function smoothSteer(current: number, target: number, dt: number, speed = 0): number {
  if (!(dt > 0)) return current;
  const growing = Math.abs(target) > Math.abs(current) && (current === 0 || Math.sign(current) === Math.sign(target));
  const rate = growing ? steerRiseRate(speed) : STEER_FALL_RATE;
  const step = rate * dt;
  if (current < target) return Math.min(target, current + step);
  return Math.max(target, current - step);
}

/** Eingabe der Fahrphysik aus den gehaltenen Tasten und dem (geglätteten) Lenkwert. Bremse hat Vorrang vor der Hocke. */
export function riderInputFromKeys(held: ReadonlySet<string>, steer: number): RiderInput {
  const brake = anyHeld(held, BRAKE_CODES);
  return { steer: clamp(steer, -1, 1), brake, tuck: !brake && anyHeld(held, TUCK_CODES) };
}
