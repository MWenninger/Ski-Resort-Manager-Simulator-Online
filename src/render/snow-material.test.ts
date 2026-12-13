// Schneematerial. Auswahl je Qualitätsstufe, Kette der Shader-Zusätze gegen den echten Shader von three, Tausch zur Laufzeit.
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSettings, updateSettings } from '../app/settings';
import { installProfileShader } from '../terrain/ground-render';
import { createQualityMaterial, createSnowMaterial } from './surface-material';
import { SNOW_FADE_END, SNOW_FADE_START, SNOW_NOISE_SIZE, SNOW_SPECS, snowMaterialFor, snowNoiseData, snowNormalGlsl } from './snow-model';

interface Shader {
  vertexShader: string;
  fragmentShader: string;
  uniforms: Record<string, unknown>;
}

const compile = (material: THREE.Material): Shader => {
  const lib = THREE.ShaderLib.standard;
  const shader: Shader = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
  material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return shader;
};

const count = (text: string, part: string): number => text.split(part).length - 1;

afterEach(() => updateSettings({ quality: 'high' }));

describe('Schneematerial: Auswahl', () => {
  it('nur „niedrig“ bleibt bei Lambert, „mittel“ und „hoch“ bekommen das Standard-Material', () => {
    expect(snowMaterialFor('low')).toBe('lambert');
    expect(snowMaterialFor('medium')).toBe('standard');
    expect(snowMaterialFor('high')).toBe('standard');
  });

  it('Werte: dielektrisch, Gelände matter als die gewalzte Piste, Störung dezent', () => {
    expect(SNOW_SPECS.terrain.roughness).toBeGreaterThan(SNOW_SPECS.piste.roughness);
    expect(SNOW_SPECS.piste.bump).toBeLessThan(SNOW_SPECS.terrain.bump);
    expect(SNOW_SPECS.terrain.bump).toBeLessThan(3);
    expect(SNOW_FADE_START).toBeLessThan(SNOW_FADE_END);
    expect(SNOW_FADE_END).toBeLessThanOrEqual(70);
    const piste = createSnowMaterial({ vertexColors: true }, 'piste');
    expect(piste).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(piste.metalness).toBe(0);
    expect(piste.roughness).toBe(SNOW_SPECS.piste.roughness);
    piste.dispose();
  });
});

describe('Schneematerial: Rausch-Textur', () => {
  it('gleicher Inhalt bei jedem Aufruf, gut verteilt, Mittelwert nahe der Mitte', () => {
    const a = snowNoiseData();
    expect(a).toHaveLength(SNOW_NOISE_SIZE * SNOW_NOISE_SIZE * 4);
    expect(snowNoiseData()).toEqual(a);
    const mean = a.reduce((sum, v) => sum + v, 0) / a.length;
    expect(mean).toBeGreaterThan(120);
    expect(mean).toBeLessThan(135);
    expect(new Set(a).size).toBeGreaterThan(240);
  });

  it('das Schneematerial bindet die Textur an den Shader (eine Textur für alle)', () => {
    const one = createSnowMaterial({}, 'terrain');
    const two = createSnowMaterial({}, 'piste');
    const a = compile(one);
    const b = compile(two);
    expect(a.uniforms.uSnowNoise).toBe(b.uniforms.uSnowNoise);
    expect((a.uniforms.uSnowNoise as { value: unknown }).value).toBeInstanceOf(THREE.DataTexture);
    one.dispose();
    two.dispose();
  });
});

describe('Schneematerial: Shader', () => {
  it('Anker in three: normal_fragment_maps und project_vertex im Standard-Shader', () => {
    expect(THREE.ShaderLib.standard.fragmentShader).toContain('#include <normal_fragment_maps>');
    expect(THREE.ShaderLib.standard.fragmentShader).toContain('#include <tonemapping_fragment>');
    expect(THREE.ShaderLib.standard.vertexShader).toContain('#include <project_vertex>');
    expect(THREE.ShaderLib.standard.fragmentShader).toContain('vViewPosition');
  });

  it('Boden: Profil-Shader, Schnee-Normalen und Dunst in dieser Reihenfolge, alles genau einmal', () => {
    const uniform = { value: 0 };
    const material = createSnowMaterial({ vertexColors: true, flatShading: true }, 'terrain', (m) => installProfileShader(m, uniform));
    const shader = compile(material);
    expect(shader.uniforms.uProfile).toBe(uniform);
    expect(shader.vertexShader).toContain('profileColor');
    expect(count(shader.vertexShader, 'varying vec3 vSnowPos;')).toBe(1);
    expect(count(shader.fragmentShader, 'varying vec3 vSnowPos;')).toBe(1);
    expect(shader.vertexShader).toContain('vAtmoRay = ');
    expect(shader.fragmentShader).toContain('vAtmoEdge');
    const maps = shader.fragmentShader.indexOf('#include <normal_fragment_maps>');
    const snow = shader.fragmentShader.indexOf('float snowDist');
    const atmo = shader.fragmentShader.indexOf('atmoColor');
    expect(maps).toBeGreaterThan(-1);
    expect(snow).toBeGreaterThan(maps);
    expect(atmo).toBeGreaterThan(snow);
    expect(material.customProgramCacheKey()).toMatch(/snow-terrain\|atmo-surface$/);
    material.dispose();
  });

  it('Gelände und Piste haben verschiedene Programm-Schlüssel und verschiedene Stärke im Text', () => {
    const terrain = createSnowMaterial({}, 'terrain');
    const piste = createSnowMaterial({}, 'piste');
    expect(terrain.customProgramCacheKey()).not.toBe(piste.customProgramCacheKey());
    expect(snowNormalGlsl('terrain')).not.toBe(snowNormalGlsl('piste'));
    terrain.dispose();
    piste.dispose();
  });

  it('warnt, wenn ein Anker fehlt', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const material = createSnowMaterial({}, 'piste');
    material.onBeforeCompile({ vertexShader: '', fragmentShader: '', uniforms: {} } as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(warn.mock.calls.some((call) => String(call[0]).includes('installSnowNormals'))).toBe(true);
    warn.mockRestore();
    material.dispose();
  });
});

describe('Schneematerial: Tausch zur Laufzeit', () => {
  it('Qualitätswechsel tauscht die Art, meldet den Tausch, gibt das alte frei und meldet sich beim Freigeben ab', () => {
    updateSettings({ quality: 'high' });
    const made: THREE.Material[] = [];
    const quality = createQualityMaterial((kind) => {
      const material = kind === 'standard' ? new THREE.MeshStandardMaterial() : new THREE.MeshLambertMaterial();
      made.push(material);
      return material;
    });
    const first = quality.current;
    expect(first).toBeInstanceOf(THREE.MeshStandardMaterial);
    const swapped: THREE.Material[] = [];
    quality.onSwap((material) => swapped.push(material));
    const disposed = vi.spyOn(first, 'dispose');
    updateSettings({ quality: 'medium' });
    expect(swapped).toHaveLength(0);
    expect(quality.current).toBe(first);
    updateSettings({ quality: 'low' });
    expect(swapped).toEqual([quality.current]);
    expect(quality.current).toBeInstanceOf(THREE.MeshLambertMaterial);
    expect(disposed).toHaveBeenCalledTimes(1);
    quality.dispose();
    updateSettings({ quality: 'high' });
    expect(made).toHaveLength(2);
    expect(swapped).toHaveLength(1);
    expect(getSettings().quality).toBe('high');
  });
});
