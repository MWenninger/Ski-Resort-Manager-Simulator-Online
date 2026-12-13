// Seile: echte Dicke, Mindestbreite auf dem Bildschirm im Shader, Dunst über die Materialfabrik.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CABLE_MIN_PX, appendCable, buildCableGeometry, cableWidenFactor, createCableData, createCableMaterial, createCableUniforms } from './cable-render';

describe('Seil-Geometrie', () => {
  it('vierseitiger Schlauch: 8 Dreiecke je Abschnitt, Versatz = halbe Dicke', () => {
    const data = createCableData();
    appendCable([new THREE.Vector3(0, 5, 0), new THREE.Vector3(0, 5, 10), new THREE.Vector3(0, 7, 20)], 0.05, 0x1e1e22, data);
    const geometry = buildCableGeometry(data);
    expect((geometry.index?.count ?? 0) / 3).toBe(16);
    const offsets = geometry.getAttribute('cableOffset');
    for (let i = 0; i < offsets.count; i++) {
      expect(Math.hypot(offsets.getX(i), offsets.getY(i), offsets.getZ(i))).toBeCloseTo(0.025, 6);
    }
    geometry.dispose();
  });
});

describe('Mindestbreite', () => {
  it('nah bleibt die echte Dicke, fern wächst der Querschnitt auf CABLE_MIN_PX', () => {
    const projection = 1 / Math.tan((50 * Math.PI) / 360);
    expect(cableWidenFactor(0.05, 20, 1000, projection)).toBe(1);
    const far = cableWidenFactor(0.05, 1500, 1000, projection);
    expect(far).toBeGreaterThan(10);
    // Breite in Metern / Meter je Bildpunkt = Mindestbreite.
    const worldPerPixel = (1500 * 2) / (projection * 1000);
    expect((0.05 * far) / worldPerPixel).toBeCloseTo(CABLE_MIN_PX, 6);
  });

  it('der Shader verbreitert über das Versatz-Attribut und behält den Dunst (Fabrik)', () => {
    const uniforms = createCableUniforms();
    const material = createCableMaterial(uniforms);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\nvoid main(){\n#include <begin_vertex>\n#include <fog_vertex>\n}',
      fragmentShader: '#include <common>\nvoid main(){\n#include <tonemapping_fragment>\n#include <fog_fragment>\n}',
    };
    material.onBeforeCompile(shader as never, undefined as never);
    expect(shader.vertexShader).toContain('attribute vec3 cableOffset');
    expect(shader.vertexShader).toContain('cableOffset *');
    expect(shader.vertexShader).toContain('vAtmoRay');
    expect(shader.uniforms.uCablePx).toBe(uniforms.uCablePx);
    expect(material.customProgramCacheKey()).toContain('lift-cable-min-px');
    material.dispose();
  });
});
