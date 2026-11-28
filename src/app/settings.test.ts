// Einstellungen: Prüfung gelesener Werte und Qualitätsstufen, rein ohne Browser.
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings, qualityProfile, QUALITIES } from './settings';

describe('Einstellungen', () => {
  it('ungültige oder fehlende Werte fallen auf den Standard zurück', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('x')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ volume: 7, quality: 'ultra', muted: 'ja', shadows: 1 })).toEqual(DEFAULT_SETTINGS);
  });

  it('gültige Werte werden übernommen', () => {
    const parsed = parseSettings({ volume: 0.2, muted: true, click: false, quality: 'low', shadows: false, showFps: true });
    expect(parsed).toEqual({ volume: 0.2, muted: true, click: false, quality: 'low', shadows: false, showFps: true });
  });

  it('höhere Qualität heißt mehr Pixel, größere Schattenkarte und weitere volle Bäume', () => {
    const [low, medium, high] = QUALITIES.map((q) => qualityProfile(q)) as [ReturnType<typeof qualityProfile>, ReturnType<typeof qualityProfile>, ReturnType<typeof qualityProfile>];
    expect(low.pixelRatio).toBeLessThan(medium.pixelRatio);
    expect(medium.pixelRatio).toBeLessThan(high.pixelRatio);
    expect(low.treeNearRange).toBeLessThan(medium.treeNearRange);
    expect(medium.treeNearRange).toBeLessThan(high.treeNearRange);
    expect(low.guestFigureRange).toBeLessThan(high.guestFigureRange);
    expect(low.shadowMapSize).toBeLessThanOrEqual(high.shadowMapSize);
  });
});
