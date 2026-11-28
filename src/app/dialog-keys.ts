// Tastaturbedienung für modale Fenster (Dialog, Schwierigkeitswahl, Saisonende): Der Fokus wandert beim Öffnen in das
// Fenster und bleibt dort (Tab und Pfeiltasten wechseln zwischen den Knöpfen, mit Umlauf), Enter bestätigt den fokussierten
// Knopf. Ohne das blieb der Knopf hinter dem Fenster (z. B. „Löschen“ im Hauptmenü) fokussiert, und Enter öffnete immer
// neue Fenster übereinander (der Bildschirm wurde immer dunkler).

/** Nächster Index beim Wechsel um `step` (−1 oder +1) in einer Liste der Länge `count`, mit Umlauf; `current` < 0 = nichts fokussiert. */
export function nextFocusIndex(current: number, step: -1 | 1, count: number): number {
  if (count <= 0) return -1;
  if (current < 0) return step > 0 ? 0 : count - 1;
  return (current + step + count) % count;
}

/** Welche Taste wechselt den Knopf? Pfeil links/oben und Umschalt+Tab gehen zurück, Pfeil rechts/unten und Tab vor. */
export function focusStepForKey(key: string, shift: boolean): -1 | 1 | null {
  if (key === 'ArrowLeft' || key === 'ArrowUp') return -1;
  if (key === 'ArrowRight' || key === 'ArrowDown') return 1;
  if (key === 'Tab') return shift ? -1 : 1;
  return null;
}

/**
 * Hält den Fokus im Fenster `box`. `preferred` bekommt den Fokus zuerst (sonst der erste Knopf). Die Rückgabe löst die
 * Tastenbehandlung wieder und gibt den Fokus an das Element zurück, das ihn vorher hatte.
 */
export function trapDialogFocus(box: HTMLElement, preferred?: HTMLElement | null): () => void {
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const buttons = (): HTMLButtonElement[] => [...box.querySelectorAll<HTMLButtonElement>('button')];
  const first = preferred ?? buttons()[0] ?? null;
  first?.focus();
  const onKey = (event: KeyboardEvent): void => {
    const list = buttons();
    const index = list.findIndex((button) => button === document.activeElement);
    const step = focusStepForKey(event.key, event.shiftKey);
    if (step !== null) {
      const next = list[nextFocusIndex(index, step, list.length)];
      next?.focus();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'Enter') {
      // Gehaltene Taste (Wiederholung) darf nichts bestätigen, sonst „bestätigt“ sie gleich das nächste Fenster.
      event.stopPropagation();
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      if (index < 0) {
        // Fokus ging verloren (Klick daneben): zurück auf den bevorzugten Knopf, nichts auslösen.
        (preferred ?? list[0])?.focus();
        event.preventDefault();
      }
    }
  };
  // Aufnahmephase: vor den Tastenkürzeln des Spiels und der Kamera.
  window.addEventListener('keydown', onKey, true);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    if (previous && previous.isConnected) previous.focus();
  };
}
