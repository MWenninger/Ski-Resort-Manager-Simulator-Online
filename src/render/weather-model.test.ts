// Wetter je Tag (fest aus Seed und Tag) und G4: Talnebel am Morgen.
import { describe, expect, it } from 'vitest';
import { CLOSE_SECONDS, OPEN_SECONDS } from '../core/day';
import { CLOUD_COVER } from './sky-model';
import {
  CLOUD_SHADOW_SUNNY,
  mixWeatherLook,
  morningFogAmount,
  morningFogStrength,
  stepWeatherLook,
  WEATHER_KINDS,
  WEATHER_LOOKS,
  WEATHER_SHARES,
  weatherForDay,
  weatherLookForDay,
  type WeatherKind,
} from './weather-model';

describe('Wetter je Tag', () => {
  it('ist fest aus Seed und Tag (gleiche Eingabe, gleiches Wetter) und hängt vom Seed ab', () => {
    const a = Array.from({ length: 60 }, (_, i) => weatherForDay(1234, i + 1));
    const b = Array.from({ length: 60 }, (_, i) => weatherForDay(1234, i + 1));
    const c = Array.from({ length: 60 }, (_, i) => weatherForDay(98765, i + 1));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it('der erste Tag ist sonnig; über viele Tage etwa die festgelegten Anteile', () => {
    for (const seed of [1, 2, 3, 0xbeef]) expect(weatherForDay(seed, 1)).toBe('sunny');
    const counts: Record<WeatherKind, number> = { sunny: 0, cloudy: 0, snow: 0 };
    const days = 4000;
    for (let day = 2; day < days + 2; day++) counts[weatherForDay(42, day)] += 1;
    for (const kind of WEATHER_KINDS) expect(counts[kind] / days).toBeCloseTo(WEATHER_SHARES[kind], 1);
    expect(WEATHER_KINDS.reduce((sum, kind) => sum + WEATHER_SHARES[kind], 0)).toBeCloseTo(1);
  });

  it('„immer sonnig“ gibt jeden Tag das sonnige Aussehen', () => {
    for (let day = 1; day < 40; day++) {
      const look = weatherLookForDay(7, day, true);
      expect({ ...look, morningFog: 1 }).toEqual({ ...WEATHER_LOOKS.sunny, morningFog: 1 });
    }
  });

  it('sonnig lässt Licht und Himmel wie vor G5 (Faktoren 1, Wolkendecke wie bisher, kein Dunst, kein Schneefall)', () => {
    const s = WEATHER_LOOKS.sunny;
    expect([s.sun, s.sky, s.gray, s.cloudCover, s.mist, s.snowfall, s.bloom]).toEqual([1, 1, 0, CLOUD_COVER, 0, 0, 1]);
    expect(s.cloudShadow).toBe(CLOUD_SHADOW_SUNNY);
  });

  it('bewölkt und Schneefall: weniger Sonne, mehr Wolken und Dunst, Schneefall nur dann voll; kein Glanz bei Schneefall', () => {
    const { sunny, cloudy, snow } = WEATHER_LOOKS;
    expect(sunny.sun).toBeGreaterThan(cloudy.sun);
    expect(cloudy.sun).toBeGreaterThan(snow.sun);
    expect(snow.cloudCover).toBeGreaterThan(cloudy.cloudCover);
    expect(cloudy.cloudCover).toBeGreaterThan(sunny.cloudCover);
    expect(snow.mist).toBeGreaterThan(cloudy.mist);
    expect(snow.snowfall).toBe(1);
    expect(snow.bloom).toBe(0);
    expect(snow.cloudShadow).toBe(0);
  });

  it('Mischen und Gleiten: das gezeigte Wetter erreicht das Ziel, ohne zu springen', () => {
    const out = { ...WEATHER_LOOKS.sunny };
    mixWeatherLook(WEATHER_LOOKS.sunny, WEATHER_LOOKS.snow, 0.5, out);
    expect(out.sun).toBeCloseTo((WEATHER_LOOKS.sunny.sun + WEATHER_LOOKS.snow.sun) / 2);
    const shown = { ...WEATHER_LOOKS.sunny };
    stepWeatherLook(shown, WEATHER_LOOKS.snow, 1 / 60);
    expect(shown.sun).toBeLessThan(1);
    expect(shown.sun).toBeGreaterThan(0.95);
    for (let i = 0; i < 60 * 20; i++) stepWeatherLook(shown, WEATHER_LOOKS.snow, 1 / 60);
    expect(shown.sun).toBeCloseTo(WEATHER_LOOKS.snow.sun, 4);
    const still = { ...WEATHER_LOOKS.cloudy };
    stepWeatherLook(still, WEATHER_LOOKS.snow, 0);
    expect(still).toEqual(WEATHER_LOOKS.cloudy);
  });
});

describe('Talnebel am Morgen', () => {
  it('8:30 voll, 10:30 aufgelöst, dazwischen abnehmend, nachmittags nichts', () => {
    expect(morningFogAmount(OPEN_SECONDS)).toBe(1);
    expect(morningFogAmount(OPEN_SECONDS - 600)).toBe(1);
    const mid = morningFogAmount(OPEN_SECONDS + 3600);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
    expect(morningFogAmount(OPEN_SECONDS + 2 * 3600)).toBe(0);
    expect(morningFogAmount(CLOSE_SECONDS)).toBe(0);
  });

  it('Stärke je Tag fest und zwischen 0,55 und 1', () => {
    for (let day = 1; day < 100; day++) {
      const s = morningFogStrength(5, day);
      expect(s).toBe(morningFogStrength(5, day));
      expect(s).toBeGreaterThanOrEqual(0.55);
      expect(s).toBeLessThanOrEqual(1);
    }
  });
});
