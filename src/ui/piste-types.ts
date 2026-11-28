// Fenster „Pisten nach Art“: Anzahl, Gesamtlänge, aktuelle Belegung und Zustand je Pistenart (blau, rot, schwarz).
// Öffnet sich über den Knopf „Pisten“ im HUD. Liest nur den Zustand; die Summen rechnet pisteTypeLoads (src/skiers/load.ts).
import './panel.css';
import { createCloseButton } from './close-button';
import { panelOpened, registerPanel } from './panel-manager';
import type { ViewContext } from '../app/view';
import { conditionLabel, conditionLevel } from '../core/piste-condition';
import type { Difficulty } from '../core/state';
import { conditionRowLevel, DIFFICULTY_LABELS, statusRowLevel } from './text';
import { GUESTS_PER_UNIT, pisteTypeLoads, PISTE_TYPE_BUSY, PISTE_UNIT_LENGTH, PISTE_UNIT_WIDTH, type PisteTypeLoad, type PisteTypeStatus } from '../skiers';
import { NUMBER_FORMAT } from '../core/format';

const STATUS_LABELS: Record<PisteTypeStatus, string> = { ok: 'ok', busy: 'ausgelastet', full: 'überfüllt' };

export interface PisteTypesPanel {
  toggle(): void;
  /** Zeigt aktuelle Werte, wenn das Fenster offen ist. */
  refresh(): void;
  dispose(): void;
}

/** Zeile der Tabelle als Texte (reine Daten, damit sie sich testen lassen). */
export function pisteTypeRow(type: PisteTypeLoad): { label: string; count: string; length: string; load: string; status: string; condition: string } {
  return {
    label: DIFFICULTY_LABELS[type.difficulty],
    count: String(type.count),
    length: type.count > 0 ? `${NUMBER_FORMAT.format(Math.round(type.length))} m` : '–',
    load: type.count > 0 ? `${NUMBER_FORMAT.format(type.guests)} / ${NUMBER_FORMAT.format(Math.round(type.capacity))} (${Math.round(type.load * 100)} %)` : '–',
    status: type.count > 0 ? STATUS_LABELS[type.status] : 'keine',
    condition: type.count > 0 ? `${NUMBER_FORMAT.format(Math.round(type.condition))} % (${conditionLabel(conditionLevel(Math.round(type.condition)))})` : '–',
  };
}

/** `host`: Spalte, in die das Fenster andockt (links unter der Status-Karte); ohne Angabe die Oberfläche selbst. */
export function createPisteTypesPanel(ctx: ViewContext, host: HTMLElement = ctx.uiRoot): PisteTypesPanel {
  const state = ctx.game.state;
  const root = document.createElement('div');
  root.className = 'panel panel-piste-types';
  root.hidden = true;

  const title = document.createElement('h2');
  title.className = 'panel-title';
  title.textContent = 'Pisten nach Art';
  const note = document.createElement('p');
  note.className = 'panel-note';
  note.textContent = `Belegung = Gäste auf den Pisten / bequemer Platz (${GUESTS_PER_UNIT} Gäste je ${PISTE_UNIT_LENGTH} m bei ${PISTE_UNIT_WIDTH} m Breite); nahtlos aneinander anschließende Pisten zählen als eine Einheit. Ab ${Math.round(PISTE_TYPE_BUSY * 100)} % ausgelastet, über 100 % überfüllt: dann weitere Pisten dieser Art bauen.`;
  const table = document.createElement('table');
  table.className = 'table';
  const head = document.createElement('tr');
  for (const text of ['Art', 'Pisten', 'Länge', 'Gäste / Platz', 'Belegung', 'Pflegezustand']) {
    const th = document.createElement('th');
    th.textContent = text;
    head.append(th);
  }
  table.append(head);
  const rows = new Map<Difficulty, HTMLTableCellElement[]>();
  for (const difficulty of ['blue', 'red', 'black'] as const) {
    const tr = document.createElement('tr');
    const cells = Array.from({ length: 6 }, () => document.createElement('td'));
    cells[0]?.classList.add(`piste-type-${difficulty}`);
    tr.append(...cells);
    table.append(tr);
    rows.set(difficulty, cells);
  }
  const close = createCloseButton(() => {
    root.hidden = true;
  });
  root.append(close, title, note, table);
  host.append(root);
  const unregister = registerPanel('pisteTypes', root, () => {
    root.hidden = true;
  });

  function refresh(): void {
    if (root.hidden) return;
    for (const type of pisteTypeLoads(state.guests, state.pistes)) {
      const cells = rows.get(type.difficulty);
      if (!cells) continue;
      const row = pisteTypeRow(type);
      const texts = [row.label, row.count, row.length, row.load, row.status, row.condition];
      cells.forEach((cell, i) => {
        const text = texts[i] ?? '';
        if (cell.textContent !== text) cell.textContent = text;
      });
      const statusCell = cells[4];
      if (statusCell) statusCell.className = type.count > 0 ? `info-level-${statusRowLevel(type.status)}` : '';
      const conditionCell = cells[5];
      if (conditionCell) conditionCell.className = type.count > 0 ? `info-level-${conditionRowLevel(type.condition)}` : '';
    }
  }

  return {
    toggle() {
      root.hidden = !root.hidden;
      if (!root.hidden) panelOpened(root);
      refresh();
    },
    refresh,
    dispose() {
      unregister();
      root.remove();
    },
  };
}
