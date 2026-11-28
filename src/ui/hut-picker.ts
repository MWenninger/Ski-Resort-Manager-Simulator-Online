// Auswahlfenster oben rechts für das Hütten-Werkzeug: je Hüttentyp nur Kaufpreis und „Gewinn bis zu x €/Tag“ (fester
// Richtwert bei voller Hütte, `hutDailyProfit`; die Preise sind fest, nicht einstellbar). Weitere Werte (Plätze, Ausbau,
// Betriebskosten) stehen im Info-Fenster der gebauten Hütte. Sichtbar, solange das Hütten-Werkzeug aktiv ist.
// Schreibt nur in den ToolState (tools.setHutOptions); das Werkzeug in src/camera/ liest von dort.
import { applyAffordability, watchBalance } from './affordable';
import { createOptionButton, createPickerPanel, disposePicker, markOptions } from './picker-kit';
import { formatMoney } from '../app/format';
import type { HutToolOptions, ToolState } from '../app/view';
import type { Game } from '../core/game';
import { HUT_TYPES, hutDailyProfit, hutSpec } from '../core/huts';
import type { HutType } from '../core/state';
import { pickerVisible } from './panel-layout';

/** Aufenthalt als „15–30 Min.“ (Spielminuten). */
export function stayText(type: HutType): string {
  const [from, to] = hutSpec(type).stay;
  return `${Math.round(from / 60)}–${Math.round(to / 60)} Min.`;
}

/** Texte eines Typs für das Auswahlfenster (ohne DOM, testbar): Kaufpreis und Gewinn-Richtwert je Tag (Berghütte: Stufe 1). */
export function hutTypeDetails(type: HutType): { cost: string; profit: string } {
  return {
    cost: formatMoney(hutSpec(type).cost),
    profit: `Gewinn bis zu ${formatMoney(hutDailyProfit(type))} / Tag`,
  };
}

export interface HutPicker {
  dispose(): void;
}

export function createHutPicker(uiRoot: HTMLElement, tools: ToolState, game: Game): HutPicker {
  const { panel, detachCollapse } = createPickerPanel({ label: 'Hüttentyp', title: 'Hüttentyp' });

  const options: { value: HutType; node: HTMLButtonElement }[] = [];
  for (const type of HUT_TYPES) {
    const details = hutTypeDetails(type);
    const node = createOptionButton({
      name: `${hutSpec(type).name} · ${details.cost}`,
      lines: [details.profit],
      onSelect: () => tools.setHutOptions({ type }),
    });
    panel.append(node);
    options.push({ value: type, node });
  }
  uiRoot.append(panel);

  const render = (hut: HutToolOptions): void => {
    markOptions(options, (type) => type === hut.type);
  };
  const show = (): void => {
    panel.hidden = !pickerVisible(tools.active, ['hut'], tools.selection !== null);
  };
  render(tools.hutOptions);
  show();
  // Ausgegraut, wenn der Kontostand den Kaufpreis nicht deckt (bleibt wählbar).
  const offBalance = watchBalance(game, (balance) => {
    for (const { value: type, node } of options) applyAffordability(node, hutSpec(type).cost, balance);
  });
  const offs = [tools.onHutOptionsChange(render), tools.onChange(show), tools.onSelect(show), offBalance];

  return { dispose: () => disposePicker({ panel, detachCollapse, offs }) };
}
