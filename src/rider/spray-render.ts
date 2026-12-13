// Schneestaub des Fahrmodus (Zeichendatei): Partikelpool als `THREE.Points` (weiche Scheiben mit Alpha je
// Punkt), ein Zeichenaufruf. Ausgelöst beim Bremsen/Pflug (nach vorn-außen), beim Carven (seitlich hinter dem Kantenski) und im
// Tiefschnee (Pulverwolke), nicht auf Fels und Straße; Rechnung in `spray-math.ts`, Zufall über `hashUnitNumber`. Anzahl je Stufe
// aus `qualityProfile(…).sprayMax` (niedrig 60, mittel 150, hoch 400), die Puffer sind fest. Farbe: weiß, auf der sonnenabgewandten
// Seite des Fahrers leicht bläulich (Näherung für „Staub im Schatten“: Punkte kennen keine Schattenkarte, die Sonnenrichtung kommt
// aus `atmosphereUniforms`). Das Material bekommt den Atmosphäre-Baustein.
import * as THREE from 'three';
import { qualityProfile, type Quality } from '../app/settings';
import { clamp, clamp01, lerp } from '../core/math';
import { atmosphereUniforms, installAtmosphere } from '../render/atmosphere';
import { riderSpeed, type RiderState } from './physics';
import { onSnow, type RoadMask } from './snow-cover';
import { softDiscPixels, SprayPool, SPRAY_BRAKE_SPEED, SPRAY_MAX_PARTICLES } from './spray-math';

/** Punktgröße in Metern je Qualität (Figur ~1,8 m hoch: Stäubchen von der Größe eines Knies bis Oberschenkels); hoch: mehr, aber feinere Punkte. */
export const SPRAY_POINT_SIZE: Readonly<Record<Quality, number>> = { low: 0.45, medium: 0.5, high: 0.35 };
/** Kantenlänge der Scheiben-Textur (Pixel). */
const DISC_SIZE = 32;
/** Farbe im Licht und im Schatten des Fahrers (RGB 0 … 1) und wie stark das Blau höchstens zugemischt wird. */
const LIT: readonly [number, number, number] = [0.97, 0.98, 1];
const SHADE: readonly [number, number, number] = [0.72, 0.84, 1];
const SHADE_STRENGTH = 0.75;
/** Abstand (m) vom Fahrer zur Sonne hin bzw. von ihr weg, bei dem der Schatten-Anteil voll ist. */
const SHADE_REACH = 1.5;

export interface Spray {
  /** Bewegt die Partikel und löst neue aus (ein Aufruf je Bild). */
  update(state: RiderState, frameSeconds: number): void;
  /** Leert den Pool (nach Zurücksetzen, Absetzen oder Liftfahrt). */
  reset(): void;
  /** Blendet die Punkte aus bzw. ein; Ausblenden leert den Pool. */
  setVisible(on: boolean): void;
  /** Für Tests und Anzeigen: Zahl lebender Partikel. */
  readonly particleCount: () => number;
  readonly points: THREE.Points;
  dispose(): void;
}

export function createSpray(scene: THREE.Scene, getQuality: () => Quality, road: RoadMask | null = null): Spray {
  const pool = new SprayPool(SPRAY_MAX_PARTICLES, 0);
  const positions = new Float32Array(SPRAY_MAX_PARTICLES * 3);
  const colors = new Float32Array(SPRAY_MAX_PARTICLES * 4);
  const positionAttribute = new THREE.BufferAttribute(positions, 3);
  const colorAttribute = new THREE.BufferAttribute(colors, 4);
  positionAttribute.setUsage(THREE.DynamicDrawUsage);
  colorAttribute.setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positionAttribute);
  geometry.setAttribute('color', colorAttribute);
  geometry.setDrawRange(0, 0);

  const texture = new THREE.DataTexture(softDiscPixels(DISC_SIZE), DISC_SIZE, DISC_SIZE, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const material = new THREE.PointsMaterial({
    size: SPRAY_POINT_SIZE.medium,
    sizeAttenuation: true,
    map: texture,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  });
  installAtmosphere(material, 'surface');
  const points = new THREE.Points(geometry, material);
  // Die Hüllkugel würde nie nachgeführt: die Punkte liegen immer nahe der Kamera.
  points.frustumCulled = false;
  points.renderOrder = 2;
  points.castShadow = false;
  points.receiveShadow = false;
  points.name = 'rider-spray';
  scene.add(points);

  let lastQuality: Quality | null = null;

  return {
    points,
    particleCount: () => pool.count,
    reset() {
      pool.reset();
      geometry.setDrawRange(0, 0);
    },
    setVisible(on) {
      points.visible = on;
      if (!on) {
        pool.reset();
        geometry.setDrawRange(0, 0);
      }
    },
    update(state, frameSeconds) {
      const quality = getQuality();
      if (quality !== lastQuality) {
        lastQuality = quality;
        pool.reset(Math.min(qualityProfile(quality).sprayMax, SPRAY_MAX_PARTICLES));
        material.size = SPRAY_POINT_SIZE[quality];
      }
      if (pool.capacity <= 0) {
        geometry.setDrawRange(0, 0);
        return;
      }
      pool.step(frameSeconds);
      // Straße und Fels nur prüfen, wenn überhaupt etwas ausgelöst werden könnte.
      const mayEmit = state.grounded && !state.rock && riderSpeed(state) > SPRAY_BRAKE_SPEED;
      pool.emit(state, frameSeconds, mayEmit && onSnow(state, road));
      const sun = atmosphereUniforms.uAtmoSunDir.value;
      for (let i = 0; i < pool.count; i++) {
        const x = pool.px[i]!;
        const z = pool.pz[i]!;
        positions[i * 3] = x;
        positions[i * 3 + 1] = pool.py[i]!;
        positions[i * 3 + 2] = z;
        // Zur Sonne hin liegt der Staub im Licht, auf der Gegenseite im Schatten des Fahrers: dort bläulicher.
        const toward = clamp(((x - state.x) * sun.x + (z - state.z) * sun.z) / SHADE_REACH, -1, 1);
        const shade = clamp01(0.45 - 0.55 * toward) * SHADE_STRENGTH;
        colors[i * 4] = lerp(LIT[0], SHADE[0], shade);
        colors[i * 4 + 1] = lerp(LIT[1], SHADE[1], shade);
        colors[i * 4 + 2] = lerp(LIT[2], SHADE[2], shade);
        colors[i * 4 + 3] = pool.alpha(i) * 0.85;
      }
      geometry.setDrawRange(0, pool.count);
      positionAttribute.needsUpdate = true;
      colorAttribute.needsUpdate = true;
    },
    dispose() {
      scene.remove(points);
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
