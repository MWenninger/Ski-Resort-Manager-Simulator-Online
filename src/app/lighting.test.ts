// Tageslauf des Lichts: Anteil des Skitags und Sonnenstand, rein ohne Szene.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CLOSE_SECONDS, OPEN_SECONDS } from '../core/day';
import { WEATHER_LOOKS } from '../render/weather-model';
import { CAMERA_NEAR, CASCADE_ANCHOR, cameraFar, dayFraction, installCascadeShadowChunk, SHADOW_NORMAL_BIAS, skyDomeRadius, sunAt, weatherTarget, type SunState } from './lighting';

const fresh = (): SunState => ({
  direction: new THREE.Vector3(),
  sunColor: new THREE.Color(),
  sunIntensity: 0,
  skyColor: new THREE.Color(),
  groundColor: new THREE.Color(),
  skyIntensity: 0,
  haze: new THREE.Color(),
  sunHaze: new THREE.Color(),
  skyLow: new THREE.Color(),
  zenith: new THREE.Color(),
});

describe('Tageslauf', () => {
  it('der Tagesanteil läuft von 8:30 (0) bis 16:30 (1) und bleibt sonst an den Rändern', () => {
    expect(dayFraction(OPEN_SECONDS)).toBe(0);
    expect(dayFraction((OPEN_SECONDS + CLOSE_SECONDS) / 2)).toBeCloseTo(0.5);
    expect(dayFraction(CLOSE_SECONDS)).toBe(1);
    expect(dayFraction(3 * 3600)).toBe(0);
    expect(dayFraction(20 * 3600)).toBe(1);
  });

  it('die Sonne steht mittags am höchsten, morgens und abends tief und auf verschiedenen Seiten', () => {
    const morning = sunAt(0, fresh());
    const noon = sunAt(0.5, fresh());
    const evening = sunAt(1, fresh());
    expect(noon.direction.y).toBeGreaterThan(morning.direction.y);
    expect(noon.direction.y).toBeGreaterThan(evening.direction.y);
    expect(morning.direction.y).toBeGreaterThan(0.1);
    expect(morning.direction.x).toBeGreaterThan(0);
    expect(evening.direction.x).toBeLessThan(morning.direction.x);
    expect(morning.direction.length()).toBeCloseTo(1);
  });

  it('das Licht wird zu den Rändern wärmer und schwächer', () => {
    const edge = sunAt(0, fresh());
    const noon = sunAt(0.5, fresh());
    expect(noon.sunIntensity).toBeGreaterThan(edge.sunIntensity);
    expect(edge.sunColor.b).toBeLessThan(noon.sunColor.b);
  });
});

describe('Himmels- und Dunstfarben des Tages', () => {
  it('morgens und abends wärmerer Dunst, zur Sonne hin heller; Zenit blauer als der Himmel knapp über dem Dunst', () => {
    const edge = sunAt(0, fresh());
    const noon = sunAt(0.5, fresh());
    // Dunst: mittags kühl-blau, am Rand warm (mehr Rot als Blau)
    expect(noon.haze.b).toBeGreaterThan(noon.haze.r);
    expect(edge.haze.r).toBeGreaterThan(edge.haze.b);
    // Dunst zur Sonne: heller als der Dunst, am Rand wärmer als mittags
    expect(noon.sunHaze.r + noon.sunHaze.g + noon.sunHaze.b).toBeGreaterThan(noon.haze.r + noon.haze.g + noon.haze.b);
    expect(edge.sunHaze.b).toBeLessThan(noon.sunHaze.b);
    for (const state of [edge, noon]) {
      expect(state.zenith.b).toBeGreaterThan(state.zenith.r);
      expect(state.skyLow.r + state.skyLow.g + state.skyLow.b).toBeGreaterThan(state.zenith.r + state.zenith.g + state.zenith.b);
    }
  });
});

