// Gesamtauslastung der Lifte (`totalLiftUtilization`), bisher nur indirekt über Stimmungs- und Warnungstests geprüft.
import { describe, expect, it } from 'vitest';
import { maxPerHour, recordBoarding, totalLiftUtilization } from './lift-usage';
import { createLiftUsage, type Lift } from './state';

/** Lift mit Kapazität `perMinute` (Personen je Minute), der Ringpuffer beginnt bei Spielzeit 0. */
function lift(perMinute: number): Pick<Lift, 'capacityPerMinute' | 'usage'> {
  return { capacityPerMinute: perMinute, usage: createLiftUsage(0) };
}

/** `count` Einstiege gleichmäßig auf die ersten `minutes` Minuten verteilt (Spielzeit 0 bis `minutes` · 60 s). */
function board(target: Pick<Lift, 'usage'>, count: number, minutes: number): void {
  for (let i = 0; i < count; i++) recordBoarding(target.usage, Math.floor((i * minutes * 60) / count), 1);
}

describe('totalLiftUtilization', () => {
  const HOUR = 3600;

  it('ohne Lifte 0', () => {
    expect(totalLiftUtilization([], HOUR)).toBe(0);
  });

  it('ein Lift ohne Einstiege 0, bei halber Kapazität 0,5', () => {
    const idle = lift(20);
    expect(totalLiftUtilization([idle], HOUR)).toBe(0);
    const half = lift(20);
    board(half, 600, 60); // Kapazität 1.200 Personen je Stunde
    expect(maxPerHour(half)).toBe(1200);
    expect(totalLiftUtilization([half], HOUR)).toBeCloseTo(0.5, 6);
  });

  it('Kapazität 0 zählt nicht mit (keine Division durch 0), auch nicht als einziger Lift', () => {
    const dead = lift(0);
    board(dead, 100, 60);
    expect(totalLiftUtilization([dead], HOUR)).toBe(0);
    const full = lift(10);
    board(full, 600, 60);
    // Der Lift ohne Kapazität verändert Zähler und Nenner nicht.
    expect(totalLiftUtilization([dead, full], HOUR)).toBeCloseTo(totalLiftUtilization([full], HOUR), 9);
  });

  it('je Lift höchstens 100 %: Mittelstation-Einstiege über der Kapazität heben die Summe nicht über 1', () => {
    const over = lift(10); // 600 je Stunde
    board(over, 1500, 60);
    expect(totalLiftUtilization([over], HOUR)).toBe(1);
  });

  it('ein überlasteter Lift gleicht einen leeren nicht aus, sondern zählt nur bis zur eigenen Kapazität', () => {
    const over = lift(10);
    board(over, 1500, 60);
    const idle = lift(10);
    expect(totalLiftUtilization([over, idle], HOUR)).toBeCloseTo(0.5, 6);
  });

  it('gewichtet nach Kapazität (großer Lift voll, kleiner leer)', () => {
    const big = lift(30); // 1.800 je Stunde
    board(big, 1800, 60);
    const small = lift(10); // 600 je Stunde
    expect(totalLiftUtilization([big, small], HOUR)).toBeCloseTo(1800 / 2400, 6);
  });
});
