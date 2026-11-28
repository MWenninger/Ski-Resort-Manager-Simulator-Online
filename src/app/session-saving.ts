// Speichern einer Sitzung: Speichern, Zwischenspeichern und der Merker „ungespeicherte Änderungen“.
// Aus `session.ts` herausgelöst; kein DOM: Meldungen laufen über `notify`, damit der Ablauf in Node testbar ist.
import { AUTOSAVE_SLOT, deleteOwnAutosave, hasSave, saveGame, type KeyValueStore } from '../core/save';
import type { GameState } from '../core/state';
import { autosaveDue } from './session-decisions';
import { decideAutosaveNotice } from './session-errors';

export interface SaverDeps {
  readonly store: KeyValueStore;
  /** Speicherplatz dieses Spiels. */
  readonly gameSlot: string;
  readonly name: string;
  readonly state: GameState;
  /** Zähler der ausgeführten Kommandos (`Game.revision`); ändert er sich, ist der Stand ungespeichert. */
  readonly revision: () => number;
  /** Echte Uhrzeit in ms, nur für den Zeitstempel. */
  readonly now: () => number;
  /** Meldung an den Spieler (Titel, Text). */
  readonly notify: (title: string, message: string) => void;
  /** Ist die Sitzung schon beendet? Dann wird nicht mehr zwischengespeichert. */
  readonly isFinished: () => boolean;
}

export interface Saver {
  /** Gibt es Änderungen seit dem letzten Speichern? */
  isDirty(): boolean;
  /** Spielstand im eigenen Platz ablegen; bei Fehlschlag Meldung und `false`. */
  save(): boolean;
  /** Zwischenspeichern (Absicherung gegen Absturz); Fehlschläge werden einmal gemeldet, nicht bei jedem Versuch. */
  autosave(): void;
  /** Ist das Zwischenspeichern nach Zeitintervall fällig? */
  autosaveIsDue(): boolean;
  /** Liegt der Stand schon im eigenen Platz? */
  hasOwnSave(): boolean;
  /** Die Zwischenspeicherung dieses Spiels löschen (nur sinnvoll, wenn der Stand sicher im eigenen Platz liegt). */
  removeOwnAutosave(): void;
}

export function createSaver(deps: SaverDeps): Saver {
  const { store, gameSlot, name, state } = deps;
  let savedRevision = deps.revision();
  let lastAutosave = state.time;
  let autosaveNotified = false;

  const saver: Saver = {
    isDirty: () => deps.revision() !== savedRevision,
    save() {
      const result = saveGame(store, gameSlot, gameSlot, name, state, deps.now());
      if (!result.ok) {
        deps.notify('Speichern fehlgeschlagen', result.reason);
        return false;
      }
      savedRevision = deps.revision();
      saver.removeOwnAutosave();
      return true;
    },
    autosave() {
      if (deps.isFinished()) return;
      const result = saveGame(store, AUTOSAVE_SLOT, gameSlot, name, state, deps.now());
      lastAutosave = state.time;
      const decision = decideAutosaveNotice(result.ok, autosaveNotified);
      autosaveNotified = decision.notified;
      if (decision.notify && !result.ok) {
        deps.notify('Zwischenspeichern fehlgeschlagen', `Das Spiel konnte nicht zwischengespeichert werden: ${result.reason}. Speichere über „Speichern und beenden“, sonst gehen Fortschritte verloren.`);
      }
    },
    autosaveIsDue: () => autosaveDue(state.time, lastAutosave),
    hasOwnSave: () => hasSave(store, gameSlot),
    removeOwnAutosave: () => deleteOwnAutosave(store, gameSlot),
  };
  return saver;
}
