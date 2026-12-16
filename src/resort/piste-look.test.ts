import { describe, expect, it } from 'vitest';
import { CLOSE_SECONDS, DAY_SECONDS, OPEN_SECONDS } from '../core/day';
import { pisteDayFraction, pisteLook, pisteLookForLevel, setPisteDay } from './piste-look';
import { PISTE_DAY } from './piste-shader';

function brightness(color: number): number {
  return ((color >> 16) & 255) + ((color >> 8) & 255) + (color & 255);
}

describe('Pistenaussehen nach Zustand', () => {
  it('gut ist glatt, abgenutzt hat Rinnen, schlecht ist dunkel mit Buckeln', () => {
    const good = pisteLook(100);
    const worn = pisteLook(55);
    const bad = pisteLook(10);
    expect(good.groove).toBe(0);
    expect(good.bump).toBe(0);
    expect(worn.groove).toBeGreaterThan(0);
    expect(worn.bump).toBe(0);
    expect(bad.bump).toBeGreaterThan(0);
    expect(brightness(good.snow)).toBeGreaterThan(brightness(worn.snow));
    expect(brightness(worn.snow)).toBeGreaterThan(brightness(bad.snow));
    expect(bad.noise).toBeGreaterThan(worn.noise);
  });

  it('folgt den Stufengrenzen 70 und 40', () => {
    expect(pisteLook(70)).toBe(pisteLookForLevel('good'));
    expect(pisteLook(69.9)).toBe(pisteLookForLevel('worn'));
    expect(pisteLook(40)).toBe(pisteLookForLevel('worn'));
    expect(pisteLook(39.9)).toBe(pisteLookForLevel('bad'));
  });
});

describe('Tageszeit der Piste', () => {
  it('0 bei Öffnung, 1 bei Betriebsschluss, dazwischen linear; Nacht klemmt an den Enden', () => {
    expect(pisteDayFraction(OPEN_SECONDS)).toBe(0);
    expect(pisteDayFraction(CLOSE_SECONDS)).toBe(1);
    expect(pisteDayFraction((OPEN_SECONDS + CLOSE_SECONDS) / 2)).toBeCloseTo(0.5, 12);
    expect(pisteDayFraction(3 * 3600)).toBe(0);
    expect(pisteDayFraction(20 * 3600)).toBe(1);
  });

  it('gilt an jedem Tag gleich und setzt das gemeinsame Uniform', () => {
    expect(pisteDayFraction(5 * DAY_SECONDS + 12 * 3600)).toBeCloseTo(pisteDayFraction(12 * 3600), 9);
    setPisteDay(12 * 3600);
    expect(PISTE_DAY.value).toBeCloseTo(pisteDayFraction(12 * 3600), 12);
    setPisteDay(OPEN_SECONDS);
    expect(PISTE_DAY.value).toBe(0);
  });

  it('abgenutzte Pisten zeigen deutlich mehr Rinnen, Flecken und Buckel als gute', () => {
    expect(pisteLookForLevel('worn').groove).toBeGreaterThanOrEqual(0.15);
    expect(pisteLookForLevel('bad').groove).toBeGreaterThanOrEqual(0.3);
    expect(pisteLookForLevel('bad').bump).toBeGreaterThanOrEqual(0.5);
  });
});
