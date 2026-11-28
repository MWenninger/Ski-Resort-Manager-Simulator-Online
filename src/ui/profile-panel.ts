// Höhenprofil-Modus (Taste H): Knopf neben dem Zahnrad und die Legende unten rechts. Beide hängen nur am Schalter `ProfileMode`
// (src/app/view.ts); gezeichnet wird der Modus von der Gelände-Darstellung (src/terrain/view.ts). Die Texte und Farben der
// Legende kommen aus `profileLegend` (src/terrain/profile.ts), damit sie zu den Schwellen im Code passen.
import './profile.css';
import type { ProfileMode } from '../app/view';
import { profileLegend } from '../terrain/profile';
import { icon } from './icons';

/** Text des Knopfs (Hilfetext und Beschriftung für Hilfsmittel). */
export const PROFILE_BUTTON_LABEL = 'Höhenprofil (H)';

/** Knopf „Höhenprofil“: schaltet den Modus um und zeigt mit `is-active` und `aria-pressed`, ob er an ist. Rückgabe: Knopf und Aufräumfunktion. */
export function createProfileButton(profile: ProfileMode): { button: HTMLButtonElement; dispose: () => void } {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-icon';
  button.title = PROFILE_BUTTON_LABEL;
  button.setAttribute('aria-label', PROFILE_BUTTON_LABEL);
  button.append(icon('contours'));
  const show = (on: boolean): void => {
    button.classList.toggle('is-active', on);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
  };
  show(profile.active);
  button.addEventListener('click', () => {
    button.blur();
    profile.toggle();
  });
  return { button, dispose: profile.onChange(show) };
}

/** Legende unten rechts, nur im Modus sichtbar: Farbbalken der Steilheit mit Prozent und Grad, Höhenlinien, Schraffur. */
export function createProfileLegend(uiRoot: HTMLElement, profile: ProfileMode): () => void {
  const legend = profileLegend();
  const root = document.createElement('div');
  root.className = 'card profile-legend';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Legende Höhenprofil');
  const title = document.createElement('div');
  title.className = 'profile-legend-title';
  title.textContent = 'Höhenprofil: Steilheit';
  root.append(title);
  for (const entry of legend.entries) {
    const row = document.createElement('div');
    row.className = `profile-legend-row profile-legend-${entry.band}`;
    const swatch = document.createElement('span');
    swatch.className = 'profile-legend-swatch';
    swatch.style.background = `#${entry.color.toString(16).padStart(6, '0')}`;
    const label = document.createElement('span');
    label.className = 'profile-legend-label';
    label.textContent = entry.label;
    const range = document.createElement('span');
    range.className = 'profile-legend-range';
    range.textContent = entry.range;
    row.append(swatch, label, range);
    root.append(row);
  }
  const contours = document.createElement('div');
  contours.className = 'profile-legend-note';
  contours.textContent = legend.contours;
  const hatch = document.createElement('div');
  hatch.className = 'profile-legend-note';
  hatch.textContent = legend.hatch;
  const land = document.createElement('div');
  land.className = 'profile-legend-note';
  land.textContent = legend.land;
  root.append(contours, hatch, land);
  // Die rechte Spalte macht Platz für die Legende (Höhe als CSS-Variable, siehe profile.css).
  const show = (on: boolean): void => {
    root.hidden = !on;
    uiRoot.style.setProperty('--profile-legend-h', on ? `${root.offsetHeight}px` : '0px');
  };
  uiRoot.append(root);
  show(profile.active);
  const off = profile.onChange(show);
  return () => {
    off();
    uiRoot.style.removeProperty('--profile-legend-h');
    root.remove();
  };
}
