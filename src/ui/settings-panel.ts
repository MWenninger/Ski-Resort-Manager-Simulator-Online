// Einstellungsfenster: Ton und Grafik an einer Stelle. Erreichbar über das Zahnrad oben rechts, im
// Hauptmenü und in der Spielsitzung. Änderungen gelten sofort und werden im Browser gespeichert (src/app/settings.ts).
import './settings.css';
import { createCloseButton } from './close-button';
import { icon } from './icons';
import { isModalOpen, openModal } from './modal-stack';
import { getSettings, updateSettings, type Quality } from '../app/settings';

const QUALITY_LABELS: Record<Quality, string> = { low: 'Niedrig', medium: 'Mittel', high: 'Hoch' };
const QUALITY_HINTS: Record<Quality, string> = {
  low: 'Für schwächere Rechner: weniger Pixel, nähere Schatten, weniger Baumdetails.',
  medium: 'Ausgewogen.',
  high: 'Volle Schärfe, Schatten und Baumdetails.',
};

/** Zahnrad-Knopf „Einstellungen“ (Symbol mit Beschriftung für Hilfsmittel), öffnet das Fenster in `host`. */
export function createSettingsButton(host: HTMLElement): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-icon';
  button.title = 'Einstellungen';
  button.setAttribute('aria-label', 'Einstellungen');
  button.append(icon('gear'));
  button.addEventListener('click', () => {
    button.blur();
    void showSettings(host);
  });
  return button;
}

let controlCounter = 0;

/** Zeile: Beschriftung links, Bedienelement rechts (optional mit Wertanzeige), darunter ein Hinweis. */
function row(label: string, control: HTMLElement, hint?: string, value?: HTMLElement): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'settings-row';
  const text = document.createElement('label');
  text.textContent = label;
  if (!control.id) control.id = `settings-control-${controlCounter++}`;
  text.htmlFor = control.id;
  const side = document.createElement('div');
  side.className = 'settings-control';
  side.append(control);
  if (value) side.append(value);
  wrapper.append(text, side);
  if (hint) {
    const small = document.createElement('p');
    small.className = 'settings-hint';
    small.textContent = hint;
    wrapper.append(small);
  }
  return wrapper;
}

function checkbox(checked: boolean, onChange: (value: boolean) => void): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return input;
}

/** Zeigt das Einstellungsfenster modal; Escape oder „×“ beendet es. Ist schon eines offen, passiert nichts. */
export function showSettings(host: HTMLElement): Promise<void> {
  if (isModalOpen('settings')) return Promise.resolve();
  return openModal<void>({
    host,
    kind: 'settings',
    backdropClass: 'settings-backdrop',
    boxClass: 'settings-dialog',
    ariaLabel: 'Einstellungen',
    cancel: { value: undefined },
    // Escape schließt nur das Fenster, nicht zusätzlich ein Bau-Werkzeug.
    escape: 'stop',
    backdropClick: true,
    build: (box, close) => {
      const settings = getSettings();

      const title = document.createElement('h2');
      title.textContent = 'Einstellungen';

      // ---- Ton ----
      const soundHeading = document.createElement('h3');
      soundHeading.textContent = 'Ton';
      const volume = document.createElement('input');
      volume.type = 'range';
      volume.min = '0';
      volume.max = '100';
      volume.value = String(Math.round(settings.volume * 100));
      const volumeValue = document.createElement('output');
      volumeValue.className = 'settings-value';
      volumeValue.textContent = `${volume.value} %`;
      volume.addEventListener('input', () => {
        volumeValue.textContent = `${volume.value} %`;
        updateSettings({ volume: Number(volume.value) / 100 });
      });
      const muted = checkbox(settings.muted, (value) => {
        updateSettings({ muted: value });
        volume.disabled = value;
      });
      volume.disabled = settings.muted;
      const click = checkbox(settings.click, (value) => updateSettings({ click: value }));

      // ---- Grafik ----
      const graphicsHeading = document.createElement('h3');
      graphicsHeading.textContent = 'Grafik';
      const quality = document.createElement('select');
      for (const key of Object.keys(QUALITY_LABELS) as Quality[]) {
        const option = document.createElement('option');
        option.value = key;
        option.textContent = QUALITY_LABELS[key];
        quality.append(option);
      }
      quality.value = settings.quality;
      const qualityHint = document.createElement('p');
      qualityHint.className = 'settings-hint';
      qualityHint.textContent = QUALITY_HINTS[settings.quality];
      quality.addEventListener('change', () => {
        const value = quality.value as Quality;
        updateSettings({ quality: value });
        qualityHint.textContent = QUALITY_HINTS[value];
      });
      const qualityRow = row('Qualität', quality);
      qualityRow.append(qualityHint);
      const shadows = checkbox(settings.shadows, (value) => updateSettings({ shadows: value }));
      const fps = checkbox(settings.showFps, (value) => updateSettings({ showFps: value }));

      const closeButton = createCloseButton(() => close(undefined));

      box.append(
        closeButton,
        title,
        soundHeading,
        row('Lautstärke', volume, undefined, volumeValue),
        row('Ton aus', muted),
        row('Klick-Ton auf Knöpfen', click),
        graphicsHeading,
        qualityRow,
        row('Schatten', shadows, 'Schatten von Bäumen, Liften und Hütten. Abschalten spart Rechenzeit.'),
        row('Bildrate anzeigen', fps),
      );
    },
  });
}
