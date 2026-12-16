// Lichtwerte und Schattenkaskaden: rein, über ein kleines Modell des Lambert-Shaders mit Neutral-Tone-Mapping.
import { describe, expect, it } from 'vitest';
import { HEX_ALPINE, HEX_VALLEY } from '../terrain/colors';
import { WEATHER_LOOKS } from '../render/weather-model';
import {
  daylightAt,
  hexToLinear,
  lerpRgb,
  luminance,
  NEAR_CASCADE_DEPTH,
  NEAR_CASCADE_RANGE,
  NEAR_SHADOW_BIAS_METERS,
  NEAR_SHADOW_NORMAL_BIAS,
  nearCascadeFar,
  nearCascadeTexel,
  nearShadowBias,
  snapToLightTexels,
  snowColor,
  sunLowness,
  weatherDaylight,
  type Daylight,
  type Vec3Tuple,
  lightAxes,
} from './lighting-model';
import { TONE_MAPPING_EXPOSURE } from './render-pipeline-plan';

/** Licht vor W1b (Version 2.5.4), als Maßstab für „Gesamthelligkeit etwa wie heute“. */
function previousDaylight(f: number): Daylight {
  const low = sunLowness(f);
  return {
    sunColor: lerpRgb(hexToLinear(0xfff1d8), hexToLinear(0xffc48a), low),
    sunIntensity: 2.5 - 0.5 * low,
    skyColor: hexToLinear(0xe2f0ff),
    groundColor: hexToLinear(0x9aaec4),
    skyIntensity: 1.35 - 0.08 * low,
  };
}

/** Kosinus der Sonne auf ebenem Boden (Sonnenhöhe 17° an den Rändern bis 36° mittags, wie `sunAt`). */
const flatSun = (f: number): number => Math.sin(((17 + 19 * Math.sin(Math.PI * f)) * Math.PI) / 180);
const exposure = TONE_MAPPING_EXPOSURE;
const DAY = [0, 0.25, 0.5, 0.75, 1];

describe('Licht des Tages', () => {
  it('Schnee in der Sonne bleibt mittags etwa so hell wie vor W1b (±10 %) und weiß (Blaustich höchstens 8 % stärker als vorher)', () => {
    for (const albedo of [HEX_VALLEY, HEX_ALPINE]) {
      const now = snowColor(albedo, daylightAt(0.5), flatSun(0.5), true, exposure);
      const before = snowColor(albedo, previousDaylight(0.5), flatSun(0.5), true, exposure);
      expect(luminance(now) / luminance(before)).toBeGreaterThan(0.9);
      expect(luminance(now) / luminance(before)).toBeLessThan(1.1);
      expect(now[2] / now[0]).toBeLessThan(1.08 * (before[2] / before[0]));
    }
  });

  it('Schnee voll zur Sonne brennt nicht aus: kein Kanal über 0,95 nach dem Tone-Mapping', () => {
    for (const f of DAY) {
      for (const albedo of [HEX_VALLEY, HEX_ALPINE]) {
        expect(Math.max(...snowColor(albedo, daylightAt(f), 1, true, exposure))).toBeLessThan(0.95);
      }
    }
  });

  it('Schnee im Schatten ist bläulich (Blau ≥ 1,8 × Rot, linear) und nicht dunkler als vor W1b', () => {
    for (const f of DAY) {
      for (const albedo of [HEX_VALLEY, HEX_ALPINE]) {
        const shade = snowColor(albedo, daylightAt(f), 0, false, exposure);
        const before = snowColor(albedo, previousDaylight(f), 0, false, exposure);
        expect(shade[2]).toBeGreaterThan(1.8 * shade[0]);
        expect(shade[2] / shade[0]).toBeGreaterThan(before[2] / before[0]);
        expect(luminance(shade)).toBeGreaterThan(0.98 * luminance(before));
      }
    }
  });

  it('Sonne leicht gelblich, abends wärmer als morgens, morgens wärmer als mittags; mittags am stärksten', () => {
    const morning = daylightAt(0);
    const noon = daylightAt(0.5);
    const evening = daylightAt(1);
    const warmth = (light: Daylight): number => light.sunColor[2] / light.sunColor[0];
    expect(warmth(noon)).toBeLessThan(1);
    expect(warmth(morning)).toBeLessThan(warmth(noon));
    expect(warmth(evening)).toBeLessThan(warmth(morning));
    expect(noon.sunIntensity).toBeGreaterThan(morning.sunIntensity);
    expect(noon.sunIntensity).toBeGreaterThan(evening.sunIntensity);
  });

  it('Himmelslicht von oben blau, Schneereflexion von unten heller als vor W1b', () => {
    for (const f of DAY) {
      const light = daylightAt(f);
      expect(light.skyColor[2]).toBeGreaterThan(light.skyColor[0] * 1.5);
      expect(luminance(light.groundColor)).toBeGreaterThan(luminance(previousDaylight(f).groundColor));
    }
  });

  it('der Tag ist stetig (kein Sprung mittags beim Wechsel der Randfarbe)', () => {
    const a = daylightAt(0.4999);
    const b = daylightAt(0.5001);
    for (let i = 0; i < 3; i++) expect(Math.abs(a.sunColor[i]! - b.sunColor[i]!)).toBeLessThan(1e-3);
  });
});

