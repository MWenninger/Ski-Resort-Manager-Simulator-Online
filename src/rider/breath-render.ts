// Atemhauch des Fahrers im Stand (Zeichendatei): kleine weiche Wolke vor dem Mund, ein `THREE.Points`-Objekt mit höchstens
// 12 Punkten (ein Zeichenaufruf, nur sichtbar, solange Partikel leben). Rechnung in `breath-math.ts`. Auf „niedrig“ aus; in der
// Ich-Sicht gibt der Aufrufer `eyeView` und die Wolke bleibt aus. Das Material bekommt den Atmosphäre-Baustein.
import * as THREE from 'three';
import type { Quality } from '../app/settings';
import { installAtmosphere } from '../render/atmosphere';
import { BREATH_MAX_PARTICLES, BREATH_PARTICLES, BreathPool } from './breath-math';
import { softDiscPixels } from './spray-math';

/** Punktgröße (m) der Atemwolke und Deckkraft. */
export const BREATH_POINT_SIZE = 0.2;
export const BREATH_ALPHA = 0.4;
const DISC_SIZE = 32;

export interface Breath {
  /**
   * Ein Aufruf je Bild: `breathing` = Fahrer steht und darf sichtbar ausatmen; Mund (mx, my, mz) und Blickrichtung (Einheitsvektor).
   * `show` = false (Ich-Sicht, Pause) lässt vorhandene Partikel weiterziehen, löst aber nichts aus und blendet aus.
   */
  update(dt: number, breathing: boolean, show: boolean, mouth: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }): void;
  reset(): void;
  setVisible(on: boolean): void;
  readonly particleCount: () => number;
  readonly points: THREE.Points;
  dispose(): void;
}

export function createBreath(scene: THREE.Scene, getQuality: () => Quality): Breath {
  const pool = new BreathPool(BREATH_MAX_PARTICLES, 0);
  const positions = new Float32Array(BREATH_MAX_PARTICLES * 3);
  const colors = new Float32Array(BREATH_MAX_PARTICLES * 4);
  const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const colorAttribute = new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positionAttribute);
  geometry.setAttribute('color', colorAttribute);
  geometry.setDrawRange(0, 0);
  const texture = new THREE.DataTexture(softDiscPixels(DISC_SIZE), DISC_SIZE, DISC_SIZE, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const material = new THREE.PointsMaterial({ size: BREATH_POINT_SIZE, sizeAttenuation: true, map: texture, vertexColors: true, transparent: true, depthWrite: false });
  installAtmosphere(material, 'surface');
  const points = new THREE.Points(geometry, material);
  // Die Hüllkugel würde nie nachgeführt: die Punkte liegen immer vor der Kamera.
  points.frustumCulled = false;
  points.renderOrder = 2;
  points.castShadow = false;
  points.receiveShadow = false;
  points.visible = false;
  points.name = 'rider-breath';
  scene.add(points);

  let lastQuality: Quality | null = null;
  let visible = true;

  const clear = (): void => {
    pool.reset();
    geometry.setDrawRange(0, 0);
    points.visible = false;
  };

  return {
    points,
    particleCount: () => pool.count,
    reset: clear,
    setVisible(on) {
      visible = on;
      if (!on) clear();
    },
    update(dt, breathing, show, mouth, dir) {
      if (!visible) return;
      const quality = getQuality();
      if (quality !== lastQuality) {
        lastQuality = quality;
        pool.reset(Math.min(BREATH_MAX_PARTICLES, BREATH_PARTICLES[quality]));
      }
      if (pool.capacity <= 0) {
        points.visible = false;
        return;
      }
      pool.update(dt, breathing && show, mouth.x, mouth.y, mouth.z, dir.x, dir.y, dir.z);
      if (!show || pool.count === 0) {
        if (!show && pool.count > 0) pool.reset();
        geometry.setDrawRange(0, 0);
        points.visible = false;
        return;
      }
      for (let i = 0; i < pool.count; i++) {
        positions[i * 3] = pool.px[i]!;
        positions[i * 3 + 1] = pool.py[i]!;
        positions[i * 3 + 2] = pool.pz[i]!;
        colors[i * 4] = 0.97;
        colors[i * 4 + 1] = 0.98;
        colors[i * 4 + 2] = 1;
        colors[i * 4 + 3] = pool.alpha(i) * BREATH_ALPHA;
      }
      geometry.setDrawRange(0, pool.count);
      positionAttribute.needsUpdate = true;
      colorAttribute.needsUpdate = true;
      points.visible = true;
    },
    dispose() {
      scene.remove(points);
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
