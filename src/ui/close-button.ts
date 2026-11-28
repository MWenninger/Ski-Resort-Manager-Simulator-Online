// Gemeinsamer „×“-Knopf für Fenster (oben rechts in der Ecke); ersetzt die früheren „Schließen“-Knöpfe.

import './panel.css';
import { icon } from './icons';

/** Erzeugt den Schließen-Knopf (Symbol „×“); er wird per CSS (`.panel-close`) oben rechts im Fenster platziert. */
export function createCloseButton(onClose: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-ghost btn-icon panel-close';
  button.append(icon('close'));
  button.title = 'Schließen';
  button.setAttribute('aria-label', 'Schließen');
  button.addEventListener('click', () => {
    onClose();
    button.blur();
  });
  return button;
}
