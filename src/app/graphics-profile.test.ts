// Effektives Grafikprofil: Stufe plus Einzelschalter.
import { describe, expect, it } from 'vitest';
import { effectiveGraphics, shadowModeFor, SNOWFALL_COUNTS, snowfallCountFor } from './graphics-profile';
import { DEFAULT_SETTINGS, parseSettings, qualityProfile, QUALITIES } from './settings';

describe('Grafikschalter', () => {
  it('Standard „automatisch“ ergibt je Stufe genau das Stufenprofil', () => {
    for (const quality of QUALITIES) {
      const g = effectiveGraphics({ ...DEFAULT_SETTINGS, quality });
      expect(g.profile).toBe(qualityProfile(quality));
      expect(g.shadows).toBe(shadowModeFor(quality));
    }
    expect(effectiveGraphics({ ...DEFAULT_SETTINGS, quality: 'low' }).antiAlias).toBe('none');
    expect(effectiveGraphics({ ...DEFAULT_SETTINGS, quality: 'medium' }).antiAlias).toBe('fxaa');
    expect(effectiveGraphics({ ...DEFAULT_SETTINGS, quality: 'high' }).antiAlias).toBe('smaa');
    expect(effectiveGraphics({ ...DEFAULT_SETTINGS, quality: 'high' }).shadows).toBe('cascade');
    expect(effectiveGraphics({ ...DEFAULT_SETTINGS, quality: 'low' }).shadows).toBe('single');
  });

  it('Überschreibungen gelten unabhängig von der Stufe und unabhängig voneinander', () => {
    const g = effectiveGraphics({ quality: 'low', shadowMode: 'cascade', antiAlias: 'smaa', snowfall: 'dense' });
    expect(g.shadows).toBe('cascade');
    expect(g.antiAlias).toBe('smaa');
    expect(g.profile.snowfallCount).toBe(SNOWFALL_COUNTS.dense);
    expect(g.profile.treeNearRange).toBe(qualityProfile('low').treeNearRange);
    const h = effectiveGraphics({ quality: 'high', shadowMode: 'off', antiAlias: 'none', snowfall: 'off' });
    expect([h.shadows, h.antiAlias, h.profile.snowfallCount]).toEqual(['off', 'none', 0]);
    expect(effectiveGraphics({ quality: 'high', snowfall: 'thin' }).profile.snowfallCount).toBe(600);
  });

  it('Schneefall: automatisch folgt der Stufe', () => {
    expect(QUALITIES.map((q) => snowfallCountFor(q, 'auto'))).toEqual([0, 600, 1500]);
  });

  it('Speichern abwärtskompatibel: fehlende Felder sind automatisch, Ungültiges ebenso', () => {
    const old = parseSettings({ volume: 0.5, quality: 'medium', shadows: true });
    expect([old.shadowMode, old.antiAlias, old.snowfall]).toEqual(['auto', 'auto', 'auto']);
    expect(parseSettings({ shadows: false }).shadowMode).toBe('off');
    expect(parseSettings({ shadows: false, shadowMode: 'single' }).shadowMode).toBe('single');
    const bad = parseSettings({ shadowMode: 'x', antiAlias: 3, snowfall: 'viel' });
    expect([bad.shadowMode, bad.antiAlias, bad.snowfall]).toEqual(['auto', 'auto', 'auto']);
    const ok = parseSettings({ shadowMode: 'cascade', antiAlias: 'fxaa', snowfall: 'thin' });
    expect([ok.shadowMode, ok.antiAlias, ok.snowfall]).toEqual(['cascade', 'fxaa', 'thin']);
  });
});
