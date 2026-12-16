// Licht in den Fenstern (nur Darstellung): Tagsüber spiegeln die Scheiben von Hütten und Hotels den Himmel (gedämpft),
// ab 15:30 Spielzeit gehen die Lichter langsam an und leuchten um 16:30 (Betriebsschluss) voll warm. Reine Rechnung auf der
// Spielzeit aus dem Zustand (`secondsOfDay`), kein Three.js. Das Material der Scheiben (unbeleuchtet, Eckpunktfarbe warm) wird mit dem
// Farbfaktor `windowTint` malgenommen.
import { smoothstep } from '../core/math';
import { CLOSE_SECONDS, OPEN_SECONDS, secondsOfDay } from '../core/day';

/** Ab dieser Tageszeit (Sekunden seit Mitternacht) gehen die Lichter an, um `WINDOW_LIGHT_FULL` leuchten sie voll. */
export const WINDOW_LIGHT_FROM = 15.5 * 3600;
export const WINDOW_LIGHT_FULL = CLOSE_SECONDS;

/** Farbfaktor (linear) der Scheiben am Tag: dunkel, leicht bläulich wie gespiegelter Himmel. */
export const WINDOW_DAY_TINT: readonly [number, number, number] = [0.3, 0.36, 0.44];

/** Helligkeit der Fensterlichter 0 (aus) … 1 (voll) zur Spielzeit `time`. Vor der Öffnung (Nacht) 1. */
export function windowLightLevel(time: number): number {
  const s = secondsOfDay(time);
  if (s < OPEN_SECONDS) return 1;
  return smoothstep(WINDOW_LIGHT_FROM, WINDOW_LIGHT_FULL, s);
}

/** Farbfaktor der Scheiben bei Helligkeit `level` (0 = Tagesfarbe, 1 = unverändert warm). */
export function windowTint(level: number): [number, number, number] {
  const t = Math.min(1, Math.max(0, level));
  return [WINDOW_DAY_TINT[0] + (1 - WINDOW_DAY_TINT[0]) * t, WINDOW_DAY_TINT[1] + (1 - WINDOW_DAY_TINT[1]) * t, WINDOW_DAY_TINT[2] + (1 - WINDOW_DAY_TINT[2]) * t];
}
