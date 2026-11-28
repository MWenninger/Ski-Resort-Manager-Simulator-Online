// Zeitplanung der Bau-Vorschau (aus camera/index.ts herausgelöst): wann wird die Vorschau neu berechnet?
// Reine Entscheidung ohne Uhr und DOM (die Rechenzeit meldet der Aufrufer); die Drosselung selbst steht in preview-throttle.ts.
import { previewDelay } from './preview-throttle';

/** Vorschau höchstens so oft neu berechnen, wenn sich nichts bewegt (Sekunden). */
export const PREVIEW_REFRESH = 0.25;

export class PreviewScheduler {
  private dirty = true;
  private age = 0;
  /** Wartezeit (Sekunden) nach der letzten Berechnung, bevor eine Mausbewegung die Vorschau neu auslöst. */
  private wait = 0;
  private lastRevision: number;

  /** `revision` = aktueller Kommando-Zähler des Spiels (`game.commandRevision`). */
  constructor(revision: number) {
    this.lastRevision = revision;
  }

  /** Etwas hat sich geändert (Maus, Werkzeug, Optionen): die Vorschau ist veraltet. */
  markDirty(): void {
    this.dirty = true;
  }

  /**
   * Ein Bild lang weiterzählen (nur bei aktivem Werkzeug aufrufen). Gibt true zurück, wenn die Vorschau jetzt neu
   * berechnet werden soll: veraltet und Wartezeit abgelaufen, oder länger als `PREVIEW_REFRESH` unverändert, oder
   * ein Kommando wurde ausgeführt. Danach `computed` aufrufen.
   */
  advance(dt: number, revision: number): boolean {
    this.age += dt;
    return (this.dirty && this.age >= this.wait) || this.age > PREVIEW_REFRESH || revision !== this.lastRevision;
  }

  /** Die Vorschau wurde berechnet; `costMs` = Rechenzeit in Millisekunden (bestimmt die Wartezeit der nächsten). */
  computed(costMs: number, revision: number): void {
    this.wait = previewDelay(costMs);
    this.dirty = false;
    this.age = 0;
    this.lastRevision = revision;
  }
}
