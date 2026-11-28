// Fenster oben rechts für das Gelände-Werkzeug: Modus (Einebnen, Anheben, Absenken), Pinselradius
// 20 bis 80 m und beim Einebnen die Wahl „Zielhöhe = Anfangspunkt“. Schreibt nur in den ToolState
// (tools.setTerraformOptions); das Werkzeug in src/camera/ liest von dort.
import { createOptionButton, createPickerPanel, disposePicker, markOptions } from './picker-kit';
import { pickerVisible } from './panel-layout';
import type { TerraformToolMode, TerraformToolOptions, ToolState } from '../app/view';
import { formatMoney } from '../app/format';
import { TERRAFORM_COST_PER_M3, TERRAFORM_MAX_RADIUS, TERRAFORM_MIN_COST, TERRAFORM_MIN_RADIUS, TERRAFORM_STEP } from '../resort/terraform';

export interface TerraformPicker {
  dispose(): void;
}

export const TERRAFORM_MODES: readonly { mode: TerraformToolMode; label: string; line: string }[] = [
  { mode: 'level', label: 'Einebnen', line: 'auf eine Höhe ziehen' },
  { mode: 'raise', label: 'Anheben', line: `je Strich +${String(TERRAFORM_STEP).replace('.', ',')} m` },
  { mode: 'lower', label: 'Absenken', line: `je Strich −${String(TERRAFORM_STEP).replace('.', ',')} m` },
];

/** Texte des Fensters aus den Einstellungen (ohne DOM, testbar). */
export function terraformPickerText(options: TerraformToolOptions): { title: string; radius: string; price: string; heightHint: string | null } {
  const mode = TERRAFORM_MODES.find((m) => m.mode === options.mode);
  return {
    title: `Gelände: ${mode?.label ?? ''}`,
    radius: `Pinselradius ${options.radius} m`,
    price: `${formatMoney(TERRAFORM_COST_PER_M3)} je m³, mindestens ${formatMoney(TERRAFORM_MIN_COST)}`,
    heightHint: options.mode === 'level' ? (options.startHeight ? 'Zielhöhe: Höhe am Anfang des Strichs' : 'Zielhöhe: Höhe am Ende des Strichs') : null,
  };
}

export function createTerraformPicker(uiRoot: HTMLElement, tools: ToolState): TerraformPicker {
  const { panel, title, detachCollapse } = createPickerPanel({ label: 'Gelände formen', role: 'none' });

  const modeBox = document.createElement('div');
  modeBox.className = 'hud-picker-widths';
  modeBox.setAttribute('role', 'radiogroup');
  modeBox.setAttribute('aria-label', 'Modus');
  const modeNodes: { value: TerraformToolMode; node: HTMLButtonElement }[] = [];
  for (const { mode, label, line } of TERRAFORM_MODES) {
    const node = createOptionButton({ name: label, lines: [line], onSelect: () => tools.setTerraformOptions({ mode }) });
    modeBox.append(node);
    modeNodes.push({ value: mode, node });
  }
  panel.append(modeBox);

  const radiusLabel = document.createElement('label');
  radiusLabel.className = 'hud-picker-line';
  const radiusText = document.createElement('span');
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = String(TERRAFORM_MIN_RADIUS);
  slider.max = String(TERRAFORM_MAX_RADIUS);
  slider.step = '5';
  slider.style.width = '100%';
  slider.addEventListener('input', () => tools.setTerraformOptions({ radius: Number(slider.value) }));
  slider.addEventListener('change', () => slider.blur());
  radiusLabel.append(radiusText, slider);
  panel.append(radiusLabel);

  const startLabel = document.createElement('label');
  startLabel.className = 'hud-picker-middle';
  const startBox = document.createElement('input');
  startBox.type = 'checkbox';
  startBox.addEventListener('change', () => {
    tools.setTerraformOptions({ startHeight: startBox.checked });
    startBox.blur();
  });
  const startText = document.createElement('span');
  startText.textContent = 'Zielhöhe = Anfangspunkt';
  startLabel.append(startBox, startText);
  panel.append(startLabel);

  const heightHint = document.createElement('div');
  heightHint.className = 'hud-picker-line';
  panel.append(heightHint);
  const price = document.createElement('div');
  price.className = 'hud-picker-line';
  panel.append(price);
  const rule = document.createElement('div');
  rule.className = 'hud-picker-line';
  rule.textContent = 'Nicht im Fels. Bestehende Anlagen müssen gültig bleiben.';
  panel.append(rule);

  uiRoot.append(panel);

  const render = (): void => {
    const options = tools.terraformOptions;
    const text = terraformPickerText(options);
    panel.hidden = !pickerVisible(tools.active, ['terraform'], tools.selection !== null);
    title.textContent = text.title;
    markOptions(modeNodes, (mode) => mode === options.mode);
    radiusText.textContent = text.radius;
    slider.value = String(options.radius);
    startLabel.hidden = options.mode !== 'level';
    startBox.checked = options.startHeight;
    heightHint.hidden = text.heightHint === null;
    heightHint.textContent = text.heightHint ?? '';
    price.textContent = text.price;
  };
  render();
  const offs = [tools.onTerraformOptionsChange(render), tools.onChange(render), tools.onSelect(render)];

  return { dispose: () => disposePicker({ panel, detachCollapse, offs }) };
}
