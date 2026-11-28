// Tageslauf des Lichts: Anteil des Skitags und Sonnenstand, rein ohne Szene.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CLOSE_SECONDS, OPEN_SECONDS } from '../core/day';
import { dayFraction, sunAt, type SunState } from './lighting';

const fresh = (): SunState => ({
  direction: new THREE.Vector3(),
  sunColor: new THREE.Color(),
  sunIntensity: 0,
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
