// Einstellungen: Prüfung gelesener Werte und Qualitätsstufen, rein ohne Browser.
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, FIRST_PERSON_FOV_DEFAULT, FIRST_PERSON_FOV_MAX, FIRST_PERSON_FOV_MIN, parseSettings, qualityProfile, QUALITIES, RIDER_COLORS, riderColorHex } from './settings';

describe('Einstellungen', () => {
  it('ungültige oder fehlende Werte fallen auf den Standard zurück', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('x')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ volume: 7, quality: 'ultra', muted: 'ja', shadows: 1, riderColor: 'pink' })).toEqual(DEFAULT_SETTINGS);
  });

  it('gültige Werte werden übernommen', () => {
    const parsed = parseSettings({ volume: 0.2, muted: true, click: false, quality: 'low', shadowMode: 'off', showFps: true, riderColor: 'blue' });
    expect(parsed).toEqual({ ...DEFAULT_SETTINGS, volume: 0.2, muted: true, click: false, quality: 'low', shadowMode: 'off', showFps: true, riderColor: 'blue' });
  });

  it('ältere gespeicherte Einstellungen ohne Jackenfarbe laden weiter und bekommen die Standardfarbe', () => {
    const parsed = parseSettings({ volume: 0.3, muted: false, click: true, quality: 'medium', shadows: true, showFps: false });
    expect(parsed.volume).toBe(0.3);
    expect(parsed.quality).toBe('medium');
    expect(parsed.riderColor).toBe(DEFAULT_SETTINGS.riderColor);
  });

  it('Jackenfarbe: fünf feste Farben, Standard ist rot, jede Kennung gilt, jede Farbe hat einen Wert', () => {
    expect(RIDER_COLORS).toHaveLength(5);
    expect(new Set(RIDER_COLORS.map((c) => c.id)).size).toBe(5);
    expect(DEFAULT_SETTINGS.riderColor).toBe('red');
    for (const color of RIDER_COLORS) {
      expect(parseSettings({ riderColor: color.id }).riderColor).toBe(color.id);
      expect(riderColorHex(color.id)).toBe(color.hex);
    }
    expect(new Set(RIDER_COLORS.map((c) => c.hex)).size).toBe(5);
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

  it('Fahrmodus-Effekte nach Stufe: Spur 150/300/600 Plätze, Staub 60/150/400 (niedrig reduziert, nicht aus), Schneefall 0/600/1500', () => {
    const [low, medium, high] = QUALITIES.map((q) => qualityProfile(q)) as [ReturnType<typeof qualityProfile>, ReturnType<typeof qualityProfile>, ReturnType<typeof qualityProfile>];
    expect([low.trailMax, medium.trailMax, high.trailMax]).toEqual([150, 300, 600]);
    expect([low.sprayMax, medium.sprayMax, high.sprayMax]).toEqual([60, 150, 400]);
    expect([low.snowfallCount, medium.snowfallCount, high.snowfallCount]).toEqual([0, 600, 1500]);
    expect(low.sprayMax).toBeGreaterThan(0);
  });
});

describe('Sichtfeld der Ich-Sicht', () => {
  it('Standard 125°, Werte werden auf 105° bis 150° begrenzt und gerundet, Unsinn und der alte Schlüssel fallen auf den Standard', () => {
    expect(parseSettings({}).firstPersonViewAngle).toBe(FIRST_PERSON_FOV_DEFAULT);
    expect(FIRST_PERSON_FOV_DEFAULT).toBe(125);
    expect(FIRST_PERSON_FOV_MIN).toBe(105);
    expect(FIRST_PERSON_FOV_MAX).toBe(150);
    expect(parseSettings({ firstPersonFov: 80 }).firstPersonViewAngle).toBe(FIRST_PERSON_FOV_DEFAULT);
    expect(parseSettings({ firstPersonViewAngle: 200 }).firstPersonViewAngle).toBe(FIRST_PERSON_FOV_MAX);
    expect(parseSettings({ firstPersonViewAngle: 10 }).firstPersonViewAngle).toBe(FIRST_PERSON_FOV_MIN);
    expect(parseSettings({ firstPersonViewAngle: 130.4 }).firstPersonViewAngle).toBe(130);
    expect(parseSettings({ firstPersonViewAngle: 'weit' }).firstPersonViewAngle).toBe(FIRST_PERSON_FOV_DEFAULT);
  });
});

describe('neue Schalter', () => {
  it('Standard: Wetter wechselnd, Umgebungsverdeckung aus, Glanz und Bewegungsunschärfe an', () => {
    expect([DEFAULT_SETTINGS.weather, DEFAULT_SETTINGS.ambientOcclusion, DEFAULT_SETTINGS.bloom, DEFAULT_SETTINGS.motionBlur, DEFAULT_SETTINGS.skyEffects]).toEqual(['changing', false, true, true, true]);
  });

  it('ältere gespeicherte Einstellungen ohne die neuen Felder laden weiter (Standardwerte), gültige Werte werden übernommen', () => {
    const old = parseSettings({ volume: 0.3, quality: 'medium', snowfall: 'thin' });
    expect(old).toEqual({ ...DEFAULT_SETTINGS, volume: 0.3, quality: 'medium', snowfall: 'thin' });
    const set = parseSettings({ weather: 'sunny', ambientOcclusion: true, bloom: false, motionBlur: false, skyEffects: false });
    expect([set.weather, set.ambientOcclusion, set.bloom, set.motionBlur, set.skyEffects]).toEqual(['sunny', true, false, false, false]);
    const bad = parseSettings({ weather: 'regen', ambientOcclusion: 1, bloom: 'ja', motionBlur: null });
    expect([bad.weather, bad.ambientOcclusion, bad.bloom, bad.motionBlur]).toEqual(['changing', false, true, true]);
  });
});
