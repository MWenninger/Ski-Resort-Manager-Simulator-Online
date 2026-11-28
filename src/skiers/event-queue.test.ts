// Ereignis-Warteschlange der Gäste: Reihenfolge nach Weckzeit, dann Nummer der Id, dann Id-Text, unabhängig von der Einfügereihenfolge.
import { describe, expect, it } from 'vitest';
import { createRng } from '../core/rng';
import type { Guest } from '../core/state';
import { compareGuestIds, EventQueue, idNumber, type QueueEntry } from './event-queue';

function guest(id: string): Guest {
  return {
    id,
    skill: 'beginner',
    activity: { kind: 'walking', target: { x: 0, z: 0 } },
    position: { x: 0, y: 0, z: 0 },
    arrivedAt: 0,
    departAt: 0,
    runs: 0,
  };
}

function entry(id: string, wake: number, gen = 0): QueueEntry {
  return { wake, num: idNumber(id), guest: guest(id), gen };
}

/** Sortierte Referenz: Weckzeit, Nummer, Id-Text. */
function reference(entries: readonly QueueEntry[]): QueueEntry[] {
  return [...entries].sort((a, b) => a.wake - b.wake || a.num - b.num || (a.guest.id < b.guest.id ? -1 : a.guest.id > b.guest.id ? 1 : 0));
}

function drain(queue: EventQueue): QueueEntry[] {
  const out: QueueEntry[] = [];
  for (let e = queue.pop(); e !== undefined; e = queue.pop()) out.push(e);
  return out;
}

describe('idNumber und compareGuestIds', () => {
  it('liest die laufende Nummer am Ende der Id', () => {
    expect(idNumber('guest-17')).toBe(17);
    expect(idNumber('guest-9')).toBe(9);
    expect(idNumber('guest-007')).toBe(7);
    expect(idNumber('guest')).toBe(0);
    expect(idNumber('')).toBe(0);
    expect(idNumber('42')).toBe(42);
  });

  it('vergleicht numerisch (9 vor 10), bei gleicher Nummer nach Id-Text', () => {
    expect(compareGuestIds(guest('guest-9'), guest('guest-10'))).toBeLessThan(0);
    expect(compareGuestIds(guest('guest-10'), guest('guest-9'))).toBeGreaterThan(0);
    expect(compareGuestIds(guest('a-5'), guest('b-5'))).toBeLessThan(0);
    expect(compareGuestIds(guest('b-5'), guest('a-5'))).toBeGreaterThan(0);
    expect(compareGuestIds(guest('a-5'), guest('a-5'))).toBe(0);
  });
});

describe('EventQueue', () => {
  it('ist leer: size 0, nextWake Infinity, pop undefined', () => {
    const q = new EventQueue();
    expect(q.size).toBe(0);
    expect(q.nextWake).toBe(Infinity);
    expect(q.pop()).toBeUndefined();
  });

  it('liefert früheste Weckzeit zuerst, nextWake folgt dem Kopf', () => {
    const q = new EventQueue();
    q.push(entry('guest-1', 30));
    q.push(entry('guest-2', 10));
    q.push(entry('guest-3', 20));
    expect(q.size).toBe(3);
    expect(q.nextWake).toBe(10);
    expect(q.pop()?.guest.id).toBe('guest-2');
    expect(q.nextWake).toBe(20);
    expect(q.pop()?.guest.id).toBe('guest-3');
    expect(q.pop()?.guest.id).toBe('guest-1');
    expect(q.nextWake).toBe(Infinity);
  });

  it('Gleichstand: kleinere Nummer der Id zuerst (guest-9 vor guest-10), dann Id-Text', () => {
    const q = new EventQueue();
    for (const id of ['guest-10', 'b-5', 'guest-9', 'a-5', 'guest-100']) q.push(entry(id, 7));
    expect(drain(q).map((e) => e.guest.id)).toEqual(['a-5', 'b-5', 'guest-9', 'guest-10', 'guest-100']);
  });

  it('zufällige Einfügereihenfolge ergibt immer die Reihenfolge der sortierten Referenz (viele Gleichstände)', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const rng = createRng(seed);
      const entries: QueueEntry[] = [];
      for (let i = 0; i < 300; i++) {
        // wenige Weckzeiten, damit Gleichstände häufig sind; Ids mit gemischten Präfixen
        const prefix = rng.pick(['guest', 'g', 'x']);
        entries.push(entry(`${prefix}-${rng.int(0, 60)}`, rng.int(0, 12) * 5));
      }
      // Einfügereihenfolge mischen (Fisher-Yates mit Seed-Zufall)
      const shuffled = [...entries];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = rng.int(0, i);
        const a = shuffled[i] as QueueEntry;
        shuffled[i] = shuffled[j] as QueueEntry;
        shuffled[j] = a;
      }
      const q = new EventQueue();
      for (const e of shuffled) q.push(e);
      const popped = drain(q);
      const expected = reference(entries);
      expect(popped.length).toBe(expected.length);
      // Vergleich über (Zeit, Nummer, Id): bei völlig gleichen Schlüsseln ist die Reihenfolge gleichgültig
      expect(popped.map((e) => [e.wake, e.num, e.guest.id])).toEqual(expected.map((e) => [e.wake, e.num, e.guest.id]));
    }
  });

  it('abwechselndes Einfügen und Entnehmen bleibt sortiert', () => {
    const rng = createRng(99);
    const q = new EventQueue();
    let last = -Infinity;
    let pending = 0;
    for (let step = 0; step < 500; step++) {
      if (pending === 0 || rng.chance(0.6)) {
        // nie vor dem zuletzt Entnommenen einfügen (wie in der Simulation: Weckzeiten liegen in der Zukunft)
        q.push(entry(`guest-${step}`, last + rng.int(0, 20)));
        pending++;
      } else {
        const e = q.pop();
        expect(e).toBeDefined();
        expect(e?.wake ?? -1).toBeGreaterThanOrEqual(last);
        last = e?.wake ?? last;
        pending--;
      }
    }
    expect(q.size).toBe(pending);
  });

  it('clear leert die Warteschlange', () => {
    const q = new EventQueue();
    q.push(entry('guest-1', 1));
    q.push(entry('guest-2', 2));
    q.clear();
    expect(q.size).toBe(0);
    expect(q.nextWake).toBe(Infinity);
    expect(q.pop()).toBeUndefined();
  });
});
