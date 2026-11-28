// Saisonbilanz: Zeilen und Abschnitte ohne DOM.
import { describe, expect, it } from 'vitest';
import { SEASON_DAYS, type SeasonSummary } from '../core/season';
import { seasonRows } from './season-end';

const SUMMARY: SeasonSummary = {
  number: 1,
  days: SEASON_DAYS,
  guests: 12345,
  ticketIncome: 900_000,
  hutIncome: 100_000,
  parkingIncome: 50_000,
  hotelIncome: 0,
  operationCost: 400_000,
  interest: 10_000,
  profit: 640_000,
  balance: 3_000_000,
  loan: 500_000,
  finalCapital: 2_500_000,
  satisfaction: 72,
  lifts: 3,
  pistes: 5,
};

describe('Saisonbilanz', () => {
  it('„Skitage“ zeigt die gezählten Betriebstage der Saison', () => {
    const row = seasonRows(SUMMARY).find((r) => r.label === 'Skitage');
    expect(row?.value).toBe('60');
  });

  it('Abschnitte folgen aufeinander; die Summenzeile Endkapital steht zuletzt', () => {
    const rows = seasonRows(SUMMARY);
    const groups = rows.map((r) => r.group);
    expect(groups).toEqual([...groups].sort((a, b) => ['operation', 'money', 'result'].indexOf(a) - ['operation', 'money', 'result'].indexOf(b)));
    expect(rows[rows.length - 1]?.label).toBe('Endkapital');
    expect(rows.filter((r) => r.kind === 'total')).toHaveLength(1);
  });

  it('Einnahmen mit Plus, Ausgaben mit Minus, Verlust als Minus gefärbt', () => {
    const rows = seasonRows({ ...SUMMARY, profit: -5000 });
    expect(rows.find((r) => r.label === 'Einnahmen Tickets')?.value.startsWith('+')).toBe(true);
    expect(rows.find((r) => r.label === 'Ausgaben Betrieb')?.value.startsWith('−')).toBe(true);
    expect(rows.find((r) => r.label === 'Gewinn der Saison')?.kind).toBe('minus');
  });
});
