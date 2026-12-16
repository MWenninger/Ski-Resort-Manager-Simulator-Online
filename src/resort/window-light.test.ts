import { describe, expect, it } from 'vitest';
import { DAY_SECONDS, CLOSE_SECONDS, OPEN_SECONDS } from '../core/day';
import { WINDOW_DAY_TINT, WINDOW_LIGHT_FROM, windowLightLevel, windowTint } from './window-light';

const at = (hours: number, day = 0): number => day * DAY_SECONDS + hours * 3600;

describe('Licht in den Fenstern', () => {
  it('tagsüber aus, ab 15:30 langsam an, um 16:30 voll', () => {
    expect(windowLightLevel(at(8.5))).toBe(0);
    expect(windowLightLevel(at(12))).toBe(0);
    expect(windowLightLevel(WINDOW_LIGHT_FROM)).toBe(0);
    const early = windowLightLevel(at(15.75));
    const late = windowLightLevel(at(16.25));
    expect(early).toBeGreaterThan(0);
    expect(late).toBeGreaterThan(early);
    expect(late).toBeLessThan(1);
    expect(windowLightLevel(CLOSE_SECONDS)).toBe(1);
  });

  it('wirkt an jedem Tag gleich; vor der Öffnung (Nacht) volles Licht', () => {
    expect(windowLightLevel(at(15.9, 10))).toBeCloseTo(windowLightLevel(at(15.9, 0)), 9);
    expect(windowLightLevel(at(3))).toBe(1);
    expect(OPEN_SECONDS).toBeLessThan(WINDOW_LIGHT_FROM);
  });

  it('Farbfaktor: Tagesfarbe bei 0, unverändert bei 1, dazwischen stetig und begrenzt', () => {
    expect(windowTint(0)).toEqual([...WINDOW_DAY_TINT]);
    expect(windowTint(1)).toEqual([1, 1, 1]);
    const mid = windowTint(0.5);
    for (let i = 0; i < 3; i++) {
      expect(mid[i]).toBeGreaterThan(WINDOW_DAY_TINT[i]!);
      expect(mid[i]).toBeLessThan(1);
    }
    expect(windowTint(-2)).toEqual(windowTint(0));
    expect(windowTint(9)).toEqual(windowTint(1));
  });
});
