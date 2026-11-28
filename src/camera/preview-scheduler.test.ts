import { describe, expect, it } from 'vitest';
import { PREVIEW_REFRESH, PreviewScheduler } from './preview-scheduler';
import { PREVIEW_FREE_MS, PREVIEW_MAX_DELAY, previewDelay } from './preview-throttle';

describe('Zeitplanung der Bau-Vorschau', () => {
  it('rechnet im ersten Bild sofort (veraltet, keine Wartezeit)', () => {
    const scheduler = new PreviewScheduler(0);
    expect(scheduler.advance(0.016, 0)).toBe(true);
  });

  it('rechnet nach einer Berechnung erst wieder bei Änderung oder nach dem Auffrischen', () => {
    const scheduler = new PreviewScheduler(0);
    scheduler.advance(0.016, 0);
    scheduler.computed(1, 0);
    expect(scheduler.advance(0.016, 0)).toBe(false);
    scheduler.markDirty();
    expect(scheduler.advance(0.016, 0)).toBe(true);
    scheduler.computed(1, 0);
    // unverändert: erst nach PREVIEW_REFRESH wieder
    expect(scheduler.advance(PREVIEW_REFRESH - 0.01, 0)).toBe(false);
    expect(scheduler.advance(0.02, 0)).toBe(true);
  });

  it('teure Vorschau wartet nach einer Mausbewegung die gedrosselte Zeit ab', () => {
    const scheduler = new PreviewScheduler(0);
    scheduler.advance(0.016, 0);
    const costMs = PREVIEW_FREE_MS + 9;
    scheduler.computed(costMs, 0);
    const wait = previewDelay(costMs);
    expect(wait).toBeGreaterThan(0);
    scheduler.markDirty();
    expect(scheduler.advance(wait / 2, 0)).toBe(false);
    expect(scheduler.advance(wait / 2 + 0.001, 0)).toBe(true);
  });

  it('die Wartezeit ist nach oben begrenzt', () => {
    const scheduler = new PreviewScheduler(0);
    scheduler.computed(10_000, 0);
    scheduler.markDirty();
    expect(scheduler.advance(PREVIEW_MAX_DELAY + 0.001, 0)).toBe(true);
  });

  it('ein ausgeführtes Kommando erzwingt die Neuberechnung ohne Wartezeit', () => {
    const scheduler = new PreviewScheduler(3);
    scheduler.computed(1000, 3);
    expect(scheduler.advance(0.001, 3)).toBe(false);
    expect(scheduler.advance(0.001, 4)).toBe(true);
    scheduler.computed(1, 4);
    expect(scheduler.advance(0.001, 4)).toBe(false);
  });
});
