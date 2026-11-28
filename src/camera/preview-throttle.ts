// Drosselung der Bau-Vorschau: Eine Vorschau, die teuer zu berechnen ist (Seilplanung einer langen Gondel kostet
// rund 9 ms), wird bei Mausbewegungen nicht in jedem Bild neu gerechnet, sondern erst nach einer Wartezeit, die mit den Kosten
// der letzten Berechnung wächst. Billige Vorschauen (unter `PREVIEW_FREE_MS`) bleiben ungedrosselt. Reine Funktion.

/** Bis zu dieser Rechenzeit (ms) wird nie gewartet. */
export const PREVIEW_FREE_MS = 3;
/** Wartezeit in Millisekunden je Millisekunde Rechenzeit über `PREVIEW_FREE_MS` (rund 12 % Rechenlast statt 50 %). */
export const PREVIEW_COST_FACTOR = 8;
/** Längste Wartezeit (Sekunden): die Vorschau hinkt der Maus nie mehr als so lange nach. */
export const PREVIEW_MAX_DELAY = 0.1;

/** Wartezeit (Sekunden) bis zur nächsten Berechnung der Vorschau nach einer Berechnung, die `costMs` Millisekunden gedauert hat. */
export function previewDelay(costMs: number): number {
  if (!(costMs > PREVIEW_FREE_MS)) return 0;
  return Math.min(PREVIEW_MAX_DELAY, ((costMs - PREVIEW_FREE_MS) * PREVIEW_COST_FACTOR) / 1000);
}
