import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createBillboardMaterial } from './billboard';
import {
  createTreeFadeUniform,
  ditherKeeps,
  ditherNoise,
  installTreeFade,
  lodRanges,
  setTreeFadeRange,
  TREE_FADE_BAND,
  treeFadeAmount,
  TREE_FADE_BAND_INNER,
  treeLodLayer,
} from './tree-fade';

describe('Übergang zwischen 3D-Baum und Bildtafel', () => {
  it('Anteil: 0 in der Nahzone, 1 hinter dem Band, dazwischen stetig steigend', () => {
    expect(treeFadeAmount(0, 700)).toBe(0);
    expect(treeFadeAmount(700, 700)).toBe(0);
    expect(treeFadeAmount(700 + TREE_FADE_BAND, 700)).toBe(1);
    expect(treeFadeAmount(5000, 700)).toBe(1);
    expect(treeFadeAmount(700 + TREE_FADE_BAND / 2, 700)).toBeCloseTo(0.5);
    let last = -1;
    for (let d = 690; d <= 870; d += 5) {
      const v = treeFadeAmount(d, 700);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
  });

  it('Rauschen liegt in [0, 1) und streut gleichmäßig', () => {
    let sum = 0;
    const n = 64 * 64;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const v = ditherNoise(x + 0.5, y + 0.5);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
        sum += v;
      }
    }
    expect(sum / n).toBeGreaterThan(0.45);
    expect(sum / n).toBeLessThan(0.55);
  });

  it('gegenläufig: je Pixel zeichnet genau eines von Modell und Bildtafel', () => {
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 40; x++) {
        const noise = ditherNoise(x + 0.5, y + 0.5);
        for (let f = 0; f <= 1; f += 0.05) expect(ditherKeeps('model', f, noise)).not.toBe(ditherKeeps('billboard', f, noise));
      }
    }
  });

  it('Deckung folgt dem Anteil: Bildtafel-Pixel ungefähr in Höhe des Anteils, an den Rändern ganz oder gar nicht', () => {
    const share = (role: 'model' | 'billboard', fade: number): number => {
      let kept = 0;
      for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (ditherKeeps(role, fade, ditherNoise(x + 0.5, y + 0.5))) kept++;
      return kept / (64 * 64);
    };
    expect(share('billboard', 0)).toBe(0);
    expect(share('model', 0)).toBe(1);
    expect(share('billboard', 1)).toBe(1);
    expect(share('model', 1)).toBe(0);
    expect(share('billboard', 0.3)).toBeGreaterThan(0.25);
    expect(share('billboard', 0.3)).toBeLessThan(0.35);
  });

  it('Verteilung: Modelle bis Bandende, Bildtafeln ab Nahzone, beide mit Reserve für die Kamerabewegung', () => {
    const r = lodRanges(700, 150, 40);
    expect(Math.sqrt(r.modelMaxSquared)).toBeCloseTo(890);
    expect(Math.sqrt(r.billboardMinSquared)).toBeCloseTo(660);
    // Im Band liegt jeder Baum in beiden Mengen.
    for (const d of [700, 800, 849]) {
      expect(d * d < r.modelMaxSquared).toBe(true);
      expect(d * d >= r.billboardMinSquared).toBe(true);
    }
    // Sehr nah nur Modell, sehr fern nur Bildtafel.
    expect(100 * 100 >= r.billboardMinSquared).toBe(false);
    expect(2000 * 2000 < r.modelMaxSquared).toBe(false);
    expect(Math.sqrt(lodRanges(10, 150, 40).billboardMinSquared)).toBe(0);
  });

  it('Uniform folgt der Nahzone', () => {
    const uniform = createTreeFadeUniform(700);
    expect(uniform.value.toArray()).toEqual([700, 700 + TREE_FADE_BAND]);
    setTreeFadeRange(uniform, 1300);
    expect(uniform.value.toArray()).toEqual([1300, 1300 + TREE_FADE_BAND]);
  });

  it('Shader: Modell verwirft bei Anteil über dem Rauschen, Bildtafel umgekehrt; Schlüssel unterscheiden sich', () => {
    const uniform = createTreeFadeUniform(700);
    const run = (role: 'model' | 'billboard'): { material: THREE.Material; vertex: string; fragment: string } => {
      const material = role === 'model' ? new THREE.MeshLambertMaterial() : createBillboardMaterial(new THREE.DataTexture(new Uint8Array(4), 1, 1));
      installTreeFade(material, uniform, role);
      const shader = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
      material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
      expect(shader.uniforms.uTreeFade).toBe(uniform);
      return { material, vertex: shader.vertexShader, fragment: shader.fragmentShader };
    };
    const model = run('model');
    const billboard = run('billboard');
    expect(model.fragment).toContain('if ( vTreeFade > tfNoise ) discard;');
    expect(billboard.fragment).toContain('if ( vTreeFade <= tfNoise ) discard;');
    expect(model.vertex).toContain('instanceMatrix[ 3 ]');
    expect(billboard.vertex).toContain('bbCenter');
    expect(model.material.customProgramCacheKey()).not.toBe(billboard.material.customProgramCacheKey());
  });

  it('drei Stufen: je Pixel genau eine, gemäß den Anteilen innen und außen', () => {
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 40; x++) {
        const noise = ditherNoise(x + 0.5, y + 0.5);
        for (let inner = 0; inner <= 1; inner += 0.1) {
          for (let outer = 0; outer <= inner + 1e-9; outer += 0.1) {
            const layer = treeLodLayer(inner, outer, noise);
            // Voll und Bildtafel stimmen mit den Zwei-Stufen-Regeln überein, Mittel ist der Rest.
            expect(layer === 'full').toBe(ditherKeeps('model', inner, noise));
            expect(layer === 'billboard').toBe(ditherKeeps('billboard', outer, noise));
            expect(['full', 'mid', 'billboard']).toContain(layer);
          }
        }
      }
    }
    let mid = 0;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (treeLodLayer(0.8, 0.2, ditherNoise(x + 0.5, y + 0.5)) === 'mid') mid++;
    expect(mid / (64 * 64)).toBeGreaterThan(0.55);
    expect(mid / (64 * 64)).toBeLessThan(0.65);
  });

  it('Shader der Mittelstufe: verwirft über dem inneren oder unter dem äußeren Anteil, braucht das innere Band', () => {
    const outer = createTreeFadeUniform(500);
    const inner = createTreeFadeUniform(300, TREE_FADE_BAND_INNER);
    expect(inner.value.toArray()).toEqual([300, 300 + TREE_FADE_BAND_INNER]);
    const material = new THREE.MeshLambertMaterial();
    expect(() => installTreeFade(material, outer, 'mid')).toThrow();
    installTreeFade(material, outer, 'mid', inner);
    const shader = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(shader.uniforms.uTreeFade).toBe(outer);
    expect(shader.uniforms.uTreeFadeIn).toBe(inner);
    expect(shader.fragmentShader).toContain('if ( vTreeFadeIn <= tfNoise || vTreeFade > tfNoise ) discard;');
    expect(shader.vertexShader).toContain('vTreeFadeIn');
    const keys = new Set(['model', 'mid', 'billboard'].map((role) => {
      const m = new THREE.MeshLambertMaterial();
      installTreeFade(m, outer, role as 'model' | 'mid' | 'billboard', inner);
      return m.customProgramCacheKey();
    }));
    expect(keys.size).toBe(3);
  });
});
