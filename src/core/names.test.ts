import { describe, expect, it } from 'vitest';
import { cleanName, liftName, nextName, pisteName, renameForDifficulty } from './names';
import { createFixtureState } from './testing/fixture';

describe('Namen', () => {
  it('zählt je Art weiter, auch nach Abrissen', () => {
    const state = createFixtureState();
    expect(nextName(state, 'Blau')).toBe('Blau 1');
    expect(nextName(state, 'Blau')).toBe('Blau 2');
    expect(nextName(state, 'Rot')).toBe('Rot 1');
    expect(state.nameCounters).toEqual({ Blau: 2, Rot: 1 });
  });

  it('ohne gespeicherten Namen ergibt sich einer aus Typ/Farbe und Id', () => {
    const state = createFixtureState();
    expect(liftName(state.lifts[0] as NonNullable<(typeof state.lifts)[number]>)).toBe('Sessellift 1');
    expect(pisteName(state.pistes[0] as NonNullable<(typeof state.pistes)[number]>)).toBe('Rot 2');
  });

  it('cleanName kürzt Leerzeichen und prüft die Länge', () => {
    expect(cleanName('  Alpen  Blick ')).toBe('Alpen Blick');
    expect(cleanName('')).toBeNull();
    expect(cleanName('a'.repeat(25))).toBeNull();
    expect(cleanName('a'.repeat(24))).not.toBeNull();
  });
});

describe('Name nach Schwierigkeitswechsel', () => {
  it('automatische Namen folgen der neuen Farbe, eigene Namen bleiben', () => {
    const state = createFixtureState();
    const auto = { name: 'Blau 3', difficulty: 'red' as const };
    renameForDifficulty(state, auto, 'blue');
    expect(auto.name).toBe('Rot 1');
    const own = { name: 'Familienpiste', difficulty: 'black' as const };
    renameForDifficulty(state, own, 'blue');
    expect(own.name).toBe('Familienpiste');
    const same = { name: 'Rot 4', difficulty: 'red' as const };
    renameForDifficulty(state, same, 'red');
    expect(same.name).toBe('Rot 4');
  });
});
