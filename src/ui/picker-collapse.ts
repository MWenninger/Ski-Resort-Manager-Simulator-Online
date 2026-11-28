// Einklappen der Auswahlfenster in der rechten Spalte (Lifttyp, Pistenbreite, Gelände): Kopfzeile mit Einklapp-Pfeil.
// Der Zustand gilt für alle Auswahlfenster gemeinsam und bleibt beim Werkzeugwechsel erhalten (nur im Browser, nicht im Spielstand).

import { icon } from './icons';

let collapsed = false;
const listeners = new Set<(collapsed: boolean) => void>();

/** Hängt dem Fenster eine Kopfzeile mit „+/−“ an; `title` ist die vorhandene Titelzeile des Fensters. Rückgabe: Abmeldung. */
export function attachPickerCollapse(panel: HTMLElement, title: HTMLElement): () => void {
  const head = document.createElement('div');
  head.className = 'hud-picker-head';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'btn btn-ghost btn-icon';
  panel.insertBefore(head, title);
  head.append(title, toggle);

  const apply = (value: boolean): void => {
    panel.classList.toggle('hud-picker-collapsed', value);
    toggle.replaceChildren(icon(value ? 'chevron-down' : 'chevron-up'));
    toggle.title = value ? 'Auswahl anzeigen' : 'Auswahl einklappen';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(!value));
  };
  apply(collapsed);
  listeners.add(apply);
  toggle.addEventListener('click', () => {
    collapsed = !collapsed;
    for (const listener of listeners) listener(collapsed);
    toggle.blur();
  });
  return () => {
    listeners.delete(apply);
  };
}

/** Einklapp-Zustand benannter Bereiche (z. B. Kennzahlen der Status-Karte): nur im Speicher der Oberfläche, nicht im Spielstand. */
const sectionState = new Map<string, boolean>();

/** Ist der Bereich eingeklappt? Standard: aufgeklappt (false). */
export function isSectionCollapsed(key: string): boolean {
  return sectionState.get(key) ?? false;
}

/** Merkt sich den Zustand eines Bereichs (gilt bis zum Neuladen der Seite, über Spielsitzungen hinweg). */
export function setSectionCollapsed(key: string, value: boolean): void {
  sectionState.set(key, value);
}

/**
 * Macht einen Bereich einklappbar: Der Knopf `toggle` (btn-ghost btn-icon mit Chevron) zeigt oder versteckt `body`.
 * `name` steht im Titel des Knopfs („Kennzahlen anzeigen“ / „Kennzahlen einklappen“).
 */
export function attachSectionCollapse(
  key: string,
  name: string,
  body: HTMLElement,
  toggle: HTMLButtonElement,
  defaultCollapsed = false,
): void {
  const apply = (value: boolean): void => {
    body.hidden = value;
    toggle.replaceChildren(icon(value ? 'chevron-down' : 'chevron-up'));
    toggle.title = value ? `${name} anzeigen` : `${name} einklappen`;
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(!value));
  };
  // Noch nie umgeschaltet: Standard gilt (in der kompakten Stufe eingeklappt)
  if (!sectionState.has(key)) sectionState.set(key, defaultCollapsed);
  apply(isSectionCollapsed(key));
  toggle.addEventListener('click', () => {
    const next = !isSectionCollapsed(key);
    setSectionCollapsed(key, next);
    apply(next);
    toggle.blur();
  });
}
