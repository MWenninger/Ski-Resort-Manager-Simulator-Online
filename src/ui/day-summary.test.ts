import { describe, expect, it } from 'vitest';
import type { DaySummary } from '../core/state';
import { summaryRows } from './day-summary';

const base: DaySummary = {
  day: 1, guests: 100, ticketIncome: 1000, hutIncome: 0, operationCost: 400, interest: 0, result: 600, balance: 0, loan: 0,
};

describe('Tagesbilanz: Zeilen', () => {
  it('zeigt Garage und Raupen als eigene Zeile unter den Betriebsausgaben, wenn es Kosten gab', () => {
    const labels = summaryRows({ ...base, garageCost: 150 }).map((row) => row.label);
    expect(labels).toContain('davon Garage und Raupen');
    expect(labels.indexOf('davon Garage und Raupen')).toBe(labels.indexOf('Ausgaben Betrieb') + 1);
  });

  it('lässt die Zeile ohne Garage weg', () => {
    expect(summaryRows(base).map((row) => row.label)).not.toContain('davon Garage und Raupen');
  });
});
