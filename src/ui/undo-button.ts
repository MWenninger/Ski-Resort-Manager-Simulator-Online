// Knopf „Rückgängig“ in der Werkzeugleiste unten (und Strg/Cmd+Z): macht den letzten Bau rückgängig. Er erscheint nur,
// solange `undoLastBuild` möglich ist (Prüfung über `game.quote`), und wird im Takt des HUD und bei Ereignissen aufgefrischt.
import type { Game } from '../core/game';
import { button } from './hud-dom';
import { isUndoKey, undoButtonModel } from './undo-model';

export interface UndoButton {
  node: HTMLButtonElement;
  /** Sichtbarkeit und Tooltip aus dem Spielzustand setzen. */
  refresh(): void;
  /** Strg/Cmd+Z auswerten; true, wenn die Taste behandelt wurde. */
  handleKey(event: KeyboardEvent): boolean;
}

export function createUndoButton(game: Game, say: (text: string) => void, after: () => void): UndoButton {
  const command = { type: 'undoLastBuild' } as const;
  const run = (): void => {
    const result = game.execute(command);
    // Der Betrag steht in der Meldung des HUD (Ereignis buildUndone); hier nur die Ablehnung.
    if (!result.ok) say(result.reason);
    after();
  };
  const node = button('btn btn-tool hud-undo', 'Rückgängig', '', run);
  node.hidden = true;
  return {
    node,
    refresh() {
      const model = undoButtonModel(game.quote(command));
      if (node.hidden === model.visible) node.hidden = !model.visible;
      if (node.title !== model.title) node.title = model.title;
    },
    handleKey(event) {
      if (!isUndoKey(event)) return false;
      event.preventDefault();
      if (!node.hidden) run();
      return true;
    },
  };
}