describe('Maßstab: Tiefenpuffer und Schatten', () => {
  const map = { width: 6000, depth: 4000 };

  it('near 4: Tiefenauflösung bei 1.000 m besser als 2 cm, bei 3.000 m besser als 20 cm (24 Bit)', () => {
    const far = cameraFar(map);
    const resolution = (z: number): number => (z * z) / (CAMERA_NEAR * (1 - CAMERA_NEAR / far) * 2 ** 24);
    expect(resolution(1000)).toBeLessThan(0.02);
    expect(resolution(3000)).toBeLessThan(0.2);
  });

  it('far und Himmelskuppel enthalten die weiteste Sicht (Zielrand + Abstand 5.600 m + Diagonale + Kulissenring)', () => {
    const far = cameraFar(map);
    const diagonal = Math.hypot(map.width, map.depth);
    const worst = 1.4 * map.depth + diagonal + 1200;
    expect(far).toBeGreaterThan(worst);
    expect(skyDomeRadius(far)).toBeLessThan(far);
    expect(skyDomeRadius(far)).toBeGreaterThan(worst);
  });

  it('normalBias bleibt unter dem kleinsten Schatten-Texel (0,37 m)', () => {
    expect(SHADOW_NORMAL_BIAS).toBeLessThan(0.37);
  });
});

describe('Schattenkaskaden im Shader-Baustein', () => {
  it('three enthält die Einsetzstelle; der Zusatz wird genau einmal eingesetzt und behält den Weg mit einer Karte', () => {
    const original = THREE.ShaderChunk.lights_fragment_begin;
    try {
      expect(original.includes(CASCADE_ANCHOR) || original.includes('ski-sim: Schattenkaskaden')).toBe(true);
      expect(installCascadeShadowChunk()).toBe(true);
      expect(installCascadeShadowChunk()).toBe(true);
      const patched = THREE.ShaderChunk.lights_fragment_begin;
      expect(patched.split('ski-sim: Schattenkaskaden').length - 1).toBe(1);
      expect(patched).toContain('NUM_DIR_LIGHT_SHADOWS > 1');
      expect(patched).toContain('#elif defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )');
      expect(patched).toContain('directionalShadowMap[ 1 ]');
    } finally {
      THREE.ShaderChunk.lights_fragment_begin = original;
    }
  });
});

describe('Wetter im Licht', () => {
  it('sonnig ändert Sonnenstand und Farben nicht; bewölkt dämpft die Sonne und macht den Dunst grauer', () => {
    for (const f of [0, 0.5, 1]) {
      const plain = sunAt(f, fresh());
      const sunny = sunAt(f, fresh(), WEATHER_LOOKS.sunny);
      expect(sunny.sunIntensity).toBe(plain.sunIntensity);
      expect(sunny.haze.equals(plain.haze)).toBe(true);
      expect(sunny.zenith.equals(plain.zenith)).toBe(true);
      const cloudy = sunAt(f, fresh(), WEATHER_LOOKS.cloudy);
      expect(cloudy.sunIntensity).toBeLessThan(plain.sunIntensity);
      expect(cloudy.direction.equals(plain.direction)).toBe(true);
      const spread = (c: THREE.Color): number => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
      expect(spread(cloudy.zenith)).toBeLessThan(spread(plain.zenith));
    }
  });

  it('Ziel-Wetter: Dev-Wetter vor „immer sonnig“ vor Seed und Tag; Tag 1 sonnig', () => {
    const day = 24 * 3600;
    expect(weatherTarget(9, OPEN_SECONDS, false, null).kind).toBe('sunny');
    expect(weatherTarget(9, 5 * day + OPEN_SECONDS, true, null).kind).toBe('sunny');
    expect(weatherTarget(9, 5 * day + OPEN_SECONDS, true, 'snow').kind).toBe('snow');
    expect(weatherTarget(9, 5 * day + OPEN_SECONDS, true, 'snow').look.snowfall).toBe(1);
  });
});

