import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Quality } from '../app/settings';
import { BREATH_FIRST_DELAY, BREATH_MAX_PARTICLES } from './breath-math';
import { createBreath } from './breath-render';

const MOUTH = { x: 0, y: 1.6, z: 0 };
const DIR = { x: 1, y: 0, z: 0 };

function seconds(breath: ReturnType<typeof createBreath>, s: number, show = true): void {
  for (let t = 0; t < s; t += 1 / 60) breath.update(1 / 60, true, show, MOUTH, DIR);
}

describe('Atemhauch (Zeichnung ohne GPU)', () => {
  it('ein Points-Objekt mit festem Namen, anfangs unsichtbar; dispose nimmt es heraus', () => {
    const scene = new THREE.Scene();
    const breath = createBreath(scene, () => 'high');
    expect(scene.children).toContain(breath.points);
    expect(breath.points.name).toBe('rider-breath');
    expect(breath.points.visible).toBe(false);
    breath.dispose();
    expect(scene.children).not.toContain(breath.points);
  });

  it('nach der Wartezeit sichtbar mit höchstens 12 Punkten, danach wieder weg; Zeichenumfang folgt der Zahl', () => {
    const scene = new THREE.Scene();
    const breath = createBreath(scene, () => 'high');
    seconds(breath, BREATH_FIRST_DELAY + 0.3);
    expect(breath.points.visible).toBe(true);
    expect(breath.particleCount()).toBeGreaterThan(0);
    expect(breath.particleCount()).toBeLessThanOrEqual(BREATH_MAX_PARTICLES);
    expect(breath.points.geometry.drawRange.count).toBe(breath.particleCount());
    for (let t = 0; t < 3; t += 1 / 60) breath.update(1 / 60, false, true, MOUTH, DIR);
    expect(breath.particleCount()).toBe(0);
    expect(breath.points.visible).toBe(false);
  });

  it('niedrig: nichts; Ich-Sicht (show false): nichts', () => {
    for (const [quality, show] of [['low', true], ['high', false]] as const) {
      const scene = new THREE.Scene();
      const q: Quality = quality;
      const breath = createBreath(scene, () => q);
      seconds(breath, 6, show);
      expect(breath.particleCount()).toBe(0);
      expect(breath.points.visible).toBe(false);
    }
  });

  it('setVisible(false) leert und hält aus', () => {
    const scene = new THREE.Scene();
    const breath = createBreath(scene, () => 'medium');
    seconds(breath, 2);
    expect(breath.particleCount()).toBeGreaterThan(0);
    breath.setVisible(false);
    expect(breath.particleCount()).toBe(0);
    seconds(breath, 2);
    expect(breath.particleCount()).toBe(0);
  });
});
