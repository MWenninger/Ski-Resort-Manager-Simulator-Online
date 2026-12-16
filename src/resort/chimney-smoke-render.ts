// Rauch aus den Kaminen von Hütten und Hotels: alle Rauchpunkte in einem `THREE.Points`, ein Zeichenaufruf. Bewegung,
// Größe und Deckkraft rechnet der Vertex-Shader aus einer Zeit-Uniform (`chimney-smoke-math.ts`); die CPU wählt bei Kamerabewegung die
// nächsten Kamine im Umkreis aus (Reichweite `detail-limits.ts`, Obergrenze je Stufe 120/300 Punkte, „niedrig“ aus) und setzt je Bild nur die
// Zeit (Anzeigeuhr: die Pause hält den Rauch an). Material: `PointsMaterial` mit eigenem Shader-Haken, danach `installAtmosphere`.
// Reine Darstellung aus dem Zustand, kein Schatten, keine Kollision.
import * as THREE from 'three';
import { getSettings, onSettingsChange, qualityProfile, type Quality } from '../app/settings';
import { hotelFloors } from '../core/hotel';
import type { Hotel, Hut } from '../core/state';
import type { Terrain } from '../core/terrain';
import { installAtmosphere } from '../render/atmosphere';
import { chimneyWorld, hotelSmokeSpot, lodgeSmokeSpots } from './chimney-spots';
import {
  SMOKE_FRAGMENT_ALPHA,
  SMOKE_FRAGMENT_DECLARATIONS,
  SMOKE_MAX_POINT_PIXELS,
  SMOKE_PER_CHIMNEY,
  SMOKE_VERTEX_BEGIN,
  SMOKE_VERTEX_CLAMP,
  SMOKE_VERTEX_DECLARATIONS,
  SMOKE_VERTEX_SIZE,
  chooseChimneys,
  fillSmokePoints,
  smokePuffPixels,
  smokeTime,
} from './chimney-smoke-math';
import { SMOKE_POINT_CAP, detailRange } from './detail-limits';

const PUFF_SIZE = 32;
/** Erst wenn sich die Kamera so weit (m) bewegt hat, wird die Auswahl der Kamine neu getroffen. */
const REFRESH_DISTANCE = 15;
/** Grundgröße des Punktes in `PointsMaterial.size` (m); die Shader-Größe `smokeSize` multipliziert sie nicht, sie ersetzt `size * (…)`. */
const POINT_SIZE = 1;

export interface ChimneySmoke {
  /** Gleicht die Kamine mit Hütten und Hotels ab; baut nur neu, wenn sich Hütten, Hotels oder das Gelände geändert haben. */
  sync(state: { readonly huts: readonly Hut[]; readonly hotels: readonly Hotel[] }): void;
  /** Je Bild: Anzeigezeit und Kameraposition (Auswahl bei Bewegung, Zeit-Uniform immer). */
  update(displayTime: number, cameraX: number, cameraY: number, cameraZ: number): void;
  /** Für Tests und Messungen: Zahl der gezeichneten Punkte und Kamine insgesamt. */
  stats(): { points: number; chimneys: number; visible: boolean };
  dispose(): void;
}

