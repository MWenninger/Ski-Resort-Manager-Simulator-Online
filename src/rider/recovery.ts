// Zurücksetzen im Fahrmodus (rein): merkt den letzten Punkt auf einer Piste, damit Taste R dorthin zurückführt.
// Kein Zustandsfeld: der Merker lebt nur in der Ansicht des Fahrmodus.
import type { Id } from '../core/state';

/** Frühestens nach so vielen Sekunden (Spielzeit des Aufrufers) wird der nächste Pistenpunkt gemerkt. */
export const RECOVERY_INTERVAL = 2;
/** Mindestweg zwischen zwei gemerkten Punkten, damit eine Bewegungsrichtung gilt (m); darunter gilt der Blick der Figur. */
export const RECOVERY_MIN_MOVE = 2;

/** Was der Tracker vom Fahrer braucht. */
export interface RecoverySample {
  readonly x: number;
  readonly z: number;
  /** Blickrichtung (Winkel in der x-z-Ebene, 0 = +x, π/2 = +z). */
  readonly heading: number;
  /** Am Boden (nicht in der Luft, nicht im Lift). */
  readonly grounded: boolean;
  /** Piste unter der Figur, sonst null (abseits, im Lift). */
  readonly pisteId: Id | null;
}

/** Punkt mit Blickrichtung, an den zurückgesetzt wird. */
export interface RecoveryPoint {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
}

/**
 * Merkt den letzten Pistenpunkt (am Boden, auf einer Piste, höchstens alle `RECOVERY_INTERVAL` Sekunden). Der Blick ist
 * die Richtung der letzten Bewegung zwischen den beiden letzten gemerkten Punkten (ab `RECOVERY_MIN_MOVE` m), sonst der
 * Blick der Figur beim Merken.
 */
export class RecoveryTracker {
  private last: RecoveryPoint | null = null;
  private lastTime = Number.NEGATIVE_INFINITY;

  /** Meldet den Fahrer; `time` in Sekunden vom Aufrufer (z. B. Zeit der Sitzung oder Summe der Bildzeiten). */
  record(time: number, state: RecoverySample): void {
    if (state.pisteId === null || !state.grounded) return;
    // Läuft die Zeit rückwärts (neue Sitzung), gilt der Aufruf wie der erste.
    if (time >= this.lastTime && time - this.lastTime < RECOVERY_INTERVAL) return;
    let heading = state.heading;
    if (this.last) {
      const dx = state.x - this.last.x;
      const dz = state.z - this.last.z;
      if (Math.hypot(dx, dz) >= RECOVERY_MIN_MOVE) heading = Math.atan2(dz, dx);
    }
    this.last = { x: state.x, z: state.z, heading };
    this.lastTime = time;
  }

  /** Gibt es einen gemerkten Pistenpunkt? */
  hasPoint(): boolean {
    return this.last !== null;
  }

  /** Letzter Pistenpunkt, sonst der Rückfall (z. B. Startpunkt der Fahrt). */
  recoveryPoint(fallback: RecoveryPoint): RecoveryPoint {
    return this.last ?? { x: fallback.x, z: fallback.z, heading: fallback.heading };
  }

  /** Vergisst den Merker (neue Fahrt). */
  reset(): void {
    this.last = null;
    this.lastTime = Number.NEGATIVE_INFINITY;
  }
}