describe('nahe Schattenkaskade', () => {
  it('Größe 40–80 m um den Fahrer, Texel unter 6 cm (ferne Karte auf „hoch“: 37 cm)', () => {
    expect(NEAR_CASCADE_RANGE).toBeGreaterThanOrEqual(40);
    expect(NEAR_CASCADE_RANGE).toBeLessThanOrEqual(80);
    expect(nearCascadeTexel()).toBeLessThan(0.06);
  });

  it('Versatz: wenige Zentimeter Tiefe, normalBias unter einem Texel; die Umrechnung trifft die Meter', () => {
    expect(NEAR_SHADOW_BIAS_METERS).toBeLessThan(0.2);
    expect(NEAR_SHADOW_NORMAL_BIAS).toBeLessThan(nearCascadeTexel());
    expect(-nearShadowBias() * (nearCascadeFar() - 1)).toBeCloseTo(NEAR_SHADOW_BIAS_METERS, 6);
  });

  it('die Tiefe reicht für 30 m hohe Werfer bei flacher Sonne (17°) über den ganzen Bodenausschnitt', () => {
    const elevation = (17 * Math.PI) / 180;
    const footprint = NEAR_CASCADE_RANGE / Math.tan(elevation);
    expect(NEAR_CASCADE_DEPTH).toBeGreaterThan(footprint + 30 / Math.sin(elevation));
    expect(nearCascadeFar() - NEAR_CASCADE_DEPTH).toBeGreaterThan(footprint);
  });

  it('Lichtachsen sind orthonormal, z zeigt zur Sonne', () => {
    const toSun: Vec3Tuple = [0.5, 0.6, -0.62];
    const n = Math.hypot(...toSun);
    const dir: Vec3Tuple = [toSun[0] / n, toSun[1] / n, toSun[2] / n];
    const { x, y, z } = lightAxes(dir);
    const dot = (a: Vec3Tuple, b: Vec3Tuple): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    expect(dot(x, x)).toBeCloseTo(1);
    expect(dot(y, y)).toBeCloseTo(1);
    expect(dot(x, y)).toBeCloseTo(0);
    expect(dot(x, z)).toBeCloseTo(0);
    expect(dot(z, dir)).toBeCloseTo(1);
    expect(y[1]).toBeGreaterThan(0);
  });

  it('Einrasten: die Mitte springt im Lichtraum nur um ganze Texel und bleibt nah an der Wunschmitte', () => {
    const dir: Vec3Tuple = [0.55, 0.45, -0.7];
    const n = Math.hypot(...dir);
    const toSun: Vec3Tuple = [dir[0] / n, dir[1] / n, dir[2] / n];
    const axes = lightAxes(toSun);
    const texel = nearCascadeTexel();
    const out: Vec3Tuple = [0, 0, 0];
    for (let i = 0; i < 50; i++) {
      // Fahrer bewegt sich in kleinen, krummen Schritten hangab.
      const center: Vec3Tuple = [-540 + i * 0.37, 1100 - i * 0.21, 300 + i * 0.53];
      snapToLightTexels(center, toSun, texel, out);
      const u = (out[0] * axes.x[0] + out[1] * axes.x[1] + out[2] * axes.x[2]) / texel;
      const v = (out[0] * axes.y[0] + out[1] * axes.y[1] + out[2] * axes.y[2]) / texel;
      expect(Math.abs(u - Math.round(u))).toBeLessThan(1e-4);
      expect(Math.abs(v - Math.round(v))).toBeLessThan(1e-4);
      expect(Math.hypot(out[0] - center[0], out[1] - center[1], out[2] - center[2])).toBeLessThan(texel);
    }
  });
});

describe('Licht unter dem Wetter', () => {
  it('sonnig lässt das Tageslicht unverändert', () => {
    for (const f of [0, 0.5, 1]) expect(weatherDaylight(daylightAt(f), WEATHER_LOOKS.sunny)).toEqual(daylightAt(f));
  });

  it('bewölkt und Schneefall: Schnee bleibt hell (nicht grau), Sonne und Schatten liegen näher beieinander', () => {
    const exposure = TONE_MAPPING_EXPOSURE;
    for (const kind of ['cloudy', 'snow'] as const) {
      for (const f of [0, 0.5]) {
        const light = weatherDaylight(daylightAt(f), WEATHER_LOOKS[kind]);
        const lit = luminance(snowColor(HEX_VALLEY, light, 0.6, true, exposure));
        const shade = luminance(snowColor(HEX_VALLEY, light, 0.6, false, exposure));
        const sunnyLit = luminance(snowColor(HEX_VALLEY, daylightAt(f), 0.6, true, exposure));
        expect(lit).toBeGreaterThan(0.45);
        expect(lit).toBeLessThanOrEqual(sunnyLit);
        expect(lit / shade).toBeLessThan(1.5);
      }
    }
  });
});

