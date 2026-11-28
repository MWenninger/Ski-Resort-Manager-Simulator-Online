// Saisonbilanz-Fenster am Saisonende (29. Februar): Gesamtbilanz und die Wahl
// „Speichern und beenden“ oder „Weitere Saison spielen“.
import type { SeasonSummary } from '../core/season';
import { openModal } from '../ui/modal-stack';
import { trapDialogFocus } from './dialog-keys';
import { formatMoney } from './format';

export type SeasonEndChoice = { kind: 'end' } | { kind: 'continue' };

/** Zeile der Saisonbilanz; `group` trennt die Tabelle in Abschnitte (Betrieb, Einnahmen und Ausgaben, Ergebnis). */
export interface SeasonRow {
  label: string;
  value: string;
  kind: 'plus' | 'minus' | 'plain' | 'total';
  group: 'operation' | 'money' | 'result';
}

/**
 * Zeilen der Saisonbilanz (reine Daten, testbar). „Skitage“ zählt die abgeschlossenen Betriebstage der Saison
 * (`season.totals.days`, je Betriebsschluss eins; eine volle Saison hat 60).
 */
export function seasonRows(s: SeasonSummary): SeasonRow[] {
  const signed = (n: number): string => (n > 0 ? `+${formatMoney(n)}` : n < 0 ? `−${formatMoney(-n)}` : formatMoney(0));
  return [
    { label: 'Skitage', value: String(s.days), kind: 'plain', group: 'operation' },
    { label: 'Gäste', value: s.guests.toLocaleString('de-DE'), kind: 'plain', group: 'operation' },
    { label: 'Zufriedenheit (Mittel)', value: `${s.satisfaction} %`, kind: 'plain', group: 'operation' },
    { label: 'Lifte / Pisten', value: `${s.lifts} / ${s.pistes}`, kind: 'plain', group: 'operation' },
    { label: 'Einnahmen Tickets', value: signed(s.ticketIncome), kind: 'plus', group: 'money' },
    { label: 'Einnahmen Hütten', value: signed(s.hutIncome), kind: 'plus', group: 'money' },
    { label: 'Einnahmen Parkplatz', value: signed(s.parkingIncome), kind: 'plus', group: 'money' },
    ...(s.hotelIncome > 0 ? [{ label: 'Einnahmen Übernachtungen', value: signed(s.hotelIncome), kind: 'plus' as const, group: 'money' as const }] : []),
    { label: 'Ausgaben Betrieb', value: signed(-s.operationCost), kind: 'minus', group: 'money' },
    { label: 'Ausgaben Zinsen', value: signed(-s.interest), kind: 'minus', group: 'money' },
    { label: 'Gewinn der Saison', value: signed(s.profit), kind: s.profit < 0 ? 'minus' : 'plus', group: 'result' },
    { label: 'Geld', value: formatMoney(s.balance), kind: 'plain', group: 'result' },
    { label: 'Restschuld', value: formatMoney(s.loan), kind: 'plain', group: 'result' },
    { label: 'Endkapital', value: formatMoney(s.finalCapital), kind: 'total', group: 'result' },
  ];
}

/** Zeigt das Fenster; es hat kein Abbrechen, der Spieler muss wählen. */
export function showSeasonEnd(host: HTMLElement, summary: SeasonSummary): Promise<SeasonEndChoice> {
  let scoreButton: HTMLButtonElement | null = null;
  return openModal<SeasonEndChoice>({
    host,
    kind: 'season-end',
    boxClass: 'season-end',
    // Ohne Abbrechen: andere Fenster schließen sich vor der Bilanz, die Bilanz selbst bleibt, bis gewählt ist.
    cancel: null,
    build: (box, done) => {
      const heading = document.createElement('h2');
      heading.textContent = `Saisonbilanz – Saison ${summary.number}`;
      const intro = document.createElement('p');
      intro.textContent = 'Die Wintersaison ist vorbei (29. Februar).';

      // Tabelle nach Baustein `table`: Abschnitte als eigene Körper mit Trennlinie, Endkapital als Summenzeile.
      const table = document.createElement('table');
      table.className = 'table table-values season-table';
      const head = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const text of ['Posten', 'Wert']) {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = text;
        headRow.append(th);
      }
      head.append(headRow);
      table.append(head);
      let body: HTMLTableSectionElement | null = null;
      let bodyGroup: SeasonRow['group'] | null = null;
      for (const r of seasonRows(summary)) {
        if (body === null || bodyGroup !== r.group) {
          body = document.createElement('tbody');
          bodyGroup = r.group;
          table.append(body);
        }
        const tr = document.createElement('tr');
        if (r.kind === 'total') tr.className = 'table-total';
        const a = document.createElement('td');
        a.textContent = r.label;
        const b = document.createElement('td');
        b.textContent = r.value;
        if (r.kind === 'plus' || r.kind === 'minus') b.className = `season-${r.kind}`;
        tr.append(a, b);
        body.append(tr);
      }

      const row = document.createElement('div');
      row.className = 'dialog-buttons';
      scoreButton = document.createElement('button');
      scoreButton.type = 'button';
      scoreButton.className = 'btn btn-primary';
      scoreButton.textContent = 'Speichern und beenden';
      scoreButton.addEventListener('click', () => done({ kind: 'end' }));
      const continueButton = document.createElement('button');
      continueButton.type = 'button';
      continueButton.className = 'btn';
      continueButton.textContent = 'Weitere Saison spielen';
      continueButton.addEventListener('click', () => done({ kind: 'continue' }));
      row.append(continueButton, scoreButton);

      box.append(heading, intro, table, row);
    },
    focus: (box) => trapDialogFocus(box, scoreButton),
  });
}
