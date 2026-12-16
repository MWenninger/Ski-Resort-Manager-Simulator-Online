import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Quality } from '../app/settings';
import { setCurrentWeather } from '../render/weather';
import { WEATHER_LOOKS } from '../render/weather-model';
import { createSnowfall } from './snowfall-render';

describe('Schneefall (Zeichnung ohne GPU)', () => {
  // die Stufe gibt den Höchstwert, das Wetter den Anteil; die Tests laufen an einem Schneetag.
  beforeEach(() => setCurrentWeather('snow', WEATHER_LOOKS.snow));
  afterEach(() => setCurrentWeather('sunny', WEATHER_LOOKS.sunny));

  it('hängt Punkte an die Szene, dispose nimmt sie heraus; ohne Update unsichtbar', () => {
    const scene = new THREE.Scene();
    const snow = createSnowfall(scene, () => 'high');
    expect(scene.children).toContain(snow.points);
    expect(snow.points.visible).toBe(false);
    snow.dispose();
    expect(scene.children).not.toContain(snow.points);
  });

  it('Dichte je Stufe: niedrig aus, mittel 600, hoch 1500; ein Zeichenaufruf (ein Punktobjekt)', () => {
    let q: Quality = 'high';
    const scene = new THREE.Scene();
    const snow = createSnowfall(scene, () => q);
    snow.setVisible(true);
    snow.update(1 / 60);
    expect(snow.flakeCount()).toBe(1500);
    expect(snow.points.geometry.drawRange.count).toBe(1500);
    q = 'medium';
    snow.update(1 / 60);
    expect(snow.flakeCount()).toBe(600);
    q = 'low';
    snow.update(1 / 60);
    expect(snow.flakeCount()).toBe(0);
    expect(snow.points.visible).toBe(false);
    expect(scene.children.length).toBe(1);
  });

  it('das Wetter nimmt einen Anteil der Stufe: sonnig keine Flocken, bewölkt ein Viertel', () => {
    const scene = new THREE.Scene();
    const snow = createSnowfall(scene, () => 'high');
    snow.setVisible(true);
    setCurrentWeather('sunny', WEATHER_LOOKS.sunny);
    snow.update(1 / 60);
    expect(snow.flakeCount()).toBe(0);
    expect(snow.points.visible).toBe(false);
    setCurrentWeather('cloudy', WEATHER_LOOKS.cloudy);
    snow.update(1 / 60);
    expect(snow.flakeCount()).toBe(Math.round(1500 * WEATHER_LOOKS.cloudy.snowfall));
    snow.dispose();
  });

  it('setVisible(false) blendet aus, ein erst wieder bei Dichte > 0', () => {
    const scene = new THREE.Scene();
    const snow = createSnowfall(scene, () => 'medium');
    snow.setVisible(true);
    snow.update(1 / 60);
    expect(snow.points.visible).toBe(true);
    snow.setVisible(false);
    expect(snow.points.visible).toBe(false);
    snow.update(1 / 60);
    expect(snow.points.visible).toBe(false);
    snow.setVisible(true);
    expect(snow.points.visible).toBe(true);
  });

  it('wirft und empfängt keinen Schatten und wird nie weggeschnitten; die Flocken kommen aus dem Shader (feste Puffer)', () => {
    const scene = new THREE.Scene();
    const snow = createSnowfall(scene, () => 'high');
    expect(snow.points.castShadow).toBe(false);
    expect(snow.points.receiveShadow).toBe(false);
    expect(snow.points.frustumCulled).toBe(false);
    const geometry = snow.points.geometry;
    expect(geometry.getAttribute('position').count).toBe(1500);
    expect(geometry.getAttribute('aSnowRand').count).toBe(1500);
    // Der Shader-Haken ist gesetzt (Atmosphäre ist darüber gekettet).
    const material = snow.points.material as THREE.PointsMaterial;
    const shader = { uniforms: {} as Record<string, unknown>, vertexShader: '#include <common>\n#include <begin_vertex>\ngl_PointSize = size;\n#include <logdepthbuf_vertex>\n#include <fog_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>\n#include <tonemapping_fragment>\n#include <fog_fragment>' };
    material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain('cameraPosition + snowRel');
    expect(shader.vertexShader).toContain('aSnowRand');
    expect(shader.fragmentShader).toContain('vSnowAlpha');
    expect(shader.fragmentShader).toContain('atmoTransmittance');
    expect(Object.keys(shader.uniforms)).toContain('uSnowTime');
    expect(Object.keys(shader.uniforms)).toContain('uAtmoStrength');
  });
});
