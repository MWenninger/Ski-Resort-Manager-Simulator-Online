// Schwierigkeitswahl: Kennzahlen der Karten ohne DOM.
import { describe, expect, it } from 'vitest';
import { DIFFICULTIES, DIFFICULTY_ORDER } from '../core/difficulty';
import { difficultyFacts, formatFactorChange } from './difficulty-dialog';
import { formatMoney } from './format';

describe('Schwierigkeitswahl', () => {
  it('Faktoren als Abweichung vom Normalwert', () => {
    expect(formatFactorChange(1)).toBe('normal');
    expect(formatFactorChange(1.5)).toBe('+50 %');
    expect(formatFactorChange(0.85)).toBe('−15 %');
    expect(formatFactorChange(1.6)).toBe('+60 %');
    expect(formatFactorChange(0.75)).toBe('−25 %');
  });

  it('jede Stufe zeigt dieselben vier Kennzahlen in derselben Reihenfolge', () => {
    for (const key of DIFFICULTY_ORDER) {
      const facts = difficultyFacts(DIFFICULTIES[key]);
      expect(facts.map((fact) => fact.label)).toEqual(['Startkapital', 'Betriebskosten', 'Gäste', 'Kredit bis']);
    }
  });

  it('Werte stimmen mit der Tabelle DIFFICULTIES überein', () => {
    const easy = difficultyFacts(DIFFICULTIES.easy);
    expect(easy[0]?.value).toBe(formatMoney(2_500_000));
    expect(easy[1]?.value).toBe('normal');
    expect(easy[3]?.value).toBe(formatMoney(3_000_000));
    const hard = difficultyFacts(DIFFICULTIES.hard);
    expect(hard[0]?.value).toBe(formatMoney(1_500_000));
    expect(hard[1]?.value).toBe('+60 %');
    expect(hard[2]?.value).toBe('−25 %');
    expect(hard[3]?.value).toBe(formatMoney(2_000_000));
  });
});
