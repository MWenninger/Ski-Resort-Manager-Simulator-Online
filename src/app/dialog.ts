// Einfacher modaler Dialog mit frei wählbaren Knöpfen. Bedienung mit der Tastatur: Pfeiltasten und Tab wechseln den
// Knopf, Enter bestätigt, Escape bricht ab (siehe dialog-keys.ts).
import { openModal } from '../ui/modal-stack';
import { trapDialogFocus } from './dialog-keys';

export interface DialogButton<T extends string> {
  value: T;
  label: string;
  /** Hauptaktion (`btn-primary`) oder Löschen/Abreißen (`btn-danger`); ohne Angabe ein Standardknopf. */
  style?: 'primary' | 'danger';
}

/** Zeigt den Dialog und liefert den gewählten Knopf. Escape wählt cancelValue. */
export function showDialog<T extends string>(
  host: HTMLElement,
  title: string,
  text: string,
  buttons: readonly DialogButton<T>[],
  cancelValue: T,
): Promise<T> {
  let row: HTMLElement | null = null;
  return openModal<T>({
    host,
    kind: 'dialog',
    cancel: { value: cancelValue },
    build: (box, close) => {
      const heading = document.createElement('h2');
      heading.textContent = title;
      const paragraph = document.createElement('p');
      paragraph.textContent = text;
      row = document.createElement('div');
      row.className = 'dialog-buttons';
      for (const button of buttons) {
        const element = document.createElement('button');
        element.type = 'button';
        element.textContent = button.label;
        element.className = button.style ? `btn btn-${button.style}` : 'btn';
        element.addEventListener('click', () => close(button.value));
        row.append(element);
      }
      box.append(heading, paragraph, row);
    },
    // Vorbelegt ist der Hauptknopf; ohne einen (z. B. bei „Löschen“ mit Abbrechen) der Knopf, der abbricht, damit Enter nichts Gefährliches tut.
    focus: (box) => {
      const preferred =
        row?.querySelector<HTMLButtonElement>('button.btn-primary') ??
        [...(row?.querySelectorAll<HTMLButtonElement>('button') ?? [])][Math.max(0, buttons.findIndex((b) => b.value === cancelValue))] ??
        null;
      return trapDialogFocus(box, preferred);
    },
  });
}
