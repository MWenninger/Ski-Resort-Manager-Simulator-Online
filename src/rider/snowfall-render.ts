// Schneefall des Fahrmodus (Zeichendatei): Flocken als `THREE.Points` in einer Box um die Kamera, ein Zeichenaufruf.
// Die Bewegung rechnet der Vertex-Shader (Fall, Wind, Pendeln, Umbruch an den Boxrändern aus einer Zeit-Uniform und der
// `cameraPosition`, siehe `snowfall-math.ts`); die CPU setzt je Bild nur die Zeit und die Zahl der gezeichneten Flocken. Dichte je
// Stufe aus `snowfallCountFor(…)` (Stufentabelle oder Schalter im Einstellungsfenster) (niedrig 0 = aus, mittel 600, hoch 1500) ist der
// Höchstwert; inzwischen nimmt das Wetter des Tags davon einen Anteil (`snowfallFlakes`: sonnig keine Flocken, bewölkt ein Viertel,
// Schneefall alle; mit „Wetter: immer sonnig“ also keine).
// Material: `PointsMaterial` mit eigenem Shader-Haken, danach `installAtmosphere` (Dunst und Nebel wie überall).
// Reine Darstellung; die Zeit läuft aus der Anzeigezeit (`frameSeconds`), nie aus einer Uhr.
import * as THREE from 'three';
import { getSettings, snowfallCountFor, type Quality } from '../app/settings';
import { installAtmosphere } from '../render/atmosphere';
import { currentWeather } from '../render/weather';
import {
  advanceSnowfallTime,
  fillSnowfallSeeds,
  SNOWFALL_FRAGMENT_ALPHA,
  SNOWFALL_FRAGMENT_DECLARATIONS,
  SNOWFALL_MAX_COUNT,
  SNOWFALL_MAX_POINT_PIXELS,
  SNOWFALL_OPACITY,
  SNOWFALL_POINT_SIZE,
  SNOWFALL_VERTEX_BEGIN,
  SNOWFALL_VERTEX_CLAMP,
  SNOWFALL_VERTEX_DECLARATIONS,
  SNOWFALL_VERTEX_SIZE,
  snowfallFlakes,
} from './snowfall-math';
import { softDiscPixels } from './spray-math';

const DISC_SIZE = 32;

export interface Snowfall {
  /** Rückt die Zeit um `frameSeconds` vor (0 in der Pause) und stellt die Zahl der Flocken nach der Stufe ein (ein Aufruf je Bild). */
  update(frameSeconds: number): void;
  /** Blendet den Schneefall aus bzw. (bei Dichte > 0) ein. */
  setVisible(on: boolean): void;
  /** Für Tests und Anzeigen: Zahl der gezeichneten Flocken. */
  readonly flakeCount: () => number;
  readonly points: THREE.Points;
  dispose(): void;
}

export function createSnowfall(scene: THREE.Scene, getQuality: () => Quality): Snowfall {
  const positions = new Float32Array(SNOWFALL_MAX_COUNT * 3);
  const random = new Float32Array(SNOWFALL_MAX_COUNT);
  fillSnowfallSeeds(positions, random, SNOWFALL_MAX_COUNT);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSnowRand', new THREE.BufferAttribute(random, 1));
  geometry.setDrawRange(0, 0);

  const texture = new THREE.DataTexture(softDiscPixels(DISC_SIZE), DISC_SIZE, DISC_SIZE, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  const timeUniform = { value: 0 };
  const maxPixelsUniform = { value: SNOWFALL_MAX_POINT_PIXELS };
  const material = new THREE.PointsMaterial({
    size: SNOWFALL_POINT_SIZE,
    sizeAttenuation: true,
    map: texture,
    color: 0xffffff,
    opacity: SNOWFALL_OPACITY,
    transparent: true,
    depthWrite: false,
  });
  // Zuerst der eigene Haken, danach `installAtmosphere` (kettet ihn und merkt sich den Zwischenschlüssel).
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowTime = timeUniform;
    shader.uniforms.uSnowMaxPx = maxPixelsUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SNOWFALL_VERTEX_DECLARATIONS}`)
      .replace('#include <begin_vertex>', SNOWFALL_VERTEX_BEGIN)
      .replace('gl_PointSize = size;', SNOWFALL_VERTEX_SIZE)
      .replace('#include <logdepthbuf_vertex>', `${SNOWFALL_VERTEX_CLAMP}\n#include <logdepthbuf_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SNOWFALL_FRAGMENT_DECLARATIONS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${SNOWFALL_FRAGMENT_ALPHA}`);
  };
  material.customProgramCacheKey = () => 'rider-snowfall';
  installAtmosphere(material, 'surface');

  const points = new THREE.Points(geometry, material);
  // Die Flocken liegen immer um die Kamera (die Lage rechnet der Shader): nie wegschneiden, kein Schatten.
  points.frustumCulled = false;
  points.castShadow = false;
  points.receiveShadow = false;
  points.renderOrder = 3;
  points.name = 'rider-snowfall';
  points.visible = false;
  scene.add(points);

  let time = 0;
  let wanted = true;
  let count = 0;

  function apply(quality: Quality): void {
    count = snowfallFlakes(snowfallCountFor(quality, getSettings().snowfall), currentWeather().snowfall);
    geometry.setDrawRange(0, count);
    points.visible = wanted && count > 0;
  }

  return {
    points,
    flakeCount: () => (points.visible ? count : 0),
    update(frameSeconds) {
      apply(getQuality());
      if (!points.visible) return;
      time = advanceSnowfallTime(time, frameSeconds);
      timeUniform.value = time;
    },
    setVisible(on) {
      wanted = on;
      points.visible = on && count > 0;
    },
    dispose() {
      scene.remove(points);
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
