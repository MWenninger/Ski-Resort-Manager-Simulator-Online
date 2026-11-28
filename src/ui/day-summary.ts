// Tagesbilanz: Fenster mit der Zusammenfassung des letzten Skitags und dem Verlauf der letzten Tage.
// Öffnet sich nur auf Wunsch über den Knopf „Bilanz“ im HUD (kein automatisches Aufploppen).
import './panel.css';
import { createCloseButton } from './close-button';
import { panelOpened, registerPanel } from './panel-manager';
import { formatMoney } from '../app/format';
import type { ViewContext } from '../app/view';
import { formatDate, seasonDayOfDay } from '../core/season';
import type { DaySummary } from '../core/state';
import { arrivalsLimits } from '../economy/demand';
import { arrivalsResult, arrivalsRows } from './arrivals-text';
import { formatSignedMoney } from './stats';

/** So viele frühere Tage stehen im Verlauf. */
const HISTORY_ROWS = 7;

export interface DaySummaryPanel {
  toggle(): void;
  /** Aktualisiert den Abschnitt „Andrang“ (live), solange das Fenster offen ist. */
  refresh(): void;
  dispose(): void;
}

function row(label: string, value: string, className = ''): HTMLTableRowElement {
  const tr = document.createElement('tr');
  const a = document.createElement('td');
  a.textContent = label;
  const b = document.createElement('td');
  b.textContent = value;
  if (className) b.className = className;
  tr.append(a, b);
  return tr;
}

/** Zeilen der Bilanz für einen Tag (reine Daten, damit sie sich testen lassen). */
export function summaryRows(summary: DaySummary): { label: string; value: string; kind: 'plus' | 'minus' | 'plain' }[] {
  return [
    { label: 'Gäste', value: String(summary.guests), kind: 'plain' },
    ...(summary.satisfaction !== undefined ? [{ label: 'Zufriedenheit', value: `${summary.satisfaction} %`, kind: 'plain' as const }] : []),
    { label: 'Einnahmen Tickets', value: formatSignedMoney(summary.ticketIncome), kind: 'plus' },
    { label: 'Einnahmen Hütten', value: formatSignedMoney(summary.hutIncome), kind: 'plus' },
    { label: 'Einnahmen Parkplatz', value: formatSignedMoney(summary.parkingIncome ?? 0), kind: 'plus' },
    ...(summary.hotelIncome ? [{ label: 'Einnahmen Übernachtungen', value: formatSignedMoney(summary.hotelIncome), kind: 'plus' as const }] : []),
    { label: 'Ausgaben Betrieb', value: formatSignedMoney(-summary.operationCost), kind: 'minus' },
    ...(summary.garageCost ? [{ label: 'davon Garage und Raupen', value: formatSignedMoney(-summary.garageCost), kind: 'minus' as const }] : []),
    { label: 'Ausgaben Zinsen', value: formatSignedMoney(-summary.interest), kind: 'minus' },
  ];
}

/** `host`: Spalte, in die das Fenster andockt (links unter der Status-Karte); ohne Angabe die Oberfläche selbst. */
export function createDaySummaryPanel(ctx: ViewContext, host: HTMLElement = ctx.uiRoot): DaySummaryPanel {
  const state = ctx.game.state;
  const root = document.createElement('div');
  root.className = 'panel panel-day';
  root.hidden = true;
  host.append(root);
  const unregister = registerPanel('day', root, () => {
    root.hidden = true;
  });

  // Abschnitt „Andrang“: alle Bremsen und Faktoren des Andrangs mit dem Zielwert, damit man sieht, wo Luft ist.
  const arrivalsBox = document.createElement('div');
  let arrivalsKey = '';
  const renderArrivals = (force: boolean): void => {
    const limits = arrivalsLimits(state);
    const rows = arrivalsRows(limits);
    const result = arrivalsResult(limits);
    const key = `${rows.map((r) => `${r.label}|${r.value}|${r.limiting}`).join(';')};${result}`;
    if (!force && key === arrivalsKey) return;
    arrivalsKey = key;
    const sub = document.createElement('p');
    sub.className = 'panel-sub';
    sub.textContent = 'Andrang (Gäste pro Stunde)';
    sub.title = 'Der Andrang ist die kleinste der drei Mengen (Lift, Piste, Zubringer) mal die Faktoren, höchstens Parkplatz und Höchstandrang. Fett: das bremst.';
    const table = document.createElement('table');
    table.className = 'table table-values panel-history';
    for (const r of rows) {
      const tr = row(r.label, r.value);
      if (r.limiting) tr.classList.add('panel-limiting');
      table.append(tr);
    }
    const total = row('Andrang jetzt', result);
    total.className = 'table-total';
    table.append(total);
    arrivalsBox.replaceChildren(sub, table);
  };

  const render = (): void => {
    root.replaceChildren();
    const history = state.economy.dayHistory;
    const last = history[history.length - 1];
    const title = document.createElement('h2');
    title.className = 'panel-title';
    title.textContent = last ? `Tagesbilanz – ${formatDate(seasonDayOfDay(last.day, state.season.startDay))}` : 'Tagesbilanz';
    root.append(title);
    if (!last) {
      const note = document.createElement('p');
      note.className = 'panel-note';
      note.textContent = 'Noch kein Skitag abgeschlossen. Betriebsschluss ist um 16:30 Uhr.';
      root.append(note);
    } else {
      const table = document.createElement('table');
      table.className = 'table table-values';
      for (const r of summaryRows(last)) {
        table.append(row(r.label, r.value, r.kind === 'plain' ? '' : `panel-${r.kind}`));
      }
      const total = row('Ergebnis', formatSignedMoney(last.result), last.result < 0 ? 'panel-minus' : 'panel-plus');
      total.className = 'table-total';
      table.append(total);
      table.append(row('Kontostand', formatMoney(last.balance)), row('Restschuld', formatMoney(last.loan)));
      root.append(table);
      if (history.length > 1) {
        const sub = document.createElement('p');
        sub.className = 'panel-sub';
        sub.textContent = 'Letzte Tage (Ergebnis)';
        const older = document.createElement('table');
        older.className = 'table table-values panel-history';
        for (const d of history.slice(-HISTORY_ROWS - 1, -1).reverse()) {
          older.append(row(`${formatDate(seasonDayOfDay(d.day, state.season.startDay))} · ${d.guests} Gäste`, formatSignedMoney(d.result), d.result < 0 ? 'panel-minus' : 'panel-plus'));
        }
        root.append(sub, older);
      }
    }
    renderArrivals(true);
    root.append(arrivalsBox);
    root.append(createCloseButton(() => {
      root.hidden = true;
    }));
  };

  // Bleibt das Fenster über Betriebsschluss offen, zeigt es den neuen Tag.
  const offDayEnded = ctx.game.events.on('dayEnded', () => {
    if (!root.hidden) render();
  });

  return {
    refresh() {
      if (!root.hidden) renderArrivals(false);
    },
    toggle() {
      if (root.hidden) {
        render();
        panelOpened(root);
      }
      root.hidden = !root.hidden;
    },
    dispose() {
      offDayEnded();
      unregister();
      root.remove();
    },
  };
}
