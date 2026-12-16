// Einstellungsfenster: Ton und Grafik an einer Stelle. Erreichbar über das Zahnrad oben rechts, im
// Hauptmenü und in der Spielsitzung. Änderungen gelten sofort und werden im Browser gespeichert (src/app/settings.ts).
import './settings.css';
import { createBenchSection } from './bench-panel';
import { createCloseButton } from './close-button';
import { icon } from './icons';
import { isModalOpen, openModal } from './modal-stack';
import { FIRST_PERSON_FOV_MAX, FIRST_PERSON_FOV_MIN, getSettings, RIDER_COLORS, updateSettings, type AntiAliasSetting, type Quality, type RiderColor, type ShadowSetting, type SnowfallSetting, type WeatherSetting } from '../app/settings';

const QUALITY_LABELS: Record<Quality, string> = { low: 'Niedrig', medium: 'Mittel', high: 'Hoch' };
const QUALITY_HINTS: Record<Quality, string> = {
  low: 'Für schwächere Rechner: weniger Pixel, nähere Schatten, weniger Baumdetails.',
  medium: 'Ausgewogen.',
  high: 'Volle Schärfe, Schatten und Baumdetails.',
};

/** Auswahl je Einzelschalter; „Automatisch“ richtet sich nach der Qualitätsstufe. */
export const SHADOW_OPTIONS: readonly (readonly [ShadowSetting, string])[] = [
  ['auto', 'Automatisch (nach Grafikstufe)'],
  ['off', 'Aus'],
  ['single', 'Eine Schattenkarte'],
  ['cascade', 'Zwei Schattenkarten (nah schärfer)'],
];
export const ANTI_ALIAS_OPTIONS: readonly (readonly [AntiAliasSetting, string])[] = [
  ['auto', 'Automatisch (nach Grafikstufe)'],
  ['none', 'Aus'],
  ['fxaa', 'FXAA (schnell)'],
  ['smaa', 'SMAA (schärfer)'],
];
export const SNOWFALL_OPTIONS: readonly (readonly [SnowfallSetting, string])[] = [
  ['auto', 'Automatisch (nach Grafikstufe)'],
  ['off', 'Aus'],
  ['thin', 'Dünn'],
  ['dense', 'Dicht'],
];

export const WEATHER_OPTIONS: readonly (readonly [WeatherSetting, string])[] = [
  ['changing', 'Wechselnd (sonnig, bewölkt, Schneefall)'],
  ['sunny', 'Immer sonnig'],
];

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

/** Auswahlliste (select) für einen Einzelschalter; gewählt wird per Tastatur (Pfeile) oder Maus, Änderung gilt sofort. */
function optionSelect<T extends string>(options: readonly (readonly [T, string])[], selected: T, onChange: (value: T) => void): HTMLSelectElement {
  const select = document.createElement('select');
  for (const [value, label] of options) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.append(option);
  }
  select.value = selected;
  select.addEventListener('change', () => onChange(select.value as T));
  return select;
}

function checkbox(checked: boolean, onChange: (value: boolean) => void): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return input;
}

/** Fünf Farbknöpfe für die Jacke der Fahrerfigur; der gewählte ist markiert (aria-pressed). */
function riderColorPicker(selected: RiderColor): HTMLElement {
  const group = document.createElement('div');
  group.className = 'settings-swatches';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Jackenfarbe');
  const buttons = new Map<RiderColor, HTMLButtonElement>();
  const mark = (value: RiderColor): void => {
    for (const [id, button] of buttons) {
      button.setAttribute('aria-pressed', String(id === value));
      button.classList.toggle('is-selected', id === value);
    }
  };
  for (const color of RIDER_COLORS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'settings-swatch';
    button.title = color.label;
    button.setAttribute('aria-label', color.label);
    // Der Farbwert kommt als Datenwert aus den Einstellungen (kein Stil im CSS).
    button.style.backgroundColor = `#${color.hex.toString(16).padStart(6, '0')}`;
    button.addEventListener('click', () => {
      updateSettings({ riderColor: color.id });
      mark(color.id);
    });
    buttons.set(color.id, button);
    group.append(button);
  }
  mark(selected);
  return group;
}

