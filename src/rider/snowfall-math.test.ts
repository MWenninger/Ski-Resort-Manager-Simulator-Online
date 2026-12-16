import { describe, expect, it } from 'vitest';
import { qualityProfile, QUALITIES } from '../app/settings';
import {
  advanceSnowfallTime,
  fillSnowfallSeeds,
  SNOWFALL_BOX,
  SNOWFALL_FRAGMENT_ALPHA,
  SNOWFALL_MAX_COUNT,
  SNOWFALL_NEAR_FADE,
  SNOWFALL_TIME_WRAP,
  SNOWFALL_VERTEX_BEGIN,
  SNOWFALL_VERTEX_DECLARATIONS,
  snowfallAlpha,
  snowfallFlakes,
  snowfallRelative,
  wrapAxis,
} from './snowfall-math';

describe('Schneefall: Dichte je Stufe', () => {
  it('niedrig aus, mittel 600, hoch 1500 (Puffer für die höchste Stufe)', () => {
    const counts = QUALITIES.map((q) => qualityProfile(q).snowfallCount);
    expect(counts).toEqual([0, 600, 1500]);
    expect(SNOWFALL_MAX_COUNT).toBe(Math.max(...counts));
  });
});

describe('Schneefall: Samen und Zeit', () => {
  it('Samen liegen in der Einheitsbox, sind deterministisch und nicht alle gleich', () => {
    const a = new Float32Array(300 * 3);
    const ra = new Float32Array(300);
    const b = new Float32Array(300 * 3);
    const rb = new Float32Array(300);
    fillSnowfallSeeds(a, ra, 300);
    fillSnowfallSeeds(b, rb, 300);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(ra)).toEqual(Array.from(rb));
    for (const v of a) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
    expect(new Set(Array.from(a).map((v) => v.toFixed(4))).size).toBeGreaterThan(800);
    expect(new Set(Array.from(ra)).size).toBeGreaterThan(290);
  });

  it('die Zeit läuft vor, bleibt unter dem Umbruch und nimmt keine kaputten Schritte an', () => {
    expect(advanceSnowfallTime(1, 0.5)).toBeCloseTo(1.5, 9);
    expect(advanceSnowfallTime(SNOWFALL_TIME_WRAP - 0.1, 0.25)).toBeCloseTo(0.15, 6);
    expect(advanceSnowfallTime(5, -1)).toBe(5);
    expect(advanceSnowfallTime(5, Number.NaN)).toBe(5);
    expect(advanceSnowfallTime(Number.NaN, 1)).toBe(1);
  });
});

describe('Schneefall: Umbruch um die Kamera (Spiegel des Shaders)', () => {
  const [bx, by, bz] = SNOWFALL_BOX;
  const cam = [100, 40, -30] as const;

  it('wrapAxis liegt immer in [0, size), auch bei negativen Werten', () => {
    for (const v of [-100.5, -1, 0, 0.3, 35.99, 36, 1234.5]) {
      const w = wrapAxis(v, 36);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThan(36);
    }
  });

  it('jede Flocke bleibt für alle Zeiten und Kamerapositionen in der Box um die Kamera', () => {
    for (let i = 0; i < 200; i++) {
      const seeds = [((i * 37) % 100) / 100, ((i * 53) % 100) / 100, ((i * 71) % 100) / 100] as const;
      const rand = ((i * 13) % 100) / 100;
      for (const time of [0, 0.5, 17.3, 1200, 3599]) {
        const rel = snowfallRelative(seeds[0], seeds[1], seeds[2], rand, time, [cam[0] + i, cam[1] - i * 0.2, cam[2] + i * 3]);
        expect(Math.abs(rel[0]!)).toBeLessThanOrEqual(bx / 2 + 1e-6);
        expect(Math.abs(rel[1]!)).toBeLessThanOrEqual(by / 2 + 1e-6);
        expect(Math.abs(rel[2]!)).toBeLessThanOrEqual(bz / 2 + 1e-6);
      }
    }
  });

  it('die Flocken sind in der Welt verankert: fährt die Kamera, wandern sie entgegengesetzt (nicht mit der Kamera)', () => {
    const a = snowfallRelative(0.5, 0.5, 0.5, 0.5, 10, [0, 0, 0]);
    const b = snowfallRelative(0.5, 0.5, 0.5, 0.5, 10, [3, 0, 0]);
    // Eine Flocke in der Mitte der Box wandert um −3 in x, solange sie nicht am Rand umbricht.
    expect(wrapAxis(a[0]! - b[0]! + bx / 2, bx) - bx / 2).toBeCloseTo(3, 4);
    expect(b[1]).toBeCloseTo(a[1]!, 6);
    expect(b[2]).toBeCloseTo(a[2]!, 6);
  });

  it('fällt nach unten und driftet mit dem Wind', () => {
    const a = snowfallRelative(0.2, 0.9, 0.5, 0.5, 0, [0, 0, 0]);
    const b = snowfallRelative(0.2, 0.9, 0.5, 0.5, 1, [0, 0, 0]);
    expect(b[1]).toBeLessThan(a[1]!);
    expect(b[0]).toBeGreaterThan(a[0]!);
  });

  it('Deckkraft: am Boxrand und direkt an der Kamera 0, dazwischen 1', () => {
    expect(snowfallAlpha([0, 0, 0])).toBe(0);
    expect(snowfallAlpha([SNOWFALL_NEAR_FADE[1], 0, 0])).toBe(1);
    expect(snowfallAlpha([bx / 2, 0, 0])).toBe(0);
    expect(snowfallAlpha([0, -by / 2, 0])).toBe(0);
    expect(snowfallAlpha([5, 2, -5])).toBe(1);
    const mid = snowfallAlpha([0.85 * (bx / 2), 0, 0]);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });
});

describe('Schneefall: Shader-Text', () => {
  it('enthält Attribut, Zeit-Uniform, Umbruch um cameraPosition und das Ausblenden', () => {
    expect(SNOWFALL_VERTEX_DECLARATIONS).toContain('attribute float aSnowRand');
    expect(SNOWFALL_VERTEX_DECLARATIONS).toContain('uniform float uSnowTime');
    expect(SNOWFALL_VERTEX_DECLARATIONS).toContain(`vec3( ${bx_}.0, ${by_}.0, ${bz_}.0 )`);
    expect(SNOWFALL_VERTEX_BEGIN).toContain('mod(');
    expect(SNOWFALL_VERTEX_BEGIN).toContain('cameraPosition');
    expect(SNOWFALL_VERTEX_BEGIN).toContain('vec3 transformed');
    expect(SNOWFALL_VERTEX_BEGIN).toContain('vSnowAlpha');
    expect(SNOWFALL_FRAGMENT_ALPHA).toContain('vSnowAlpha');
  });
});

const [bx_, by_, bz_] = SNOWFALL_BOX;

describe('Schneefall nach Wetter', () => {
  it('Anteil des Wetters an der Höchstzahl, ganze Flocken, nie über dem Puffer', () => {
    expect(snowfallFlakes(1500, 0)).toBe(0);
    expect(snowfallFlakes(1500, 1)).toBe(1500);
    expect(snowfallFlakes(600, 0.25)).toBe(150);
    expect(snowfallFlakes(1500, 2)).toBe(1500);
    expect(snowfallFlakes(99999, 1)).toBe(SNOWFALL_MAX_COUNT);
    expect(snowfallFlakes(1500, Number.NaN)).toBe(0);
  });
});
