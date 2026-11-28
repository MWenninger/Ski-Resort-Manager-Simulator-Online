// Reine Entscheidungen und Texte zur Fehlerbehandlung der Sitzung (ohne DOM, testbar).

/** Ergebnis von `decideAutosaveNotice`. */
export interface AutosaveNoticeDecision {
  /** Jetzt eine Meldung zeigen? */
  notify: boolean;
  /** Neuer Merker „schon gemeldet“ für den nächsten Aufruf. */
  notified: boolean;
}

/**
 * Autosave fehlgeschlagen: nur beim ersten Fehlschlag melden, danach schweigen, bis ein Autosave wieder gelingt
 * (dann wird der Merker zurückgesetzt und ein späterer Fehlschlag meldet erneut).
 */
export function decideAutosaveNotice(ok: boolean, alreadyNotified: boolean): AutosaveNoticeDecision {
  if (ok) return { notify: false, notified: false };
  return { notify: !alreadyNotified, notified: true };
}

/** Text für den Dialog, wenn eine Sitzung nicht starten konnte. */
export function sessionStartErrorText(error: unknown): string {
  const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
  return `Das Spiel konnte nicht gestartet werden${detail}. Du kommst zurück ins Hauptmenü; ein beschädigter Spielstand lässt sich dort löschen.`;
}

/**
 * Führt Aufräum-Schritte der Reihe nach aus. Wirft ein Schritt, laufen die übrigen trotzdem; übersprungen werden
 * leere Einträge (noch nicht erzeugte Teile beim Abbruch des Aufbaus). Gibt die gesammelten Fehler zurück.
 */
export function runTeardown(steps: ReadonlyArray<(() => void) | null | undefined>): unknown[] {
  const errors: unknown[] = [];
  for (const step of steps) {
    if (!step) continue;
    try {
      step();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

/** Eine Ansicht, deren `update` im Bild aufgerufen wird. */
export interface UpdatableView {
  update(frameSeconds: number): void;
}

/**
 * Ruft `update` jeder Ansicht auf. Wirft eine, laufen die übrigen und das Zeichnen trotzdem weiter (sonst fröre das Bild
 * unbemerkt ein). `onFirstFailure` kommt nur für die erste Ansicht, die je fehlschlägt (`failed` merkt sich diese
 * Ansichten über die Bilder hinweg); später wirft dieselbe Ansicht still weiter, damit nicht jedes Bild eine Meldung zeigt.
 */
export function updateViews(views: readonly UpdatableView[], frameSeconds: number, failed: Set<UpdatableView>, onFirstFailure: (error: unknown) => void): void {
  for (const view of views) {
    try {
      view.update(frameSeconds);
    } catch (error) {
      if (failed.size === 0) onFirstFailure(error);
      failed.add(view);
    }
  }
}
