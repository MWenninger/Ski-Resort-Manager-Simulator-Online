// Bau-Fenster oben rechts für das Pisten-Werkzeug (und beim Bearbeiten): Breite 20/30/45/60 m mit
// Preis pro Meter. Sichtbar bei aktivem Piste- oder Bearbeiten-Werkzeug. (Die Wahl „Ziehweg“ entfiel.)
// Schreibt nur in den ToolState (tools.setPisteOptions); das Werkzeug in src/camera/ liest von dort.
import { createOptionButton, createPickerPanel, disposePicker, markOptions } from './picker-kit';
import { pickerVisible } from './panel-layout';
import type { PisteDrawMode, PisteToolOptions, ToolState } from '../app/view';
import { formatMoney } from '../app/format';
import { PISTE_COST_PER_METER, PISTE_WIDTH, PISTE_WIDTHS } from '../resort/rules';

export interface PistePicker {
  dispose(): void;
}

/** Preis pro Meter einer Piste dieser Breite (ohne Rodungszuschlag), in Euro. */
export function costPerMeter(width: number): number {
  return Math.round((PISTE_COST_PER_METER * width) / PISTE_WIDTH);
}

/** Bedienhinweis im Pisten-Fenster oder `null` (beim Bearbeiten keiner; Abzweig-Hinweis nur mit Andocken; Freihand immer). */
export function pisteHint(piste: PisteToolOptions, editing: boolean): string | null {
  if (editing) return null;
  if (piste.drawMode === 'freehand') return 'Maustaste halten und ziehen, loslassen baut';
  return piste.snap ? 'Anfang auf einer Piste setzen: Abzweig' : null;
}

export function createPistePicker(uiRoot: HTMLElement, tools: ToolState): PistePicker {
  const { panel, title, detachCollapse } = createPickerPanel({ label: 'Pistenbreite' });

  const options: { value: number; node: HTMLButtonElement }[] = [];
  const widthBox = document.createElement('div');
  widthBox.className = 'hud-picker-widths';
  for (const width of PISTE_WIDTHS) {
    const node = createOptionButton({
      name: `${width} m breit`,
      lines: [`${formatMoney(costPerMeter(width))} pro Meter`],
      onSelect: () => tools.setPisteOptions({ width }),
    });
    widthBox.append(node);
    options.push({ value: width, node });
  }
  panel.append(widthBox);

  // Zeichenmodus: Punkte klicken oder freihand ziehen (nur beim Pisten-Werkzeug, nicht beim Bearbeiten).
  const modeBox = document.createElement('div');
  modeBox.className = 'segmented segmented-fill';
  modeBox.setAttribute('role', 'radiogroup');
  modeBox.setAttribute('aria-label', 'Zeichenmodus');
  const modes: { value: PisteDrawMode; node: HTMLButtonElement }[] = [];
  for (const [mode, label] of [['click', 'Klicken'], ['freehand', 'Freihand']] as const) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'btn';
    node.setAttribute('role', 'radio');
    node.textContent = label;
    node.addEventListener('click', () => {
      tools.setPisteOptions({ drawMode: mode });
      node.blur();
    });
    modeBox.append(node);
    modes.push({ value: mode, node });
  }
  panel.append(modeBox);

  // Automatisches Andocken an Lifte und Pisten (mit Abstand zur Station) ein- und ausschalten.
  const snapLabel = document.createElement('label');
  snapLabel.className = 'hud-picker-line hud-picker-check';
  const snapBox = document.createElement('input');
  snapBox.type = 'checkbox';
  snapBox.setAttribute('aria-label', 'Automatisch andocken');
  snapBox.addEventListener('change', () => {
    tools.setPisteOptions({ snap: snapBox.checked });
    snapBox.blur();
  });
  const snapText = document.createElement('span');
  snapText.textContent = ' Automatisch andocken';
  snapLabel.title = 'Pistenanfang und -ende rasten in der Nähe von Liften (mit etwas Abstand) und Pisten ein';
  snapLabel.append(snapBox, snapText);
  panel.append(snapLabel);

  const hint = document.createElement('div');
  hint.className = 'hud-picker-line';
  panel.append(hint);

  uiRoot.append(panel);

  const render = (): void => {
    const piste: PisteToolOptions = tools.pisteOptions;
    const editing = tools.active === 'edit';
    panel.hidden = !pickerVisible(tools.active, ['piste', 'edit'], tools.selection !== null);
    title.textContent = editing ? 'Piste bearbeiten: neue Breite' : 'Pistenbreite';
    markOptions(options, (width) => width === piste.width);
    snapBox.checked = piste.snap;
    const hintText = pisteHint(piste, editing);
    hint.hidden = hintText === null;
    hint.textContent = hintText ?? '';
    modeBox.hidden = editing;
    markOptions(modes, (mode) => mode === piste.drawMode);
  };
  render();
  const offs = [tools.onPisteOptionsChange(render), tools.onChange(render), tools.onSelect(render)];

  return { dispose: () => disposePicker({ panel, detachCollapse, offs }) };
}
