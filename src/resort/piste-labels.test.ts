import { describe, expect, it } from 'vitest';
import { labelVisible } from './piste-labels';

describe('Sichtbarkeit der Pisten-Labels', () => {
  it('blendet Labels hinter der Kamera, zu weit weg oder außerhalb des Bildes aus', () => {
    expect(labelVisible(-100, 100, 0, 0)).toBe(true);
    expect(labelVisible(50, 100, 0, 0)).toBe(false);
    expect(labelVisible(-6000, 6000, 0, 0)).toBe(false);
    expect(labelVisible(-100, 100, 1.5, 0)).toBe(false);
    expect(labelVisible(-100, 100, 0, -1.2)).toBe(false);
  });
});
