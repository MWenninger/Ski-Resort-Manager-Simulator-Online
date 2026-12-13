import { describe, expect, it } from 'vitest';
import {
  GRAB_RADIUS_MAX,
  GRAB_RADIUS_MIN,
  grabRadiusFor,
  metersPerPixel,
  PICK_RADIUS_MAX,
  PICK_RADIUS_MIN,
  PICK_RADIUS_PIXELS,
  pickRadiusFor,
} from './pick-radius';

describe('Pick-Radien nach Bildschirm', () => {
  it('Meter je Pixel wächst mit dem Abstand und sinkt mit der Bildhöhe', () => {
    expect(metersPerPixel(600, 900, 45)).toBeCloseTo((2 * 600 * Math.tan(Math.PI / 8)) / 900, 9);
    expect(metersPerPixel(1200, 900, 45)).toBeCloseTo(2 * metersPerPixel(600, 900, 45), 9);
    expect(metersPerPixel(600, 1800, 45)).toBeCloseTo(metersPerPixel(600, 900, 45) / 2, 9);
    expect(Number.isFinite(metersPerPixel(600, 0, 45))).toBe(true);
  });

  it('der Pick-Radius folgt 14 Pixeln und bleibt zwischen 4 und 40 m', () => {
    expect(pickRadiusFor(1)).toBe(PICK_RADIUS_PIXELS);
    expect(pickRadiusFor(0.05)).toBe(PICK_RADIUS_MIN);
    expect(pickRadiusFor(100)).toBe(PICK_RADIUS_MAX);
    expect(pickRadiusFor(2)).toBeGreaterThan(pickRadiusFor(1));
  });

  it('nah (30 m Abstand) ist der Radius klein, ganz weit weg (5.600 m) begrenzt', () => {
    expect(pickRadiusFor(metersPerPixel(30, 900, 45))).toBe(PICK_RADIUS_MIN);
    expect(pickRadiusFor(metersPerPixel(5600, 900, 45))).toBe(PICK_RADIUS_MAX);
  });

  it('der Greif-Radius bleibt zwischen 3 und 33 m und ist nie größer als der Pick-Radius', () => {
    expect(grabRadiusFor(0.01)).toBe(GRAB_RADIUS_MIN);
    expect(grabRadiusFor(100)).toBe(GRAB_RADIUS_MAX);
    for (const mpp of [0.05, 0.3, 1, 2, 5, 50]) expect(grabRadiusFor(mpp)).toBeLessThanOrEqual(pickRadiusFor(mpp));
  });
});
