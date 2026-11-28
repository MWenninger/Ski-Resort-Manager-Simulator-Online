import { describe, expect, it } from 'vitest';
import { PREVIEW_COST_FACTOR, PREVIEW_FREE_MS, PREVIEW_MAX_DELAY, previewDelay } from './preview-throttle';

describe('Drosselung der Bau-Vorschau', () => {
  it('billige Vorschau wird nie gedrosselt', () => {
    expect(previewDelay(0)).toBe(0);
    expect(previewDelay(PREVIEW_FREE_MS)).toBe(0);
    expect(previewDelay(Number.NaN)).toBe(0);
  });

  it('die Wartezeit wächst mit den Kosten und ist nach oben begrenzt', () => {
    expect(previewDelay(PREVIEW_FREE_MS + 5)).toBeCloseTo((5 * PREVIEW_COST_FACTOR) / 1000, 9);
    expect(previewDelay(9)).toBeGreaterThan(previewDelay(6));
    expect(previewDelay(1000)).toBe(PREVIEW_MAX_DELAY);
  });

  it('eine 2-km-Gondel (rund 9 ms) belastet das Bild höchstens zu etwa einem Achtel', () => {
    const cost = 9;
    const delayMs = previewDelay(cost) * 1000;
    expect(cost / (cost + delayMs)).toBeLessThan(0.2);
  });
});
