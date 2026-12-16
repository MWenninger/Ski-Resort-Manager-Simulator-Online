// Werte und Shader-Text der Nachbearbeitung (Zeichnung in post-effects.ts, nur im Browser).
import { describe, expect, it } from 'vitest';
import {
  AO_FADE,
  AO_FRAGMENT_SHADER,
  BLOOM_BLUR_FRAGMENT_SHADER,
  BLOOM_BRIGHT_FRAGMENT_SHADER,
  BLOOM_THRESHOLD,
  COMBINE_FRAGMENT_SHADER,
  DEFAULT_POST_EFFECTS_PARAMS,
  MOTION_BLUR_FROM,
  MOTION_BLUR_FULL,
  motionBlurAmount,
  POST_VERTEX_SHADER,
} from './post-effects-model';

describe('Bewegungsunschärfe', () => {
  it('erst ab hohem Tempo, voll ab MOTION_BLUR_FULL, nie über 1', () => {
    expect(motionBlurAmount(0)).toBe(0);
    expect(motionBlurAmount(MOTION_BLUR_FROM)).toBe(0);
    expect(motionBlurAmount((MOTION_BLUR_FROM + MOTION_BLUR_FULL) / 2)).toBeCloseTo(0.5);
    expect(motionBlurAmount(MOTION_BLUR_FULL)).toBe(1);
    expect(motionBlurAmount(100)).toBe(1);
    expect(motionBlurAmount(Number.NaN)).toBe(0);
  });
});

describe('Werte', () => {
  it('Glanz nur über dem Schnee im Schatten und unter der Sonnenscheibe; Verdeckung nur nah', () => {
    expect(BLOOM_THRESHOLD).toBeGreaterThan(0.6);
    expect(BLOOM_THRESHOLD).toBeLessThan(1.5);
    expect(DEFAULT_POST_EFFECTS_PARAMS.bloomStrength).toBeLessThanOrEqual(0.5);
    expect(DEFAULT_POST_EFFECTS_PARAMS.aoStrength).toBeLessThanOrEqual(0.7);
    expect(AO_FADE[1]).toBeLessThanOrEqual(200);
  });
});

describe('GLSL', () => {
  it('vollständige Texte ohne Platzhalter, ohne discard', () => {
    for (const text of [POST_VERTEX_SHADER, AO_FRAGMENT_SHADER, BLOOM_BRIGHT_FRAGMENT_SHADER, BLOOM_BLUR_FRAGMENT_SHADER, COMBINE_FRAGMENT_SHADER]) {
      expect(text).not.toMatch(/undefined|NaN|Infinity|\$\{/);
      expect(text).not.toContain('discard');
      expect(text).toContain('void main()');
    }
  });

  it('Verdeckung liest nur die Tiefe (keine Normalen-Textur, also kein zweiter Szenen-Durchgang); der Himmel bleibt frei', () => {
    expect(AO_FRAGMENT_SHADER).toContain('uniform highp sampler2D tDepth;');
    expect(AO_FRAGMENT_SHADER).not.toContain('tNormal');
    expect(AO_FRAGMENT_SHADER).toContain('if ( depth >= 1.0 )');
  });

  it('Mischen: Schalter als Uniforms, Unschärfe nur über uMotion', () => {
    for (const name of ['uAOOn', 'uBloom', 'uMotion']) expect(COMBINE_FRAGMENT_SHADER).toContain(`uniform float ${name};`);
    expect(COMBINE_FRAGMENT_SHADER).toContain('if ( uMotion > 0.0 )');
  });
});
