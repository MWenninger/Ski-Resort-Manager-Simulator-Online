// Reine Entscheidungen der Spielschleife und des Speicherns einer Sitzung (ohne DOM und ohne Uhr, testbar).
// `session.ts` liest hier nur nach, was zu tun ist, und führt es aus.

/** Automatisch zwischenspeichern alle so viele Spielsekunden. */
export const AUTOSAVE_INTERVAL = 14_400;
/** Kürzester Abstand zwischen zwei gezeichneten Bildern in ms (etwa 30 Bilder pro Sekunde). */
export const MIN_FRAME_MS = 30;
/**
 * Höchstzeit pro Bild für die Simulationsschritte in Millisekunden (nur Pacing der Darstellung, keine Spielzeit).
 * Bei vielen Gästen und hohem Tempo (3.000 Gäste bei 10×: gut 1 ms je Schritt, 80 Schritte je Bild nötig) reicht die
 * Rechenzeit nicht; ohne Grenze fällt das Bild auf unter 2 Bilder/s. Mit Grenze läuft das Spiel dann langsamer als
 * das gewählte Tempo, das Bild bleibt flüssig. Der Rest der Schritte verfällt (Uhr zurücksetzen), das Ergebnis der
 * einzelnen Schritte ist unverändert.
 */
export const SIM_BUDGET_MS = 18;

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
export function budgetExceeded(index: number, steps: number, elapsedMs: number): boolean {
  return index + 1 < steps && elapsedMs > SIM_BUDGET_MS;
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
