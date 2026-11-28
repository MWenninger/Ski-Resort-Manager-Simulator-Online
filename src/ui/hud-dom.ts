// Kleine DOM-Bausteine der HUD-Teile (Karte, Bau-Menü, Meldungen, Warnungen): Element mit Klasse, Knopf, Textsetzer,
// Kennzahl-Baustein. Nur Aufbau, keine Spiellogik.
import { icon, type IconName } from './icons';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Knopf der Oberfläche. `className` nennt die Bausteinklassen (btn, btn-primary …). Hat der Knopf nur ein Symbol
 * (`iconName` ohne `text`), steht der Titel auch als `aria-label` darin.
 */
export function button(className: string, text: string | null, title: string, onClick: () => void, iconName?: IconName): HTMLButtonElement {
  const node = el('button', className);
  node.type = 'button';
  node.title = title;
  if (iconName) node.append(icon(iconName));
  if (text !== null) node.append(text);
  else node.setAttribute('aria-label', title);
  node.addEventListener('click', () => {
    onClick();
    // Fokus abgeben, damit die Leertaste nicht den Knopf noch einmal auslöst.
    node.blur();
  });
  return node;
}

/** Setzt den Text nur, wenn er sich geändert hat (spart DOM-Arbeit im 0,2-s-Takt). */
export function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/** Werteliste (Baustein `stat`): kleine Beschriftung mit Symbol, darunter der Wert. */
export function stat(label: string, valueClass: string, iconName: IconName): { root: HTMLElement; value: HTMLElement } {
  const root = el('div', 'stat');
  const labelNode = el('span', 'stat-label');
  labelNode.append(icon(iconName), label);
  root.append(labelNode);
  const value = el('span', `stat-value ${valueClass}`);
  root.append(value);
  return { root, value };
}
