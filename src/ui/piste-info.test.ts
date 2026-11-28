import { describe, expect, it } from 'vitest';
import { createFixtureState } from '../core/testing/fixture';
import { pisteInfoRows } from './info-panel';

describe('Pistenzustand im Info-Fenster', () => {
  it('zeigt Zustand in Prozent mit Stufe', () => {
    const piste = createFixtureState().pistes[0];
    if (!piste) throw new Error('Fixture ohne Piste');
    const value = (condition: number): string | undefined => pisteInfoRows({ ...piste, condition }, 0, 0).find((row) => row.label === 'Zustand')?.value;
    expect(value(83.4)).toBe('83 % (gut)');
    expect(value(55)).toBe('55 % (abgenutzt)');
    expect(value(12)).toBe('12 % (schlecht)');
  });
});
