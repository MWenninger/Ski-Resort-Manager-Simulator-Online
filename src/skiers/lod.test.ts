// Stufenwahl der Gäste nach Abstand zur Kamera (nah, fern, aus).
import { describe, expect, it } from 'vitest';
import { guestDetail } from './lod';
import { QUALITIES, qualityProfile } from '../app/settings';

describe('Detailstufe der Gäste', () => {
  it('nah als Figur, fern als Punkt, ganz fern gar nicht', () => {
    expect(guestDetail(0, 450, 2000)).toBe('figure');
    expect(guestDetail(449 * 449, 450, 2000)).toBe('figure');
    expect(guestDetail(450 * 450, 450, 2000)).toBe('figure');
    expect(guestDetail(451 * 451, 450, 2000)).toBe('dot');
    expect(guestDetail(2000 * 2000, 450, 2000)).toBe('dot');
    expect(guestDetail(2001 * 2001, 450, 2000)).toBe('off');
  });

  it('jede Qualitätsstufe hat Figurenradius kleiner als Punktradius, höhere Stufen reichen weiter', () => {
    const profiles = QUALITIES.map((q) => qualityProfile(q));
    for (const p of profiles) expect(p.guestFigureRange).toBeLessThan(p.guestDotRange);
    for (let i = 1; i < profiles.length; i++) {
      expect(profiles[i]!.guestFigureRange).toBeGreaterThan(profiles[i - 1]!.guestFigureRange);
      expect(profiles[i]!.guestDotRange).toBeGreaterThanOrEqual(profiles[i - 1]!.guestDotRange);
    }
  });
});
