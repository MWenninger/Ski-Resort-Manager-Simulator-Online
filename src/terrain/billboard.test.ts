import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BILLBOARD_BOTTOM,
  BILLBOARD_HALF_WIDTH,
  BILLBOARD_TOP,
  createBillboardGeometry,
  FIR_TEXTURE_HEIGHT,
  FIR_TEXTURE_WIDTH,
  firTexturePixels,
  createBillboardMaterial,
  BILLBOARD_NORMAL_LENGTH,
} from './billboard';
import { createTreeFadeUniform } from './tree-fade';

describe('Bildtafel der fernen Bäume', () => {
  const w = FIR_TEXTURE_WIDTH;
  const h = FIR_TEXTURE_HEIGHT;
  const pixels = firTexturePixels();
  const alpha = (col: number, row: number): number => pixels[(row * w + col) * 4 + 3]!;
  /** Anzahl deckender Pixel in einer Zeile (0 = unten). */
  const widthAt = (row: number): number => {
    let n = 0;
    for (let col = 0; col < w; col++) if (alpha(col, row) === 255) n++;
    return n;
  };

  it('Pixelfeld hat die erwartete Größe, alpha ist nur 0 oder 255', () => {
    expect(pixels.length).toBe(w * h * 4);
    for (let i = 3; i < pixels.length; i += 4) expect([0, 255]).toContain(pixels[i]);
  });

  it('Silhouette: unten breit, nach oben schmaler, Ecken leer, Mitte unten gefüllt', () => {
    expect(alpha(0, 0)).toBe(0);
    expect(alpha(w - 1, 0)).toBe(0);
    expect(alpha(0, h - 1)).toBe(0);
    expect(alpha(w - 1, h - 1)).toBe(0);
    expect(alpha(w / 2, 1)).toBe(255);
    // Breite je Etage: im unteren Kegel breiter als im mittleren, dort breiter als im oberen.
    const rowOf = (y: number): number => Math.floor(((y - BILLBOARD_BOTTOM) / (BILLBOARD_TOP - BILLBOARD_BOTTOM)) * h);
    expect(widthAt(rowOf(2.5))).toBeGreaterThan(widthAt(rowOf(6.5)));
    expect(widthAt(rowOf(6.5))).toBeGreaterThan(widthAt(rowOf(10)));
    expect(widthAt(rowOf(10))).toBeGreaterThan(widthAt(rowOf(14)));
    // Größte Breite passt zu den Maßen des Vierecks (Radius 4,6 von 4,7 halber Breite).
    expect(widthAt(rowOf(2.1)) / w).toBeGreaterThan((4.6 / BILLBOARD_HALF_WIDTH) * 0.8);
  });

  it('Silhouette ist symmetrisch zur Mitte', () => {
    for (let row = 0; row < h; row += 7) {
      for (let col = 0; col < w / 2; col++) expect(alpha(col, row)).toBe(alpha(w - 1 - col, row));
    }
  });

  it('Spitze ist fast weiß, unten dunkles Grün', () => {
    const top = (h - 1 - 1) * w + w / 2;
    expect(alpha(w / 2, h - 2)).toBe(255);
    expect(pixels[top * 4]!).toBeGreaterThan(200);
    const base = (2 * w + w / 2) * 4;
    expect(pixels[base + 1]!).toBeGreaterThan(pixels[base]!); // grün vor rot
    expect(pixels[base]!).toBeLessThan(200);
  });

  it('Viereck: zwei Dreiecke, Fuß und Spitze in Baum-Einheiten', () => {
    const geometry = createBillboardGeometry();
    expect(geometry.index!.count / 3).toBe(2);
    const box = new THREE.Box3().setFromBufferAttribute(geometry.getAttribute('position') as THREE.BufferAttribute);
    expect(box.min.y).toBeCloseTo(BILLBOARD_BOTTOM);
    expect(box.max.y).toBeCloseTo(BILLBOARD_TOP);
    expect(box.max.x).toBeCloseTo(BILLBOARD_HALF_WIDTH);
    geometry.dispose();
  });

  it('Material: Shader-Anker vorhanden, mittlere Normale und Einblenden im Shader', () => {
    const texture = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const fade = createTreeFadeUniform(700);
    for (const withFade of [true, false]) {
      const material = createBillboardMaterial(texture, withFade ? fade : undefined);
      const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
      material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
      expect(shader.vertexShader).toContain('bbNormal');
      expect(shader.vertexShader).not.toContain('#include <project_vertex>');
      expect(shader.fragmentShader).toContain(`normal *= ${BILLBOARD_NORMAL_LENGTH.toFixed(4)}`);
      expect(shader.vertexShader.includes('vTreeFade')).toBe(withFade);
      expect(shader.fragmentShader.includes('discard')).toBe(withFade);
      material.dispose();
    }
    texture.dispose();
  });

  it('mittlere Normale: kürzer als 1, Kegelneigung in der Größenordnung des Modells', () => {
    expect(BILLBOARD_NORMAL_LENGTH).toBeGreaterThan(0.7);
    expect(BILLBOARD_NORMAL_LENGTH).toBeLessThan(1);
  });
});
