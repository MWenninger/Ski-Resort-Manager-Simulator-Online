// Auswahlfenster oben rechts für das Lift-Werkzeug: Lifttyp mit Kapazität, Tempo, Länge und
// Kosten-Formel, bei der Gondel zusätzlich „Mittelstation“. Sichtbar, solange das Lift-Werkzeug aktiv ist.
// Schreibt nur in den ToolState (tools.setLiftOptions); das Werkzeug in src/camera/ liest von dort.
import { applyAffordability, watchBalance } from './affordable';
import { createOptionButton, createPickerPanel, disposePicker, markOptions } from './picker-kit';
import { formatMoney } from '../app/format';
import type { BuildableLiftType, LiftToolOptions, ToolState } from '../app/view';
import type { Game } from '../core/game';
import { LIFT_OPERATING_COST_PER_HOUR } from '../core/lifts';
import { pickerVisible } from './panel-layout';
import { BUILDABLE_LIFT_TYPES, LIFT_TYPE_SPECS, MIDDLE_STATION_COST } from '../resort';
import { NUMBER_FORMAT } from '../core/format';

/** Kurzbeschreibung eines Typs für das Auswahlfenster. */
export function liftTypeDetails(type: BuildableLiftType): { capacity: string; speed: string; length: string; cost: string; operating: string } {
  const spec = LIFT_TYPE_SPECS[type];
  return {
    capacity: `max. ${NUMBER_FORMAT.format(spec.capacityPerMinute * 60)} P/h`,
    speed: `${NUMBER_FORMAT.format(spec.speed)} m/s`,
    length: `${NUMBER_FORMAT.format(spec.minLength)}–${NUMBER_FORMAT.format(spec.maxLength)} m`,
    cost: `${formatMoney(spec.baseCost)} + ${NUMBER_FORMAT.format(spec.costPerMeter)} €/m`,
    operating: `Betrieb ${formatMoney(LIFT_OPERATING_COST_PER_HOUR[type])} / h`,
  };
}

/** Mindestpreis eines Lifts dieses Typs: Grundpreis plus Meterpreis für die kürzeste erlaubte Länge (ohne Mittelstation). */
export function minLiftCost(type: BuildableLiftType): number {
  const spec = LIFT_TYPE_SPECS[type];
  return spec.baseCost + spec.costPerMeter * spec.minLength;
}

export interface LiftPicker {
  dispose(): void;
}

export function createLiftPicker(uiRoot: HTMLElement, tools: ToolState, game: Game): LiftPicker {
  const { panel, detachCollapse } = createPickerPanel({ label: 'Lifttyp', title: 'Lifttyp' });

  const options: { value: BuildableLiftType; node: HTMLButtonElement }[] = [];
  for (const type of BUILDABLE_LIFT_TYPES) {
    const details = liftTypeDetails(type);
    const node = createOptionButton({
      name: LIFT_TYPE_SPECS[type].name,
      lines: [`${details.capacity} · ${details.speed} · ${details.length}`, details.cost, details.operating],
      onSelect: () => tools.setLiftOptions({ type }),
    });
    panel.append(node);
    options.push({ value: type, node });
  }

  const middleRow = document.createElement('label');
  middleRow.className = 'hud-picker-middle';
  const middleBox = document.createElement('input');
  middleBox.type = 'checkbox';
  middleBox.addEventListener('change', () => {
    tools.setLiftOptions({ middle: middleBox.checked });
    middleBox.blur();
  });
  const middleText = document.createElement('span');
  middleText.textContent = `Mittelstation (+${formatMoney(MIDDLE_STATION_COST)}): Klick Tal → Mitte → Berg`;
  middleRow.append(middleBox, middleText);
  panel.append(middleRow);

  uiRoot.append(panel);

  const render = (lift: LiftToolOptions): void => {
    markOptions(options, (type) => type === lift.type);
    middleRow.hidden = lift.type !== 'gondola';
    middleBox.checked = lift.middle;
  };
  const show = (): void => {
    panel.hidden = !pickerVisible(tools.active, ['lift'], tools.selection !== null);
  };
  render(tools.liftOptions);
  show();
  // Ausgegraut, wenn der Kontostand nicht einmal die kürzeste Anlage des Typs deckt (bleibt wählbar).
  const offBalance = watchBalance(game, (balance) => {
    for (const { value: type, node } of options) applyAffordability(node, minLiftCost(type), balance);
  });
  const offs = [tools.onLiftOptionsChange(render), tools.onChange(show), tools.onSelect(show), offBalance];

  return { dispose: () => disposePicker({ panel, detachCollapse, offs }) };
}
