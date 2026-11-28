// Symbole der Oberfläche: einfache Linien-Symbole als Inline-SVG, 16 px, Farbe `currentColor`,
// Strichstärke 1,75, keine Bilddateien und keine Bibliothek. Jedes Symbol hat eine feste Bedeutung:
// coin = Geld, person = Gäste, smile = Zufriedenheit, clock = Zeit, warning = Warnung.
// Die Pfaddaten (`ICON_PATHS`) und `iconMarkup` sind reine Daten bzw. Text und laufen auch ohne Browser (testbar);
// `icon` baut daraus ein DOM-Element und greift erst beim Aufruf auf `document` zu.

/** Alle Symbole; die Reihenfolge ist die der Anzeige in Listen und Tests. */
export const ICON_NAMES = [
  'coin',
  'person',
  'smile',
  'clock',
  'warning',
  'close',
  'gear',
  'help',
  'pause',
  'plus',
  'minus',
  'chevron-down',
  'chevron-up',
  'contours',
] as const;

export type IconName = (typeof ICON_NAMES)[number];

/** Pfaddaten je Symbol im Raster 16 × 16 (ein `d`-Attribut, Teilpfade mit `M`). */
export const ICON_PATHS: Readonly<Record<IconName, string>> = {
  // Münze: Kreis mit Euro-Zeichen
  coin: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM10.2 5.8A3 3 0 1 0 10.2 10.2M5.8 7h3.4M5.8 9h3.4',
  // Person: Kopf und Schultern
  person: 'M8 2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM3 14c0-2.8 2.2-4.5 5-4.5s5 1.7 5 4.5',
  // Lächeln: Kreis, zwei Augen, Mund
  smile: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM6 6.5v.01M10 6.5v.01M5.5 9.5c.6 1.3 1.6 2 2.5 2s1.9-.7 2.5-2',
  // Uhr: Kreis mit Zeigern
  clock: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM8 4.8V8l2.2 1.4',
  // Warndreieck mit Ausrufezeichen
  warning: 'M8 2.2L14.2 13H1.8L8 2.2zM8 6.5v3M8 11.3v.01',
  close: 'M4 4l8 8M12 4l-8 8',
  // Zahnrad: Ring, Nabe und acht Zähne
  gear:
    'M12.2 8a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 0 1 8.4 0zM9.6 8a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0zM12.9 8h1.9M8 12.9v1.9M3.1 8H1.2M8 3.1V1.2M11.47 11.47l1.34 1.34M4.53 11.47l-1.34 1.34M4.53 4.53l-1.34-1.34M11.47 4.53l1.34-1.34',
  // Hilfe: Kreis mit Fragezeichen
  help: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM6.3 6.3a1.8 1.8 0 1 1 2.6 1.6c-.6.4-.9.8-.9 1.5M8 11.5v.01',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  plus: 'M8 3v10M3 8h10',
  minus: 'M3 8h10',
  'chevron-down': 'M3.5 6l4.5 4.5L12.5 6',
  'chevron-up': 'M3.5 10L8 5.5l4.5 4.5',
  // Info: Kreis mit „i“
  // Höhenlinien: drei Wellenlinien übereinander
  contours: 'M2 5c2-2 4 2 6 0s4-2 6 0M2 8.5c2-2 4 2 6 0s4-2 6 0M2 12c2-2 4 2 6 0s4-2 6 0',
};

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** Gemeinsame Attribute aller Symbole. */
const ICON_ATTRIBUTES: Readonly<Record<string, string>> = {
  class: 'icon',
  width: '16',
  height: '16',
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '1.75',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
  'aria-hidden': 'true',
  focusable: 'false',
};

/** SVG-Text eines Symbols (reine Funktion, ohne DOM). */
export function iconMarkup(name: IconName): string {
  const attributes = Object.entries(ICON_ATTRIBUTES)
    .map(([key, value]) => `${key}="${value}"`)
    .join(' ');
  return `<svg xmlns="${SVG_NAMESPACE}" ${attributes}><path d="${ICON_PATHS[name]}"/></svg>`;
}

/** Erzeugt das Symbol als SVG-Element. Dekorativ (`aria-hidden`): der Knopf oder Text daneben trägt den Namen. */
export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
  for (const [key, value] of Object.entries(ICON_ATTRIBUTES)) svg.setAttribute(key, value);
  const path = document.createElementNS(SVG_NAMESPACE, 'path');
  path.setAttribute('d', ICON_PATHS[name]);
  svg.append(path);
  return svg;
}
