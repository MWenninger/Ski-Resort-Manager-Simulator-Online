import { describe, expect, it } from 'vitest';
import { isTablet, isTouchOnlyDevice } from './device-check';

describe('Erkennung von Touch-Geräten', () => {
  it('Handy und Tablet ohne Maus werden erkannt', () => {
    expect(isTouchOnlyDevice({ coarsePrimary: true, anyFine: false, mobileUserAgent: true })).toBe(true);
    expect(isTouchOnlyDevice({ coarsePrimary: true, anyFine: false, mobileUserAgent: false })).toBe(true);
    expect(isTouchOnlyDevice({ coarsePrimary: false, anyFine: false, mobileUserAgent: true })).toBe(true);
  });

  it('Rechner und Geräte mit Maus oder Trackpad bleiben erlaubt', () => {
    expect(isTouchOnlyDevice({ coarsePrimary: false, anyFine: true, mobileUserAgent: false })).toBe(false);
    // Laptop mit Touchscreen oder Tablet mit Trackpad/Maus
    expect(isTouchOnlyDevice({ coarsePrimary: true, anyFine: true, mobileUserAgent: false })).toBe(false);
    expect(isTouchOnlyDevice({ coarsePrimary: true, anyFine: true, mobileUserAgent: true })).toBe(false);
  });

  it('Tablet: iPad (meldet sich als Mac, aber mit Berührungspunkten) ja, Mac und Handy nein', () => {
    const base = { coarsePrimary: false, anyFine: true, mobileUserAgent: false };
    expect(isTablet({ ...base, appleUserAgent: true, touchPoints: 5 })).toBe(true);
    expect(isTablet({ ...base, appleUserAgent: true, touchPoints: 0 })).toBe(false);
    expect(isTablet({ ...base, appleUserAgent: false, touchPoints: 10 })).toBe(false);
    expect(isTablet({ coarsePrimary: true, anyFine: false, mobileUserAgent: true })).toBe(false);
    expect(isTablet({ coarsePrimary: true, anyFine: false, mobileUserAgent: false })).toBe(true);
  });
});
