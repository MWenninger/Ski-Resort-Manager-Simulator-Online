import { describe, expect, it } from 'vitest';
import type { Guest } from '../core/state';
import { createFixtureState } from '../core/testing/fixture';
import { overloadedPistes, overloadText, pisteCapacity, pisteLoads, pisteTypeLoads, pisteTypeStatus, PISTE_TYPE_BUSY, skiersPerPiste } from './load';

function skier(id: string, pisteId: string): Guest {
  return {
    id,
    skill: 'intermediate',
    activity: { kind: 'skiing', pisteId, progress: 0.5 },
    position: { x: 0, y: 0, z: 0 },
    arrivedAt: 0,
    departAt: 1e9,
    runs: 0,
  };
}

describe('Pistenauslastung', () => {
  it('zählt Gäste auf der Piste, auf einer Strecke über mehrere Pisten nur auf der Teilpiste, auf der sie gerade sind', () => {
    const onRoute = (id: string, part: number): Guest => ({ ...skier(id, 'piste-2>piste-5'), activity: { kind: 'skiing', pisteId: 'piste-2>piste-5', progress: 0.25 + part * 0.5, part } });
    const counts = skiersPerPiste([skier('a', 'piste-2'), onRoute('b', 0), onRoute('d', 1), skier('c', 'piste-5')]);
    expect(counts.get('piste-2')).toBe(2);
    expect(counts.get('piste-5')).toBe(2);
    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(4);
  });

  it('Auslastung = Gäste / Platz; breitere und längere Pisten fassen mehr', () => {
    const state = createFixtureState();
    const piste = state.pistes[0];
    if (!piste) throw new Error('Fixture ohne Piste');
    const capacity = pisteCapacity(piste);
    const guests = Array.from({ length: Math.ceil(capacity * 1.5) }, (_, i) => skier(`g${i}`, piste.id));
    expect(pisteLoads(guests, state.pistes).get(piste.id)).toBeGreaterThan(1);
    expect(pisteLoads([], state.pistes).get(piste.id)).toBe(0);
    expect(pisteCapacity({ ...piste, width: 60 })).toBeCloseTo(capacity * 2, 5);
  });
});

describe('Überlastete Pisten (Label)', () => {
  it('nur Pisten über 100 % bekommen ein Label, Text mit Name und Prozent', () => {
    const state = createFixtureState();
    const piste = state.pistes[0];
    if (!piste) throw new Error('Fixture ohne Piste');
    piste.name = 'Rot 2';
    const capacity = pisteCapacity(piste);
    expect(overloadedPistes([], state.pistes)).toEqual([]);
    const exactlyFull = Array.from({ length: Math.floor(capacity) }, (_, i) => skier(`f${i}`, piste.id));
    expect(overloadedPistes(exactlyFull, state.pistes)).toEqual([]);
    const guests = Array.from({ length: Math.ceil(capacity * 1.3) }, (_, i) => skier(`g${i}`, piste.id));
    const over = overloadedPistes(guests, state.pistes);
    expect(over).toHaveLength(1);
    expect(over[0]?.name).toBe('Rot 2');
    expect(over[0]?.load).toBeGreaterThan(1.25);
    expect(overloadText('Rot 2', 1.3)).toBe('Rot 2 · 130 %');
    // blendet wieder aus, wenn nicht mehr überlastet
    expect(overloadedPistes(exactlyFull, state.pistes)).toEqual([]);
  });
});

describe('Pisten nach Art', () => {
  it('summiert Anzahl, Länge, Gäste und Platz je Art und bewertet den Zustand', () => {
    const state = createFixtureState();
    const red = state.pistes[0];
    if (!red) throw new Error('Fixture ohne Piste');
    const blueA = { ...red, id: 'piste-7', difficulty: 'blue' as const };
    const blueB = { ...red, id: 'piste-8', difficulty: 'blue' as const, width: 60 };
    const pistes = [red, blueA, blueB];
    const capacity = pisteCapacity(red);
    // Blau A übervoll, Blau B leer: zusammen nicht überfüllt.
    const guests = Array.from({ length: Math.ceil(capacity * 1.5) }, (_, i) => skier(`b${i}`, 'piste-7'));
    const [blue, redType, black] = pisteTypeLoads(guests, pistes);
    expect(blue?.difficulty).toBe('blue');
    expect(blue?.count).toBe(2);
    expect(blue?.capacity).toBeCloseTo(capacity * 3, 5);
    expect(blue?.guests).toBe(Math.ceil(capacity * 1.5));
    expect(blue?.load).toBeCloseTo(Math.ceil(capacity * 1.5) / (capacity * 3), 5);
    expect(blue?.status).toBe('ok');
    expect(redType?.count).toBe(1);
    expect(redType?.status).toBe('ok');
    expect(black).toMatchObject({ count: 0, length: 0, guests: 0, capacity: 0, load: 0, status: 'ok' });
    // Alle blauen Pisten zusammen über 100 %: überfüllt.
    const many = Array.from({ length: Math.ceil(capacity * 3.2) }, (_, i) => skier(`m${i}`, i % 2 ? 'piste-7' : 'piste-8'));
    expect(pisteTypeLoads(many, pistes)[0]?.status).toBe('full');
  });

  it('Zustand: ok, ausgelastet ab PISTE_TYPE_BUSY, überfüllt über 100 %', () => {
    expect(pisteTypeStatus(0)).toBe('ok');
    expect(pisteTypeStatus(PISTE_TYPE_BUSY - 0.01)).toBe('ok');
    expect(pisteTypeStatus(PISTE_TYPE_BUSY)).toBe('busy');
    expect(pisteTypeStatus(1)).toBe('busy');
    expect(pisteTypeStatus(1.01)).toBe('full');
  });
});
