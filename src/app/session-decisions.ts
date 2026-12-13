// Reine Entscheidungen der Spielschleife und des Speicherns einer Sitzung (ohne DOM und ohne Uhr, testbar).
// `session.ts` liest hier nur nach, was zu tun ist, und führt es aus.

/** Automatisch zwischenspeichern alle so viele Spielsekunden. */
export const AUTOSAVE_INTERVAL = 14_400;
/**
 * Kürzester Abstand zwischen zwei gezeichneten Bildern in ms: höchstens 60 Bilder pro Sekunde (bei 60 Hz jedes Bild, bei
 * 120 Hz jedes zweite). Früher 30 ms (≈ 30 Bilder/s); angehoben für das Ziel 60 Bilder/s.
 */
export const MIN_FRAME_MS = 12;
/**
 * Höchstzeit pro Bild für die Simulationsschritte in Millisekunden (nur Pacing der Darstellung, keine Spielzeit).
 * Bei vielen Gästen und hohem Tempo (3.000 Gäste bei 10×: gut 1 ms je Schritt, 80 Schritte je Bild nötig) reicht die
 * Rechenzeit nicht; ohne Grenze fällt das Bild auf unter 2 Bilder/s. Mit Grenze läuft das Spiel dann langsamer als
 * das gewählte Tempo, das Bild bleibt flüssig. Obergrenze; die Grenze je Bild liefert `simBudgetMs` (Welle 1L). Der Rest der Schritte verfällt (Uhr zurücksetzen), das Ergebnis der
 * einzelnen Schritte ist unverändert.
 */
export const SIM_BUDGET_MS = 18;
/** Untergrenze und Anteil des Bildabstands für die Simulationsgrenze je Bild (Welle 1L). */
export const SIM_BUDGET_MIN_MS = 9;
export const SIM_BUDGET_SHARE = 0.55;

/**
 * Simulationsgrenze für dieses Bild: 55 % des Bildabstands, zwischen 9 und 18 ms. Bei 60 Bildern/s (16,7 ms) also gut 9 ms,
 * damit Zeichnen noch Platz hat; bei 30 Bildern/s und darunter wie früher 18 ms (sonst liefe das Spiel bei langsamen Bildern
 * noch langsamer als das gewählte Tempo).
 */
export function simBudgetMs(frameMs: number): number {
  return Math.min(SIM_BUDGET_MS, Math.max(SIM_BUDGET_MIN_MS, frameMs * SIM_BUDGET_SHARE));
}

/** Wird dieses Bild übersprungen (Bildrate begrenzen)? Das erste Bild (`lastFrame` null) wird nie übersprungen. */
export function skipFrame(timestamp: number, lastFrame: number | null): boolean {
  return lastFrame !== null && timestamp - lastFrame < MIN_FRAME_MS;
}

/** Echte Sekunden seit dem letzten Bild; im ersten Bild 0. */
export function frameSecondsSince(timestamp: number, lastFrame: number | null): number {
  return lastFrame === null ? 0 : (timestamp - lastFrame) / 1000;
}

/** Ist das Zwischenspeichern nach Zeitintervall fällig? */
export function autosaveDue(stateTime: number, lastAutosave: number): boolean {
  return stateTime - lastAutosave >= AUTOSAVE_INTERVAL;
}

/**
 * Bricht die Schrittfolge dieses Bildes ab? Geprüft wird nach Schritt `index` (0-basiert) von `steps`; nach dem letzten
 * Schritt gibt es nichts mehr abzubrechen. `elapsedMs` ist die Rechenzeit seit Beginn der Schritte.
 */
export function budgetExceeded(index: number, steps: number, elapsedMs: number, budgetMs: number = SIM_BUDGET_MS): boolean {
  return index + 1 < steps && elapsedMs > budgetMs;
}

/** Wird bei Tagesende, Seitenwechsel oder Verlassen der Seite zwischengespeichert? Nur bei ungespeicherten Änderungen. */
export function autosaveOnLeave(dirty: boolean): boolean {
  return dirty;
}

/** Tab wird unsichtbar: nur dann (und nur bei Änderungen) zwischenspeichern. */
export function autosaveOnVisibility(visibility: string, dirty: boolean): boolean {
  return visibility === 'hidden' && dirty;
}

/** Soll das Saisonende-Fenster jetzt ausgelöst werden? Nur einmal je offenem Fenster (`dialogOpen`). */
export function shouldShowSeasonEnd(seasonEnded: boolean, dialogOpen: boolean): boolean {
  return seasonEnded && !dialogOpen;
}

/**
 * „Speichern und beenden“: Muss vor dem Beenden gespeichert werden? Ja bei Änderungen, und auch ohne, wenn der Stand nicht
 * im eigenen Platz liegt (ungeänderte Spiele, die aus der Zwischenspeicherung geladen wurden, sind sonst nirgends gespeichert).
 */
export function saveBeforeExit(dirty: boolean, hasOwnSave: boolean): boolean {
  return dirty || !hasOwnSave;
}

/** Längste echte Bildzeit, die im Fahrmodus in die Weltzeit eingeht (wie `FixedStepClock`). */
const DRIVE_MAX_FRAME_SECONDS = 0.25;

/**
 * Fahrmodus: „Bildzeit“, die der Takt (`FixedStepClock.advance(…, 1)`, 240 Spielsekunden je Sekunde bei 1×) bekommen muss,
 * damit die Welt `boost`-fach in Echtzeit läuft (1 Spielsekunde je echte Sekunde bei `boost` 1). In der Pause 0.
 */
export function driveClockSeconds(frameSeconds: number, boost: number, paused: boolean, secondsPerRealSecond: number): number {
  if (paused || frameSeconds <= 0 || boost <= 0) return 0;
  return (Math.min(frameSeconds, DRIVE_MAX_FRAME_SECONDS) * boost) / secondsPerRealSecond;
}

/** Anzeigeuhr im Fahrmodus: Rate in Anzeige-Spielsekunden je echte Sekunde (1:1 mit der Welt; Pause 0). */
export function driveDisplayRate(boost: number, paused: boolean): number {
  return paused ? 0 : boost;
}

/**
 * Fahrmodus verlassen? Bei Betriebsschluss (Ereignis `dayEnded`, danach springt die Zeit sofort auf 8:30 des Folgetags) und beim
 * Saisonende, jeweils bevor die Darstellung den Sprung als Fahrer erlebt bzw. das Saisonfenster erscheint.
 */
export function shouldLeaveDrive(driving: boolean, dayEnded: boolean, seasonEnded: boolean): boolean {
  return driving && (dayEnded || seasonEnded);
}

/** So oft (echte Sekunden) die Sitzung die Warnungen fürs Fahr-HUD neu berechnet (Rechnung über alle Gäste). */
export const DRIVE_NOTICE_INTERVAL = 0.5;

/** Ist die Neuberechnung der Fahr-HUD-Warnungen fällig? `since` = echte Sekunden seit der letzten. */
export function driveNoticesDue(since: number): boolean {
  return since >= DRIVE_NOTICE_INTERVAL;
}
