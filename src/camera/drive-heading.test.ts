// Startrichtung des Werkzeugs „Fahren“: bergab, bei flachem Gelände talwärts (+z).
import { describe, expect, it } from 'vitest';
import { downhillHeading } from './drive-heading';

describe('downhillHeading', () => {
  it('zeigt bergab: fällt das Gelände mit wachsendem z, ist der Winkel π/2', () => {
    expect(downhillHeading({ heightAt: (_x, z) => 500 - 0.3 * z }, 10, 10)).toBeCloseTo(Math.PI / 2, 6);
  });

  it('fällt das Gelände mit wachsendem x, ist der Winkel 0; mit fallendem z (Hang nach −z) −π/2', () => {
    expect(downhillHeading({ heightAt: (x) => 500 - 0.3 * x }, 0, 0)).toBeCloseTo(0, 6);
    expect(downhillHeading({ heightAt: (_x, z) => 500 + 0.3 * z }, 0, 0)).toBeCloseTo(-Math.PI / 2, 6);
  });

  it('zu flaches Gelände: π/2', () => {
    expect(downhillHeading({ heightAt: () => 100 }, 0, 0)).toBe(Math.PI / 2);
    expect(downhillHeading({ heightAt: (x) => 100 - 0.01 * x }, 0, 0)).toBe(Math.PI / 2);
  });
});
