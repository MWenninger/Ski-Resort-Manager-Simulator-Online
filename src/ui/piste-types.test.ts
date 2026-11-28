import { describe, expect, it } from 'vitest';
import { pisteTypeRow } from './piste-types';

describe('Fenster „Pisten nach Art“', () => {
  it('zeigt Anzahl, Länge, Gäste / Platz und Zustand', () => {
    expect(pisteTypeRow({ difficulty: 'blue', count: 3, length: 2345.4, guests: 120, capacity: 100.2, load: 1.2, status: 'full', condition: 65.4 })).toEqual({
      label: 'Blau',
      count: '3',
      length: '2.345 m',
      load: '120 / 100 (120 %)',
      status: 'überfüllt',
      condition: '65 % (abgenutzt)',
    });
    expect(pisteTypeRow({ difficulty: 'red', count: 1, length: 500, guests: 34, capacity: 40, load: 0.85, status: 'busy', condition: 20 }).condition).toBe('20 % (schlecht)');
    expect(pisteTypeRow({ difficulty: 'red', count: 1, length: 500, guests: 34, capacity: 40, load: 0.85, status: 'busy', condition: 90 }).status).toBe('ausgelastet');
    expect(pisteTypeRow({ difficulty: 'black', count: 0, length: 0, guests: 0, capacity: 0, load: 0, status: 'ok', condition: 100 })).toEqual({
      label: 'Schwarz',
      count: '0',
      length: '–',
      load: '–',
      status: 'keine',
      condition: '–',
    });
  });
});
