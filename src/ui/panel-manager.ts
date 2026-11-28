// Immer nur ein Fenster zugleich (Bilanz, Bank, Pisten, Info): Wer sich öffnet, schließt die anderen
// (Regel: `panelsToClose` in panel-layout.ts).
// Escape schließt das offene Fenster (`closeOpenPanel`), bevor es ein Werkzeug anfasst.
// Modale Dialoge (Rückfrage, Saisonende, Schwierigkeitswahl, Hilfe, Einstellungen) rufen `closeOpenPanel` vor dem
// Öffnen auf, damit kein Fenster über oder hinter dem Dialog stehen bleibt.
import { panelsToClose, type PanelId } from './panel-layout';

interface Entry {
  id: PanelId;
  root: HTMLElement;
  close: () => void;
}

const entries = new Set<Entry>();

/** Meldet ein Fenster an; `close` schließt es. Rückgabe: Abmeldung (bei `dispose`). */
export function registerPanel(id: PanelId, root: HTMLElement, close: () => void): () => void {
  const entry: Entry = { id, root, close };
  entries.add(entry);
  return () => {
    entries.delete(entry);
  };
}

/** Schließt alle offenen Fenster; gibt true zurück, wenn eines offen war (dann soll Escape nichts weiter tun). */
export function closeOpenPanel(): boolean {
  let closed = false;
  for (const entry of [...entries]) {
    if (!entry.root.hidden) {
      entry.close();
      closed = true;
    }
  }
  return closed;
}

/** Aufrufen, wenn `root` sich öffnet: alle anderen offenen Fenster werden geschlossen. */
export function panelOpened(root: HTMLElement): void {
  const opened = [...entries].find((entry) => entry.root === root);
  if (!opened) return;
  const open = [...entries].filter((entry) => !entry.root.hidden).map((entry) => entry.id);
  const toClose = new Set(panelsToClose(opened.id, open));
  for (const entry of [...entries]) {
    if (entry.root !== root && !entry.root.hidden && toClose.has(entry.id)) entry.close();
  }
}
