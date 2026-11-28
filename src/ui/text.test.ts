// Beschriftungstabellen und Ampelstufen der Oberfläche (text.ts).
import { describe, expect, it } from 'vitest';
import { PISTE_NAME_LABELS } from '../core/names';
import { conditionRowLevel, DIFFICULTY_ADJECTIVES, DIFFICULTY_LABELS, DIFFICULTY_NAMES, DIFFICULTY_TITLES, statusRowLevel } from './text';

describe('Pistenfarben', () => {
  it('haben für alle drei Arten eine Form je Verwendung', () => {
    for (const table of [DIFFICULTY_NAMES, DIFFICULTY_ADJECTIVES, DIFFICULTY_TITLES, DIFFICULTY_LABELS]) {
      expect(Object.keys(table).sort()).toEqual(['black', 'blue', 'red']);
    }
    expect(DIFFICULTY_NAMES.blue).toBe('blau');
    expect(DIFFICULTY_ADJECTIVES.black).toBe('schwarze');
    expect(DIFFICULTY_TITLES.red).toBe('Rote');
  });

  it('die Pistenart-Namen mit Großbuchstaben stammen aus core/names.ts', () => {
    expect(DIFFICULTY_LABELS).toBe(PISTE_NAME_LABELS);
  });
});

describe('Ampelstufen', () => {
  it('Pistenart: ok grün, ausgelastet gelb, überfüllt rot', () => {
    expect(statusRowLevel('ok')).toBe('low');
    expect(statusRowLevel('busy')).toBe('mid');
    expect(statusRowLevel('full')).toBe('high');
  });

  it('Pistenzustand: gut grün, schlecht rot', () => {
    expect(conditionRowLevel(100)).toBe('low');
    expect(conditionRowLevel(0)).toBe('high');
  });
});
