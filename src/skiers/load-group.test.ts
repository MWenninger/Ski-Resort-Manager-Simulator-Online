// Pistenverbund: aneinander anschließende Pisten werden als eine Einheit gewertet.
import { describe, expect, it } from 'vitest';
import type { Guest, Piste } from '../core/state';
import { createFixtureState } from '../core/testing/fixture';
import { pisteInfoRows } from '../ui/info-panel';
import { crowdFactor } from './sim';
import { overloadedPistes, pisteCapacity, pisteGroups, pisteLoads, pisteTypeLoads, pisteUsage } from './load';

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

/** Lange Fixture-Piste (piste-2, rot, rund 395 m) und ein kurzes Anschlussstück (40 m) an ihrem Ende. */
function longAndShort(): { long: Piste; short: Piste; pistes: Piste[] } {
  const long = createFixtureState().pistes[0];
  if (!long) throw new Error('Fixture ohne Piste');
  const end = long.points[long.points.length - 1];
  if (!end) throw new Error('Piste ohne Ende');
  const short: Piste = { ...long, id: 'piste-3', points: [{ ...end }, { x: end.x, z: end.z + 40 }], difficulty: 'blue' };
  return { long, short, pistes: [long, short] };
}

describe('Pistenverbund: langes Stück plus kurzer Anschluss', () => {
  it('beide Teile haben dieselbe Auslastung, das kurze ist nicht mehr überlastet', () => {
    const { long, short, pistes } = longAndShort();
    // 10 Gäste fahren die ganze Strecke (lang + kurz).
    const guests = Array.from({ length: 10 }, (_, i) => skier(`g${i}`, `${long.id}>${short.id}`));
    const total = pisteCapacity(long) + pisteCapacity(short);
    // Zum Vergleich: je Teil allein gerechnet läge das kurze Stück weit über 100 % (10 / 3,2 Plätze).
    expect(10 / pisteCapacity(short)).toBeGreaterThan(3);
    const loads = pisteLoads(guests, pistes);
    expect(loads.get(long.id)).toBeCloseTo(10 / total, 10);
    expect(loads.get(short.id)).toBeCloseTo(10 / total, 10);
    expect(loads.get(short.id)).toBeLessThan(1);
    expect(overloadedPistes(guests, pistes)).toEqual([]);
    const usage = pisteUsage(guests, pistes).get(short.id);
    expect(usage).toMatchObject({ guests: 10, parts: 2 });
    expect(usage?.capacity).toBeCloseTo(total, 10);
  });

  it('Gäste nur auf dem langen Stück belegen den ganzen Verbund (und umgekehrt)', () => {
    const { long, short, pistes } = longAndShort();
    const onLong = pisteLoads([skier('a', long.id)], pistes);
    expect(onLong.get(short.id)).toBeCloseTo(onLong.get(long.id) ?? -1, 10);
    expect(onLong.get(short.id)).toBeGreaterThan(0);
    const onShort = pisteLoads([skier('b', short.id)], pistes);
    expect(onShort.get(long.id)).toBeCloseTo(onShort.get(short.id) ?? -1, 10);
  });

  it('ein Gast zählt im Verbund einmal, auch auf einer Strecke über beide Teile', () => {
    const { long, short, pistes } = longAndShort();
    expect(pisteUsage([skier('a', `${long.id}>${short.id}`)], pistes).get(long.id)?.guests).toBe(1);
    expect(pisteUsage([skier('a', `${long.id}>${short.id}`), skier('b', short.id)], pistes).get(long.id)?.guests).toBe(2);
  });

  it('Überlast gilt für den Verbund als Ganzes und zeigt an beiden Teilen dieselbe Zahl', () => {
    const { long, short, pistes } = longAndShort();
    const total = pisteCapacity(long) + pisteCapacity(short);
    const guests = Array.from({ length: Math.ceil(total * 1.3) }, (_, i) => skier(`o${i}`, i % 2 ? long.id : short.id));
    const over = overloadedPistes(guests, pistes);
    expect(over.map((o) => o.piste.id).sort()).toEqual([long.id, short.id]);
    expect(over[0]?.load).toBeCloseTo(over[1]?.load ?? -1, 10);
    expect(over[0]?.load).toBeGreaterThan(1.25);
  });

  it('Summen je Pistenart zählen Platz und Gäste nicht doppelt', () => {
    const { long, short, pistes } = longAndShort();
    const guests = Array.from({ length: 10 }, (_, i) => skier(`g${i}`, `${long.id}>${short.id}`));
    const [blue, red, black] = pisteTypeLoads(guests, pistes);
    // Der Verbund hat 10 Gäste; sie verteilen sich nach Platz auf Rot (lang) und Blau (kurz).
    expect((blue?.guests ?? 0) + (red?.guests ?? 0)).toBeCloseTo(10, 10);
    expect(blue?.capacity).toBeCloseTo(pisteCapacity(short), 10);
    expect(red?.capacity).toBeCloseTo(pisteCapacity(long), 10);
    expect(blue?.load).toBeCloseTo(red?.load ?? -1, 10);
    expect(black?.guests).toBe(0);
    // Gäste-Summe über alle Arten = Gäste im Verbund, Platz-Summe = Platz des Verbunds.
    const capacitySum = (blue?.capacity ?? 0) + (red?.capacity ?? 0);
    expect(capacitySum).toBeCloseTo(pisteCapacity(long) + pisteCapacity(short), 10);
  });
});

