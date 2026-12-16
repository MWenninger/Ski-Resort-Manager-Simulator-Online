import { describe, expect, it } from 'vitest';
import { pinchWheelDelta, PINCH_WHEEL_PIXELS } from './touch-gestures';

describe('Kneifen als Mausrad (iPad)', () => {
  it('auseinander zoomt hinein (negativ), zusammen hinaus, gleich bleibt 0', () => {
    expect(pinchWheelDelta(1, 2)).toBeCloseTo(-Math.LN2 * PINCH_WHEEL_PIXELS, 6);
    expect(pinchWheelDelta(2, 1)).toBeCloseTo(Math.LN2 * PINCH_WHEEL_PIXELS, 6);
    expect(pinchWheelDelta(1.3, 1.3)).toBe(0);
  });

  it('Teilschritte addieren sich zum ganzen Schritt; ungültige Werte geben 0', () => {
    const steps = pinchWheelDelta(1, 1.2) + pinchWheelDelta(1.2, 1.5) + pinchWheelDelta(1.5, 2);
    expect(steps).toBeCloseTo(pinchWheelDelta(1, 2), 9);
    expect(pinchWheelDelta(0, 1)).toBe(0);
    expect(pinchWheelDelta(1, Number.NaN)).toBe(0);
  });
});
