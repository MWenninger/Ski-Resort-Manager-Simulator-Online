import { describe, expect, it } from 'vitest';
import { GRAFIK_POINT_NAMES } from './grafik-points';
import { budgetModeOf, checkBudget, describeViolation, RENDER_BUDGETS, type BudgetMeasurement } from './render-budget';

const measure = (name: string, triangles: number, calls: number): BudgetMeasurement => ({ point: { name }, stats: { render: { triangles, calls } } });

describe('Budget-Wächter (Dreiecke, Zeichenaufrufe)', () => {
  it('Budgets: Fahrmodus 1,2 Mio. / 250, Strategie 1,5 Mio. / 350', () => {
    expect(RENDER_BUDGETS.drive).toEqual({ triangles: 1_200_000, calls: 250 });
    expect(RENDER_BUDGETS.strategy).toEqual({ triangles: 1_500_000, calls: 350 });
  });

  it('ordnet jeden Kamerapunkt einem Modus zu', () => {
    for (const name of GRAFIK_POINT_NAMES) expect(budgetModeOf(name)).toBe(name.startsWith('drive') ? 'drive' : 'strategy');
  });

  it('Ich-Sicht-Punkte (drive-*-eye) fallen unter das Fahrmodus-Budget', () => {
    expect(budgetModeOf('drive-blue-eye')).toBe('drive');
    expect(checkBudget([measure('drive-red-eye', 700_000, 251)])).toEqual([{ point: 'drive-red-eye', mode: 'drive', metric: 'calls', value: 251, limit: 250 }]);
  });

  it('meldet nichts, solange alle Werte höchstens der Grenze entsprechen', () => {
    expect(checkBudget([measure('drive-blue', 1_200_000, 250), measure('strategy-far', 1_500_000, 350)])).toEqual([]);
  });

  it('meldet jede Überschreitung mit Punkt, Wert und Grenze', () => {
    const violations = checkBudget([
      measure('drive-red', 700_000, 342),
      measure('strategy-far', 740_000, 410),
      measure('strategy-mid', 1_600_000, 300),
    ]);
    expect(violations).toEqual([
      { point: 'drive-red', mode: 'drive', metric: 'calls', value: 342, limit: 250 },
      { point: 'strategy-far', mode: 'strategy', metric: 'calls', value: 410, limit: 350 },
      { point: 'strategy-mid', mode: 'strategy', metric: 'triangles', value: 1_600_000, limit: 1_500_000 },
    ]);
  });

  it('überspringt Punkte ohne Messung und beschreibt Überschreitungen lesbar', () => {
    expect(checkBudget([{ point: { name: 'drive-station' }, stats: null }])).toEqual([]);
    const [v] = checkBudget([measure('drive-blue', 100, 251)]);
    expect(describeViolation(v!)).toContain('drive-blue');
    expect(describeViolation(v!)).toContain('Zeichenaufrufe');
  });
});