describe('Pistenverbund: Definition', () => {
  const piste = (id: string, from: [number, number], to: [number, number], mid?: [number, number]): Piste => ({
    id,
    points: [{ x: from[0], z: from[1] }, ...(mid ? [{ x: mid[0], z: mid[1] }] : []), { x: to[0], z: to[1] }],
    difficulty: 'red',
    width: 30,
    builtAt: 0,
    condition: 100,
  });
  const groupIds = (pistes: Piste[], id: string): string[] => [...(pisteGroups(pistes).get(id)?.pisteIds ?? [])].sort();

  it('Ende → Anfang bis PISTE_CHAIN_RADIUS (25 m) verkettet, weiter weg nicht', () => {
    const a = piste('a', [0, 0], [0, 200]);
    expect(groupIds([a, piste('b', [0, 220], [0, 400])], 'a')).toEqual(['a', 'b']);
    expect(groupIds([a, piste('b', [0, 240], [0, 400])], 'a')).toEqual(['a']);
  });

  it('Kette aus drei Pisten ist ein Verbund; Verbund-Id = erste Piste im Zustand', () => {
    const pistes = [piste('c', [0, 400], [0, 600]), piste('a', [0, 0], [0, 200]), piste('b', [0, 200], [0, 400])];
    expect(groupIds(pistes, 'b')).toEqual(['a', 'b', 'c']);
    expect(pisteGroups(pistes).get('a')?.id).toBe('c');
  });

  it('mehrere Pisten, die in dasselbe Stück münden, gehören zu einem Verbund', () => {
    const pistes = [piste('a', [0, 0], [0, 200]), piste('b', [100, 0], [10, 200]), piste('s', [5, 210], [5, 400])];
    expect(groupIds(pistes, 's')).toEqual(['a', 'b', 's']);
  });

  it('Abzweig aus der Mitte und Einmündung in die Mitte bleiben eigene Pisten', () => {
    const main = piste('a', [0, 0], [0, 400]);
    const branch = piste('b', [0, 200], [100, 400]); // Anfang mitten auf a
    const merge = piste('c', [100, 0], [0, 100]); // Ende mitten auf a
    const pistes = [main, branch, merge];
    expect(groupIds(pistes, 'a')).toEqual(['a']);
    expect(groupIds(pistes, 'b')).toEqual(['b']);
    expect(groupIds(pistes, 'c')).toEqual(['c']);
  });

  it('eine Piste allein ist ein Verbund aus einem Teil; Anfang an Anfang verkettet nicht', () => {
    const pistes = [piste('a', [0, 0], [0, 200]), piste('b', [0, 10], [50, 300])];
    expect(groupIds(pistes, 'a')).toEqual(['a']);
    expect(pisteUsage([], pistes).get('a')).toMatchObject({ guests: 0, parts: 1, load: 0 });
  });

  it('wiederholter Aufruf mit unveränderten Pisten liefert denselben Zwischenspeicher, eine Änderung baut neu', () => {
    const pistes = [piste('a', [0, 0], [0, 200]), piste('b', [0, 220], [0, 400])];
    expect(pisteGroups(pistes)).toBe(pisteGroups(pistes));
    const first = pisteGroups(pistes);
    const moved = [pistes[0] as Piste, { ...(pistes[1] as Piste), points: [{ x: 0, z: 500 }, { x: 0, z: 700 }] }];
    expect(pisteGroups(moved)).not.toBe(first);
    expect(pisteGroups(moved).get('a')?.pisteIds).toEqual(['a']);
  });
});

describe('Pistenverbund: Anzeige und Pistenwahl', () => {
  it('Info-Fenster zeigt Gäste und Platz des Verbunds', () => {
    const { long, short, pistes } = longAndShort();
    const guests = Array.from({ length: 10 }, (_, i) => skier(`g${i}`, `${long.id}>${short.id}`));
    const row = pisteInfoRows(short, 0, 0, [], 0, true, 0, pisteUsage(guests, pistes).get(short.id)).find((r) => r.label === 'Auslastung');
    expect(row?.value).toMatch(/^10 \/ 35 Gäste \(Verbund aus 2 Pisten\)$/);
    // Ohne Verbund (eine Piste allein) bleibt der Text wie bisher.
    const alone = pisteInfoRows(long, 0, 3).find((r) => r.label === 'Auslastung');
    expect(alone?.value).toMatch(/^3 \/ \d+ Gäste$/);
  });

  it('Pistenwahl: das kurze Anschlussstück wird nicht mehr gemieden', () => {
    const { long, short, pistes } = longAndShort();
    const guests = Array.from({ length: 10 }, (_, i) => skier(`g${i}`, `${long.id}>${short.id}`));
    const shortLoad = pisteLoads(guests, pistes).get(short.id) ?? 0;
    // Früher: 10 Gäste auf 3,2 Plätze (Last über 3, Gewicht praktisch 0); jetzt Last um 30 % und deutlich über 0,5.
    expect(crowdFactor(10 / pisteCapacity(short))).toBeLessThan(1e-6);
    expect(crowdFactor(shortLoad)).toBeGreaterThan(0.8);
  });
});
