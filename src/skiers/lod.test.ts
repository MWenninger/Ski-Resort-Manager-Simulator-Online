// Stufenwahl der Gäste nach Abstand zur Kamera (nah, fern, aus).
import { describe, expect, it } from 'vitest';
import { GUEST_FULL_SHARE, guestDetail, guestFullRange } from './lod';
import { QUALITIES, qualityProfile } from '../app/settings';
import { GUEST_HEIGHT_M, GUEST_K_MAX, GUEST_MIN_PX, projectedHeightPx, referenceDistance, scaleByDistance } from '../render/scale-by-distance';

describe('Detailstufe der Gäste', () => {
  it('nah als volle Figur, dahinter einfache Figur, fern als Punkt, ganz fern gar nicht', () => {
    expect(guestDetail(0, 150, 450, 2000)).toBe('full');
    expect(guestDetail(150 * 150, 150, 450, 2000)).toBe('full');
    expect(guestDetail(151 * 151, 150, 450, 2000)).toBe('simple');
    expect(guestDetail(450 * 450, 150, 450, 2000)).toBe('simple');
    expect(guestDetail(451 * 451, 150, 450, 2000)).toBe('dot');
    expect(guestDetail(2000 * 2000, 150, 450, 2000)).toBe('dot');
    expect(guestDetail(2001 * 2001, 150, 450, 2000)).toBe('off');
  });

  it('volle Figur nur im Nahbereich: 90 bis 200 m, sonst bleibt die Dreieckszahl hoch', () => {
    for (const q of QUALITIES) {
      const full = guestFullRange(qualityProfile(q).guestFigureRange);
      expect(full).toBeGreaterThanOrEqual(80);
      expect(full).toBeLessThanOrEqual(200);
      expect(full).toBeLessThan(qualityProfile(q).guestFigureRange);
    }
    expect(guestFullRange(600)).toBeCloseTo(600 * GUEST_FULL_SHARE, 9);
  });

  it('jede Qualitätsstufe hat Figurenradius kleiner als Punktradius, höhere Stufen reichen weiter', () => {
    const profiles = QUALITIES.map((q) => qualityProfile(q));
    for (const p of profiles) expect(p.guestFigureRange).toBeLessThan(p.guestDotRange);
    for (let i = 1; i < profiles.length; i++) {
      expect(profiles[i]!.guestFigureRange).toBeGreaterThan(profiles[i - 1]!.guestFigureRange);
      expect(profiles[i]!.guestDotRange).toBeGreaterThanOrEqual(profiles[i - 1]!.guestDotRange);
    }
  });

  it('mit der Abstandsvergrößerung bleibt jede Figur an der Figurengrenze mindestens ~12 Bildpunkte hoch (900 px, 45°)', () => {
    const d0 = referenceDistance({ heightM: GUEST_HEIGHT_M, viewportHeightPx: 900, fovDeg: 45, minPx: GUEST_MIN_PX });
    for (const q of QUALITIES) {
      const range = qualityProfile(q).guestFigureRange;
      const k = scaleByDistance(range, d0, GUEST_K_MAX);
      expect(projectedHeightPx(GUEST_HEIGHT_M * k, range, 900, 45)).toBeGreaterThanOrEqual(GUEST_MIN_PX - 0.01);
    }
  });
});
