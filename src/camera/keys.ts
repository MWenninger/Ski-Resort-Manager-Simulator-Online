// Tastenkürzel und Abbrechen der Bau-Werkzeuge als reine Funktionen (ohne DOM und Three.js, testbar in Node).
// Die Verdrahtung mit Kamera und Werkzeug-Maschine steht in index.ts.
import { TOOL_KEYS, type ToolId } from '../app/view';

/** Taste für den Höhenprofil-Modus (an/aus), unabhängig vom Werkzeug; kein Werkzeug-Kürzel. */
export const PROFILE_KEY = 'KeyH';

/** Was eine Taste bei einem Werkzeug bewirkt; null = nicht verarbeitet (Browser behält die Taste). */
export type KeyAction =
  | { kind: 'tool'; tool: ToolId }
  | { kind: 'cancel' }
  | { kind: 'finish' }
  | { kind: 'undo' }
  | { kind: 'profile' }
  | null;

/**
 * Bedeutung einer Taste (event.code) beim aktiven Werkzeug `tool`:
 * Werkzeug-Kürzel, Escape = abbrechen bzw. Werkzeug aus, Enter = Piste/Änderung abschließen,
 * Rücktaste = letzten Punkt entfernen.
 */
export function keyAction(code: string, tool: ToolId): KeyAction {
  const target = TOOL_KEYS[code];
  if (target) return { kind: 'tool', tool: target };
  if (code === PROFILE_KEY) return { kind: 'profile' };
  switch (code) {
    case 'Escape':
      return { kind: 'cancel' };
    case 'Enter':
    case 'NumpadEnter':
      return tool === 'piste' || tool === 'edit' ? { kind: 'finish' } : null;
    case 'Backspace':
      return tool === 'piste' || tool === 'lift' || tool === 'edit' ? { kind: 'undo' } : null;
    default:
      return null;
  }
}

/** Schließt ein Doppelklick bei diesem Werkzeug die Eingabe ab (sonst zählt er wie ein zweiter Klick)? */
export function doubleClickFinishes(tool: ToolId): boolean {
  return tool === 'piste';
}

/**
 * Escape bzw. Rechtsklick: Ist eine Eingabe in Arbeit, wird nur sie verworfen (Rückgabe 'cancelled');
 * sonst wird das Werkzeug ausgeschaltet (Rückgabe 'toolOff').
 */
export function cancelOrToolOff(controller: { cancel(): boolean }, setTool: (tool: ToolId) => void): 'cancelled' | 'toolOff' {
  if (controller.cancel()) return 'cancelled';
  setTool('none');
  return 'toolOff';
}
