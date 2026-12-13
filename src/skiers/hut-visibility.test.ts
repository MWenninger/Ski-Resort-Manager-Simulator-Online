import { describe, expect, it } from 'vitest';
import { hutDoor } from '../core/huts';
import { exitSeconds, hutGuestShow } from './hut-visibility';

const door = { x: 0, z: 10 };
const ring = { x: 6, z: 18 };

describe('Sichtbarkeit der Einkehrenden', () => {
  it('drinnen bleibt der Gast unsichtbar, bis der Rückweg beginnt', () => {
    const until = 1000;
    const start = until - exitSeconds(door, ring);
    expect(hutGuestShow({ time: 0, until, door, ring }).kind).toBe('hidden');
    expect(hutGuestShow({ time: start - 1, until, door, ring }).kind).toBe('hidden');
  });

  it('der Rückweg beginnt an der Tür und endet genau am Ring zum Zeitpunkt `until`', () => {
    const until = 1000;
    const duration = exitSeconds(door, ring);
    const first = hutGuestShow({ time: until - duration, until, door, ring });
    expect(first.kind).toBe('walking');
    if (first.kind === 'walking') {
      expect(first.x).toBeCloseTo(door.x, 6);
      expect(first.z).toBeCloseTo(door.z, 6);
      expect(first.fromDoor).toBeCloseTo(0, 6);
    }
    const almost = hutGuestShow({ time: until - 0.01, until, door, ring });
    expect(almost.kind).toBe('walking');
    if (almost.kind === 'walking') {
      expect(almost.x).toBeCloseTo(ring.x, 1);
      expect(almost.z).toBeCloseTo(ring.z, 1);
    }
    const end = hutGuestShow({ time: until, until, door, ring });
    expect(end).toMatchObject({ kind: 'standing', x: ring.x, z: ring.z });
  });

  it('kein Sprung: die Position ändert sich je Sekunde höchstens um die Gehgeschwindigkeit', () => {
    const until = 500;
    let previous: { x: number; z: number } | null = null;
    for (let t = until - exitSeconds(door, ring) - 2; t <= until + 2; t += 0.5) {
      const show = hutGuestShow({ time: t, until, door, ring });
      if (show.kind === 'hidden') continue;
      if (previous) expect(Math.hypot(show.x - previous.x, show.z - previous.z)).toBeLessThanOrEqual(0.5 * 1.5 + 1e-6);
      previous = { x: show.x, z: show.z };
    }
    expect(previous).not.toBeNull();
  });

  it('Blick zeigt vom Eingang zum Ring', () => {
    const show = hutGuestShow({ time: 999, until: 1000, door, ring });
    if (show.kind !== 'walking') throw new Error('Gast geht');
    expect(show.heading).toBeCloseTo(Math.atan2(ring.x - door.x, ring.z - door.z), 9);
  });

  it('Ring an der Tür: sofort stehend, nie versteckt am Ende', () => {
    expect(hutGuestShow({ time: 10, until: 20, door, ring: door }).kind).toBe('hidden');
    expect(hutGuestShow({ time: 20, until: 20, door, ring: door }).kind).toBe('standing');
  });

  it('Tür der Hütte liegt vor der Front und dreht mit', () => {
    const hut = { position: { x: 100, z: 50 }, type: 'lodge' as const };
    expect(hutDoor(hut)).toEqual({ x: 100, z: 50 + 4.6 });
    const turned = hutDoor({ ...hut, rotation: Math.PI / 2 });
    expect(turned.x).toBeCloseTo(104.6, 9);
    expect(turned.z).toBeCloseTo(50, 9);
    expect(hutDoor({ ...hut, type: 'summit' }).z).toBeGreaterThan(hutDoor(hut).z);
  });
});
