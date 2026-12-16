import { describe, expect, it } from 'vitest';
import {
  PISTE_ATTRIBUTES,
  PISTE_COLOR_GLSL,
  PISTE_DAY,
  PISTE_FRAGMENT_DECLARATION,
  PISTE_NORMAL_GLSL,
  PISTE_STRIDE,
  PISTE_VERTEX_BODY,
  PISTE_VERTEX_DECLARATION,
} from './piste-shader';

describe('Pisten-Shader', () => {
  it('jedes Attribut ist im Vertex-Shader deklariert und wird als Varying weitergereicht', () => {
    for (const [name] of PISTE_ATTRIBUTES) {
      expect(PISTE_VERTEX_DECLARATION).toContain(`attribute vec`);
      expect(PISTE_VERTEX_DECLARATION).toContain(` ${name};`);
      const varying = `v${name[0]!.toUpperCase()}${name.slice(1)}`;
      expect(PISTE_VERTEX_BODY).toContain(`${varying} = ${name};`);
      expect(PISTE_FRAGMENT_DECLARATION).toContain(` ${varying};`);
    }
    expect(PISTE_STRIDE).toBe(3 + 4 + 2 + 3 + 3 + 3);
  });

  it('billig: keine Schleifen, genau ein Abruf der Rauschtextur, Ableitungen vor jeder Verzweigung', () => {
    const glsl = PISTE_COLOR_GLSL + PISTE_NORMAL_GLSL;
    expect(glsl).not.toMatch(/\bfor\s*\(|\bwhile\s*\(/);
    expect(glsl.match(/snowNoise\(/g)?.length).toBe(1);
    expect(glsl.match(/texture2D\(/g)).toBeNull();
    expect(PISTE_COLOR_GLSL).not.toContain('if (');
    expect(PISTE_NORMAL_GLSL).not.toContain('fwidth');
  });

  it('Tageszeit: Uniform wird deklariert und genutzt; Walzrillen, Spuren und Buckel hängen daran', () => {
    expect(PISTE_FRAGMENT_DECLARATION).toContain('uniform float uPisteDay;');
    expect(PISTE_COLOR_GLSL).toContain('uPisteDay');
    expect(PISTE_NORMAL_GLSL).toContain('pisteTrackGate');
    expect(PISTE_NORMAL_GLSL).toContain('pisteBump');
    expect(PISTE_DAY.value).toBe(0);
  });
});
