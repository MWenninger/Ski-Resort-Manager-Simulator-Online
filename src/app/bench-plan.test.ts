import { describe, expect, it } from 'vitest';
import { BENCH_STEPS, biggestGain, formatDiff, formatReport, gainLine, makeResult, median, medianFrameMs } from './bench-plan';

/** Zeitstempel im festen Abstand `dt` (ms), `n` Bilder. */
function stamps(dt: number, n: number, start = 1000): number[] {
  return Array.from({ length: n }, (_, i) => start + i * dt);
}

describe('Leistungstest: Plan und Rechnung', () => {
  it('Reihenfolge fest, erster Schritt ist die Ausgangslage', () => {
    expect(BENCH_STEPS.map((s) => s.id)).toEqual(['base', 'shadow-off', 'shadow-single', 'aa-off', 'snow-off', 'sky-off', 'q-medium', 'q-low', 'all-off']);
    expect(BENCH_STEPS[0]!.patch).toEqual({});
  });

  it('Median gerade und ungerade Anzahl, leer', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 10])).toBe(2.5);
    expect(median([])).toBe(0);
  });

  it('Einschwingzeit zählt nicht und Ausreißer ändern den Median kaum', () => {
    const t = stamps(20, 200);
    t[1] = t[0]! + 400; // Ruckler in der Einschwingzeit
    const { medianMs, frames } = medianFrameMs(t);
    expect(medianMs).toBe(20);
    expect(frames).toBeLessThan(199);
    expect(medianFrameMs([1000]).frames).toBe(0);
  });

  it('Differenz zur Ausgangslage und größter Gewinn ohne Sammelschritte', () => {
    const base = makeResult(BENCH_STEPS[0]!, stamps(30, 120), null);
    expect(base.medianMs).toBe(30);
    expect(base.fps).toBeCloseTo(33.33, 1);
    const shadow = makeResult(BENCH_STEPS[1]!, stamps(20, 160), base.medianMs);
    const aa = makeResult(BENCH_STEPS[3]!, stamps(28, 120), base.medianMs);
    const all = makeResult(BENCH_STEPS[8]!, stamps(8, 400), base.medianMs);
    expect(shadow.diffMs).toBe(-10);
    expect(biggestGain([base, shadow, aa, all])?.step.id).toBe('shadow-off');
    expect(gainLine([base, shadow, aa, all])).toContain('Schatten aus');
    expect(biggestGain([base])).toBeNull();
  });

  it('Formatierung der Differenz und des Berichts', () => {
    expect(formatDiff(-10)).toBe('−10,0');
    expect(formatDiff(2.34)).toBe('+2,3');
    expect(formatDiff(0.01)).toBe('±0,0');
    const base = makeResult(BENCH_STEPS[0]!, stamps(30, 120), null);
    const text = formatReport([base], { quality: 'high', width: 1440, height: 900, pixelRatio: 2 });
    expect(text).toContain('Stufe Hoch, Fenster 1440 × 900, devicePixelRatio 2');
    expect(text).toContain('Ausgangslage: 30,0 ms, 33,3 Bilder/s');
  });
});
