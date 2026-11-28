import { describe, expect, it } from 'vitest';
import { pisteLook, pisteLookForLevel } from './piste-look';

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
