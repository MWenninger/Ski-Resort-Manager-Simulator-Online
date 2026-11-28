// reine Teile des Label-Gerüsts (label-layout.ts): Sichtbarkeit, Pixelrundung, Vorrang der Hotels.
import { describe, expect, it } from 'vitest';
import { LABEL_PRIORITY, labelVisible, MAX_LABEL_DISTANCE, ndcToPixels } from './label-layout';

describe('Label-Gerüst (rein)', () => {
  it('Sichtbarkeit: vor der Kamera, in Reichweite, im Bild mit 5 % Rand', () => {
    expect(labelVisible(-10, 100, 1.05, -1.05)).toBe(true);
    expect(labelVisible(10, 100, 0, 0)).toBe(false);
    expect(labelVisible(-10, MAX_LABEL_DISTANCE + 1, 0, 0)).toBe(false);
    expect(labelVisible(-10, 1e9, 0, 0, Infinity)).toBe(true);
    expect(labelVisible(-10, 100, 1.06, 0)).toBe(false);
  });

  it('Normierte Koordinaten werden auf ganze Pixel gerundet (y nach unten)', () => {
    expect(ndcToPixels(0, 0, 800, 600)).toEqual({ x: 400, y: 300 });
    expect(ndcToPixels(-1, 1, 800, 600)).toEqual({ x: 0, y: 0 });
    expect(ndcToPixels(1, -1, 800, 600)).toEqual({ x: 800, y: 600 });
    expect(ndcToPixels(0.3333, 0, 100, 100).x).toBe(67);
  });

  it('Hotels liegen knapp unter dem Parkplatz und über den Liften', () => {
    expect(LABEL_PRIORITY.hotel).toBe(LABEL_PRIORITY.parking - 1);
    expect(LABEL_PRIORITY.hotel).toBeGreaterThan(LABEL_PRIORITY.lift + 2);
  });
});
