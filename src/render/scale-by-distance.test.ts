// Abstandsabhängige Vergrößerung (Plan Maßstab): Beispielzahlen aus dem Katalog (900 px Bildhöhe, fov 45°, 12 px Mindesthöhe).
import { describe, expect, it } from 'vitest';
import {
  GUEST_HEIGHT_M,
  GUEST_K_MAX,
  GUEST_MIN_PX,
  projectedHeightPx,
  referenceDistance,
  referenceDistanceFromProjection,
  scaleByDistance,
} from './scale-by-distance';

const VH = 900;
const FOV = 45;
const D0 = referenceDistance({ heightM: GUEST_HEIGHT_M, viewportHeightPx: VH, fovDeg: FOV, minPx: GUEST_MIN_PX });

describe('Bildhöhe einer echten Figur', () => {
  it('Katalogwerte: 60 m ≈ 33 px, 300 m ≈ 6,5 px, 600 m ≈ 3,3 px, 2500 m ≈ 0,8 px', () => {
    expect(projectedHeightPx(1.8, 60, VH, FOV)).toBeCloseTo(32.6, 0);
    expect(projectedHeightPx(1.8, 300, VH, FOV)).toBeCloseTo(6.5, 1);
    expect(projectedHeightPx(1.8, 600, VH, FOV)).toBeCloseTo(3.3, 1);
    expect(projectedHeightPx(1.8, 2500, VH, FOV)).toBeCloseTo(0.8, 1);
  });
});

describe('Referenzabstand d0', () => {
  it('rund 163 m für 1,8 m, 900 px, 45°, 12 px', () => {
    expect(D0).toBeCloseTo(163, 0);
  });

  it('bei d0 ist die Figur genau minPx hoch', () => {
    expect(projectedHeightPx(GUEST_HEIGHT_M, D0, VH, FOV)).toBeCloseTo(GUEST_MIN_PX, 9);
  });

  it('Projektionsfaktor (elements[5] = 1 / tan(fov/2)) ergibt denselben Wert wie der Winkel', () => {
    const e5 = 1 / Math.tan((FOV * Math.PI) / 360);
    expect(referenceDistanceFromProjection(GUEST_HEIGHT_M, VH, e5, GUEST_MIN_PX)).toBeCloseTo(D0, 9);
  });

  it('wächst mit der Bildhöhe und mit der Mindesthöhe, schrumpft mit größerem Winkel', () => {
    const base = { heightM: 1.8, viewportHeightPx: 900, fovDeg: 45, minPx: 12 };
    expect(referenceDistance({ ...base, viewportHeightPx: 1800 })).toBeCloseTo(2 * D0, 9);
    expect(referenceDistance({ ...base, minPx: 6 })).toBeCloseTo(2 * D0, 9);
    expect(referenceDistance({ ...base, fovDeg: 90 })).toBeLessThan(D0);
  });
});

describe('k(d) = clamp(d / d0, 1, kMax)', () => {
  it('nah (bis d0) unverändert 1', () => {
    expect(scaleByDistance(0, D0, GUEST_K_MAX)).toBe(1);
    expect(scaleByDistance(60, D0, GUEST_K_MAX)).toBe(1);
    expect(scaleByDistance(D0, D0, GUEST_K_MAX)).toBe(1);
  });

  it('dahinter linear mit dem Abstand', () => {
    expect(scaleByDistance(2 * D0, D0, GUEST_K_MAX)).toBeCloseTo(2, 9);
    expect(scaleByDistance(600, D0, GUEST_K_MAX)).toBeCloseTo(600 / D0, 9);
  });

  it('bei 600 m ist die vergrößerte Figur wieder ≈ 12 px hoch (gedeckelt durch kMax)', () => {
    const k = scaleByDistance(600, D0, GUEST_K_MAX);
    expect(k).toBeLessThan(GUEST_K_MAX);
    expect(projectedHeightPx(1.8 * k, 600, VH, FOV)).toBeCloseTo(GUEST_MIN_PX, 6);
  });

  it('ab kMax · d0 gedeckelt', () => {
    expect(scaleByDistance(10 * D0, D0, GUEST_K_MAX)).toBe(GUEST_K_MAX);
    expect(scaleByDistance(1e6, D0, GUEST_K_MAX)).toBe(GUEST_K_MAX);
  });

  it('ungültiges d0 oder kMax < 1 ergibt 1', () => {
    expect(scaleByDistance(500, 0, GUEST_K_MAX)).toBe(1);
    expect(scaleByDistance(500, NaN, GUEST_K_MAX)).toBe(1);
    expect(scaleByDistance(500, D0, 0.5)).toBe(1);
  });
});
