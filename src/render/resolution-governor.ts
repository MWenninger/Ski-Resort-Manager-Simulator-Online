// Auflösungsregler der Ich-Sicht (rein, ohne three und DOM): Die Ich-Sicht zeichnet feiner als die übrigen Ansichten
// (`lens-model.ts`, `lensPixelRatios`); das kostet auf schwächeren Grafikchips zu viel („läuft nur noch mit
// 18 fps, mindestens 40“). Der Regler misst den Abstand der gezeichneten Bilder und senkt die Auflösung stufenweise, bis die
// Bildrate über `GOVERNOR_TARGET_FPS` liegt; ist reichlich Luft, hebt er sie langsam wieder an. Nach einem Fehlversuch wartet er
// länger, damit er nicht zwischen zwei Stufen hin- und herspringt.

/** Faktoren auf die Pixelverhältnisse der Ich-Sicht, von voll bis grob. */
export const GOVERNOR_LEVELS = [1, 0.875, 0.75, 0.625, 0.5, 0.4] as const;
/** Startstufe beim Einschalten der Ich-Sicht (lieber erst mittel, dann bei Luft feiner, statt am Anfang zu ruckeln). */
export const GOVERNOR_START_LEVEL = 2;
/** Unter dieser Bildrate (geglättet) wird gröber. */
export const GOVERNOR_TARGET_FPS = 45;
/** Über dieser Bildrate (geglättet, `GOVERNOR_UP_HOLD` lang) wird feiner. */
export const GOVERNOR_UP_FPS = 56;
/** Zeitkonstante der Glättung (s), Mindestabstand zwischen zwei Stufen nach unten (s), Wartezeit nach oben (s, wächst nach Fehlversuchen). */
export const GOVERNOR_TAU = 0.4;
export const GOVERNOR_DOWN_HOLD = 0.6;
export const GOVERNOR_UP_HOLD = 3;
export const GOVERNOR_UP_HOLD_MAX = 30;
/** Längere Abstände (Pause, Fenster im Hintergrund, Ladeknick) zählen nicht (ms). */
export const GOVERNOR_MAX_INTERVAL = 250;
/** Nach dem Einschalten so lange nur messen (s): Shader werden übersetzt, die ersten Bilder sind langsam. */
export const GOVERNOR_WARMUP = 0.5;

export interface GovernorState {
  level: number;
  /** Geglätteter Bildabstand (ms), 0 = noch keine Messung. */
  ema: number;
  /** Seit dem letzten Stufenwechsel bzw. Einschalten (s). */
  sinceChange: number;
  /** Wie lange die Bildrate schon über `GOVERNOR_UP_FPS` liegt (s). */
  fastFor: number;
  /** Aktuelle Wartezeit nach oben (s). */
  upHold: number;
  /** Der letzte Wechsel ging nach oben (für die Erkennung von Fehlversuchen). */
  lastUp: boolean;
}

export function createGovernor(): GovernorState {
  return { level: GOVERNOR_START_LEVEL, ema: 0, sinceChange: 0, fastFor: 0, upHold: GOVERNOR_UP_HOLD, lastUp: false };
}

/** Beim Einschalten der Ich-Sicht: Messung neu beginnen, Stufe behalten (sie passt meist noch). */
export function restartGovernor(g: GovernorState): void {
  g.ema = 0;
  g.sinceChange = 0;
  g.fastFor = 0;
}

/** Faktor der aktuellen Stufe. */
export function governorScale(g: GovernorState): number {
  return GOVERNOR_LEVELS[g.level] ?? 1;
}

/** Ein gezeichnetes Bild mit Abstand `intervalMs` zum vorigen; gibt true zurück, wenn sich die Stufe geändert hat. */
export function stepGovernor(g: GovernorState, intervalMs: number): boolean {
  if (!(intervalMs > 0) || intervalMs > GOVERNOR_MAX_INTERVAL) return false;
  const seconds = intervalMs / 1000;
  g.sinceChange += seconds;
  if (g.sinceChange < GOVERNOR_WARMUP) return false;
  g.ema = g.ema === 0 ? intervalMs : g.ema + (intervalMs - g.ema) * (1 - Math.exp(-seconds / GOVERNOR_TAU));
  const fps = 1000 / g.ema;
  const last = GOVERNOR_LEVELS.length - 1;
  if (fps < GOVERNOR_TARGET_FPS) {
    g.fastFor = 0;
    if (g.level >= last || g.sinceChange < GOVERNOR_DOWN_HOLD + GOVERNOR_WARMUP) return false;
    // Fehlversuch: gerade erst feiner geworden und schon zu langsam → beim nächsten Mal länger warten.
    if (g.lastUp && g.sinceChange < g.upHold) g.upHold = Math.min(GOVERNOR_UP_HOLD_MAX, g.upHold * 2);
    g.level += 1;
    g.lastUp = false;
    g.sinceChange = GOVERNOR_WARMUP;
    return true;
  }
  if (fps > GOVERNOR_UP_FPS) g.fastFor += seconds;
  else g.fastFor = 0;
  if (g.level > 0 && g.fastFor >= g.upHold) {
    g.level -= 1;
    g.lastUp = true;
    g.fastFor = 0;
    g.sinceChange = GOVERNOR_WARMUP;
    return true;
  }
  return false;
}

/**
 * Pixelverhältnis der Verfolgersicht im Fahrmodus: das des Grafikprofils mal Reglerfaktor, aber nie unter 1 (darunter wird das Bild
 * matschig) und nie über dem Profil. Auf „niedrig“ (Profil 1) ändert sich also nichts.
 */
export function chaseCanvasRatio(profileRatio: number, scale: number): number {
  return Math.min(profileRatio, Math.max(1, profileRatio * scale));
}
