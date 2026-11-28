// Gemeinsamer Bausatz der Auswahlfenster oben rechts (Lifttyp, Hüttentyp, Pistenbreite, Gelände): Fenster mit Titel und
// Einklapp-Kopf, Optionsknöpfe und die Anzeige der gewählten Option. Die Fenster liefern nur Daten und ihre Wiedergabe.
import { attachPickerCollapse } from './picker-collapse';

/** Das gemeinsame Gerüst eines Auswahlfensters. */
export interface PickerPanel {
  panel: HTMLElement;
  /** Titelzeile (liegt nach `attachPickerCollapse` in der Kopfzeile). */
  title: HTMLElement;
  /** Meldet das Einklappen wieder ab. */
  detachCollapse: () => void;
}

/**
 * Fenster `card hud-picker` mit Titel und Einklapp-Kopf. `role` = `radiogroup` ergibt eine Optionsgruppe (Standard);
 * `none` setzt nur die Beschriftung (Fenster mit eigener Modusgruppe). Ohne `title` setzt das Fenster den Titel später selbst.
 */
export function createPickerPanel(options: { label: string; title?: string; role?: 'radiogroup' | 'none' }): PickerPanel {
  const panel = document.createElement('div');
  panel.className = 'card hud-picker';
  if ((options.role ?? 'radiogroup') === 'radiogroup') panel.setAttribute('role', 'radiogroup');
  panel.setAttribute('aria-label', options.label);
  const title = document.createElement('div');
  title.className = 'hud-picker-title';
  if (options.title !== undefined) title.textContent = options.title;
  panel.append(title);
  const detachCollapse = attachPickerCollapse(panel, title);
  return { panel, title, detachCollapse };
}

/** Zeile mit Text (`hud-picker-line`). */
export function pickerLine(text: string): HTMLSpanElement {
  const line = document.createElement('span');
  line.className = 'hud-picker-line';
  line.textContent = text;
  return line;
}

/** Optionsknopf: Name, darunter je Zeile ein Text. Ein Klick ruft `onSelect` und gibt den Fokus ab. */
export function createOptionButton(options: { name: string; lines: readonly string[]; onSelect: () => void }): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'btn btn-option';
  node.setAttribute('role', 'radio');
  const name = document.createElement('span');
  name.className = 'hud-picker-name';
  name.textContent = options.name;
  node.append(name, ...options.lines.map(pickerLine));
  node.addEventListener('click', () => {
    options.onSelect();
    node.blur();
  });
  return node;
}

/** Markiert einen Optionsknopf als gewählt (`is-active`, `aria-checked`). */
export function setOptionActive(node: HTMLElement, active: boolean): void {
  node.classList.toggle('is-active', active);
  node.setAttribute('aria-checked', String(active));
}

/** Markiert aus einer Liste von Optionen genau die, für die `isActive` gilt. */
export function markOptions<T>(options: readonly { value: T; node: HTMLElement }[], isActive: (value: T) => boolean): void {
  for (const { value, node } of options) setOptionActive(node, isActive(value));
}

/** Räumt ein Auswahlfenster auf: Zuhörer abmelden, Einklappen lösen, Fenster entfernen. */
export function disposePicker(parts: { panel: HTMLElement; detachCollapse: () => void; offs: readonly (() => void)[] }): void {
  for (const off of parts.offs) off();
  parts.detachCollapse();
  parts.panel.remove();
}