/** Zeigt das Einstellungsfenster modal; Escape oder „×“ beendet es. Ist schon eines offen, passiert nichts. */
export function showSettings(host: HTMLElement): Promise<void> {
  if (isModalOpen('settings')) return Promise.resolve();
  let disposeBench = (): void => {};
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
      const shadows = optionSelect(SHADOW_OPTIONS, settings.shadowMode, (value) => updateSettings({ shadowMode: value }));
      const antiAlias = optionSelect(ANTI_ALIAS_OPTIONS, settings.antiAlias, (value) => updateSettings({ antiAlias: value }));
      const snowfall = optionSelect(SNOWFALL_OPTIONS, settings.snowfall, (value) => updateSettings({ snowfall: value }));
      const weather = optionSelect(WEATHER_OPTIONS, settings.weather, (value) => updateSettings({ weather: value }));
      const ambientOcclusion = checkbox(settings.ambientOcclusion, (value) => updateSettings({ ambientOcclusion: value }));
      const bloom = checkbox(settings.bloom, (value) => updateSettings({ bloom: value }));
      const skyEffects = checkbox(settings.skyEffects, (value) => updateSettings({ skyEffects: value }));
      const motionBlur = checkbox(settings.motionBlur, (value) => updateSettings({ motionBlur: value }));
      const fps = checkbox(settings.showFps, (value) => updateSettings({ showFps: value }));

      // ---- Fahrmodus ----
      const driveHeading = document.createElement('h3');
      driveHeading.textContent = 'Fahrmodus';
      const riderColor = riderColorPicker(settings.riderColor);
      // Sichtfeld der Ich-Sicht (waagerecht, Grad); das Mausrad in der Ich-Sicht verstellt denselben Wert.
      const fpFov = document.createElement('input');
      fpFov.type = 'range';
      fpFov.min = String(FIRST_PERSON_FOV_MIN);
      fpFov.max = String(FIRST_PERSON_FOV_MAX);
      fpFov.step = '1';
      fpFov.value = String(settings.firstPersonViewAngle);
      const fpFovValue = document.createElement('output');
      fpFovValue.className = 'settings-value';
      fpFovValue.textContent = `${fpFov.value}°`;
      fpFov.addEventListener('input', () => {
        fpFovValue.textContent = `${fpFov.value}°`;
        updateSettings({ firstPersonViewAngle: Number(fpFov.value) });
      });

      const bench = createBenchSection();
      disposeBench = bench.dispose;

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
        row('Schatten', shadows, 'Schatten von Bäumen, Liften und Hütten. Aus spart Rechenzeit; zwei Karten zeichnen nahe Schatten schärfer.'),
        row('Kantenglättung', antiAlias, 'Glättet gezackte Kanten. Aus spart Rechenzeit.'),
        row('Schneefall', snowfall, 'Höchstzahl der Flocken im Fahrmodus; wie viele fallen, bestimmt das Wetter des Tages. Alle Grafikschalter gelten sofort.'),
        row('Wetter', weather, 'Wetter je Tag, nur fürs Bild (Gäste und Geld bleiben gleich).'),
        row('Morgennebel und Wolkenschatten', skyEffects, 'Talnebel bis etwa 10:30 und Schatten ziehender Wolken auf dem Hang.'),
        row('Umgebungsverdeckung', ambientOcclusion, 'Weiche Kontaktschatten an Gebäuden, Bäumen und Stützen. Nur Qualität „Hoch“, kostet Rechenzeit.'),
        row('Glanz auf Schnee', bloom, 'Leichtes Leuchten heller Flächen in der Sonne. Nur Qualität „Hoch“.'),
        row('Bildrate anzeigen', fps),
        driveHeading,
        row('Jackenfarbe', riderColor, 'Farbe des Skifahrers im Fahrmodus.'),
        row('Bewegungsunschärfe', motionBlur, 'Leichte Unschärfe am Bildrand bei hohem Tempo. Nur Qualität „Hoch“.'),
        row('Sichtfeld Ich-Sicht', fpFov, 'Weitwinkel der Ich-Sicht (Taste C). Im Fahrmodus verstellt das Mausrad in der Ich-Sicht denselben Wert.', fpFovValue),
        bench.element,
      );
    },
  }).finally(() => disposeBench());
}