export function createChimneySmoke(parent: THREE.Object3D, terrain: Terrain): ChimneySmoke {
  const capacity = SMOKE_POINT_CAP.high;
  const positions = new Float32Array(capacity * 3);
  const rands = new Float32Array(capacity);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSmokeRand', new THREE.BufferAttribute(rands, 1));
  geometry.setDrawRange(0, 0);

  const texture = new THREE.DataTexture(smokePuffPixels(PUFF_SIZE), PUFF_SIZE, PUFF_SIZE, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const timeUniform = { value: 0 };
  const maxPixelsUniform = { value: SMOKE_MAX_POINT_PIXELS };
  const material = new THREE.PointsMaterial({
    size: POINT_SIZE,
    sizeAttenuation: true,
    map: texture,
    color: 0xe4e8ee,
    transparent: true,
    depthWrite: false,
  });
  // Zuerst der eigene Haken, danach `installAtmosphere` (kettet ihn und merkt sich den Zwischenschlüssel).
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSmokeTime = timeUniform;
    shader.uniforms.uSmokeMaxPx = maxPixelsUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SMOKE_VERTEX_DECLARATIONS}`)
      .replace('#include <begin_vertex>', SMOKE_VERTEX_BEGIN)
      .replace('gl_PointSize = size;', SMOKE_VERTEX_SIZE)
      .replace('#include <logdepthbuf_vertex>', `${SMOKE_VERTEX_CLAMP}\n#include <logdepthbuf_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SMOKE_FRAGMENT_DECLARATIONS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${SMOKE_FRAGMENT_ALPHA}`);
  };
  material.customProgramCacheKey = () => 'chimney-smoke';
  installAtmosphere(material, 'surface');

  const points = new THREE.Points(geometry, material);
  // Die Lage rechnet der Shader aus dem Kamin (Weltkoordinaten): nie wegschneiden, kein Schatten.
  points.frustumCulled = false;
  points.castShadow = false;
  points.receiveShadow = false;
  points.userData.noShadow = true;
  points.renderOrder = 2;
  points.name = 'hut-chimney-smoke';
  points.visible = false;
  parent.add(points);

  let quality: Quality = getSettings().quality;
  let range = detailRange(quality, qualityProfile(quality).buildingNearRange);
  let dirty = true;
  const offSettings = onSettingsChange((settings) => {
    quality = settings.quality;
    range = detailRange(quality, qualityProfile(quality).buildingNearRange);
    dirty = true;
  });

  /** Öffnungen aller Kamine (flach x, y, z in Weltkoordinaten). */
  let chimneys: number[] = [];
  let signature = '';
  let viewX = Number.NaN;
  let viewZ = 0;
  let viewHeight = 0;
  let drawn = 0;

  return {
    sync(state) {
      const lodges = state.huts.filter((hut) => hut.type === 'lodge');
      const sig = `${terrain.revision}|${lodges.map((h) => `${h.id}:${h.level}:${h.position.x},${h.position.z}:${h.rotation ?? 0}`).join(';')}|${state.hotels.map((h) => `${h.id}:${hotelFloors(h)}:${h.position.x},${h.position.z}:${h.rotation ?? 0}`).join(';')}`;
      if (sig === signature) return;
      signature = sig;
      const list: number[] = [];
      const add = (spot: { x: number; y: number; z: number }, origin: { x: number; z: number }, rotation: number): void => {
        const world = chimneyWorld(spot, origin, terrain.heightAt(origin.x, origin.z), rotation);
        list.push(world.x, world.y, world.z);
      };
      for (const hut of lodges) for (const spot of lodgeSmokeSpots(hut.level)) add(spot, hut.position, hut.rotation ?? 0);
      for (const hotel of state.hotels) add(hotelSmokeSpot(hotelFloors(hotel)), hotel.position, hotel.rotation ?? 0);
      chimneys = list;
      dirty = true;
    },
    update(displayTime, cameraX, cameraY, cameraZ) {
      const cap = Math.min(SMOKE_POINT_CAP[quality], capacity);
      if (range <= 0 || cap <= 0 || chimneys.length === 0) {
        if (drawn !== 0 || points.visible) {
          drawn = 0;
          geometry.setDrawRange(0, 0);
          points.visible = false;
        }
        dirty = true;
        return;
      }
      timeUniform.value = smokeTime(displayTime);
      const height = Math.max(0, cameraY - terrain.heightAt(cameraX, cameraZ));
      const moved = Number.isNaN(viewX) || Math.hypot(cameraX - viewX, cameraZ - viewZ) > REFRESH_DISTANCE || Math.abs(height - viewHeight) > 10;
      if (!moved && !dirty) return;
      dirty = false;
      viewX = cameraX;
      viewZ = cameraZ;
      viewHeight = height;
      const chosen = chooseChimneys(chimneys, cameraX, cameraZ, height, range, Math.floor(cap / SMOKE_PER_CHIMNEY));
      drawn = fillSmokePoints(positions, rands, chimneys, chosen, SMOKE_PER_CHIMNEY);
      (geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (geometry.getAttribute('aSmokeRand') as THREE.BufferAttribute).needsUpdate = true;
      geometry.setDrawRange(0, drawn);
      points.visible = drawn > 0;
    },
    stats() {
      return { points: points.visible ? drawn : 0, chimneys: chimneys.length / 3, visible: points.visible };
    },
    dispose() {
      offSettings();
      geometry.dispose();
      material.dispose();
      texture.dispose();
      points.removeFromParent();
    },
  };
}
