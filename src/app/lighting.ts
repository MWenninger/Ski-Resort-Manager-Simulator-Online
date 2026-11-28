// Licht und Himmel: sonniger Wintertag. Warmes Sonnenlicht auf kühlem Schnee, Schatten nur
// im Umkreis des Blickpunkts (die Schattenkarte folgt der Kamera, sonst wäre sie bei 4 km Karte unscharf).
import * as THREE from 'three';
import { CLOSE_SECONDS, OPEN_SECONDS, secondsOfDay } from '../core/day';
import type { Terrain } from '../core/terrain';
import { installAtmosphere, updateAtmosphere } from '../render/atmosphere';
import { getSettings, onSettingsChange, qualityProfile } from './settings';

/**
 * Himmelskuppel: ohne Vertexfarben, die Farbe kommt je Pixel aus der Blickrichtung über den Baustein aus
 * src/terrain/atmosphere.ts (dieselbe Formel wie der Dunst auf dem Boden, daher keine Kante zwischen Kulisse und Himmel).
 */
function createSkyDome(radius: number): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(radius, 24, 16);
  const material = new THREE.MeshBasicMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
  installAtmosphere(material, 'sky');
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Tageslauf: Anteil des Skitags 0 (8:30) bis 1 (16:30) aus der Spielzeit. Außerhalb der Öffnungszeit
 * (nur kurz in der Pause nach Betriebsschluss) bleibt es bei den Rändern.
 */
export function dayFraction(time: number): number {
  return Math.min(1, Math.max(0, (secondsOfDay(time) - OPEN_SECONDS) / (CLOSE_SECONDS - OPEN_SECONDS)));
}

const DEG = Math.PI / 180;
/** Höhe der Sonne über dem Horizont in Grad: morgens und abends flach (Winter), mittags am höchsten. */
const SUN_ELEVATION_LOW = 17;
const SUN_ELEVATION_HIGH = 36;
/** Richtung der Sonne (Grad aus +z, positiv zu +x): morgens von +x, abends von der anderen Seite. */
const SUN_AZIMUTH_MORNING = 78;
const SUN_AZIMUTH_EVENING = -38;

export interface SunState {
  /** Einheitsvektor vom Boden zur Sonne. */
  direction: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  skyIntensity: number;
  /** Dunstfarbe (Horizont, Nebel), Dunst zur Sonne hin, Himmel knapp über dem Dunst und im Zenit. */
  haze: THREE.Color;
  sunHaze: THREE.Color;
  skyLow: THREE.Color;
  zenith: THREE.Color;
}

const SUN_COLOR_LOW = new THREE.Color(0xffc48a);
const SUN_COLOR_HIGH = new THREE.Color(0xfff1d8);
const HAZE_BASE = new THREE.Color(0xb4d4ee);
const HAZE_LOW = new THREE.Color(0xf2cdb4);
const SUN_HAZE_HIGH = new THREE.Color(0xfff0dc);
const SUN_HAZE_LOW = new THREE.Color(0xffcfa0);
const SKY_LOW = new THREE.Color(0x9cc8f0);
const ZENITH_HIGH = new THREE.Color(0x3f86d0);
const ZENITH_LOW = new THREE.Color(0x5a8cc8);

/** Sonnenstand und Lichtfarben zum Anteil `f` des Skitags (rein, ohne Szene). */
export function sunAt(f: number, out: SunState): SunState {
  // Höhe: Sinusbogen über den Tag; Tiefe der Sonne `low` = 1 an den Rändern, 0 mittags.
  const arc = Math.sin(Math.PI * f);
  const low = 1 - arc;
  const elevation = (SUN_ELEVATION_LOW + (SUN_ELEVATION_HIGH - SUN_ELEVATION_LOW) * arc) * DEG;
  const azimuth = (SUN_AZIMUTH_MORNING + (SUN_AZIMUTH_EVENING - SUN_AZIMUTH_MORNING) * f) * DEG;
  out.direction.set(Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.cos(azimuth)).normalize();
  out.sunColor.copy(SUN_COLOR_HIGH).lerp(SUN_COLOR_LOW, low);
  out.sunIntensity = 2.5 - 0.5 * low;
  out.skyIntensity = 1.35 - 0.08 * low;
  out.haze.copy(HAZE_BASE).lerp(HAZE_LOW, low * 0.8);
  out.sunHaze.copy(SUN_HAZE_HIGH).lerp(SUN_HAZE_LOW, low);
  out.skyLow.copy(SKY_LOW);
  out.zenith.copy(ZENITH_HIGH).lerp(ZENITH_LOW, low);
  return out;
}

export interface Lighting {
  update(time: number, frameSeconds: number): void;
  dispose(): void;
}

export function createLighting(scene: THREE.Scene, renderer: THREE.WebGLRenderer, terrain: Terrain, camera: THREE.Camera): Lighting {
  // Rückfall hinter der Kuppel: die Dunstfarbe des Tages. `scene.fog` bleibt leer (Nebel kommt aus dem Baustein).
  const background = new THREE.Color(HAZE_BASE);
  scene.background = background;
  // Himmelskuppel: Farbe je Blickrichtung aus dem Dunst-Baustein, folgt der Kamera, ohne Tiefenschreiben.
  const dome = createSkyDome(Math.max(terrain.width, terrain.depth) * 3);
  scene.add(dome);
  // Himmel hell-kühl von oben, Boden bläulich-grau zurück: Schattenseiten bleiben kühl und lesbar.
  const hemisphere = new THREE.HemisphereLight(0xe2f0ff, 0x9aaec4, 1.35);
  scene.add(hemisphere);
  const sun = new THREE.DirectionalLight(0xffedc9, 2.5);
  // Sonne steht schräg im Süden: lange Schatten ergeben Form an Hängen und Bäumen.
  const sunState: SunState = {
    direction: new THREE.Vector3(),
    sunColor: new THREE.Color(),
    sunIntensity: 0,
    skyIntensity: 0,
    haze: new THREE.Color(),
    sunHaze: new THREE.Color(),
    skyLow: new THREE.Color(),
    zenith: new THREE.Color(),
  };
  const direction = sunState.direction;
  /** Geglätteter Tagesanteil: beim Nachtsprung (16:30 → 8:30) gleitet das Licht zurück statt zu springen. */
  let shownFraction = -1;
  const applySun = (f: number): void => {
    sunAt(f, sunState);
    sun.color.copy(sunState.sunColor);
    sun.intensity = sunState.sunIntensity;
    hemisphere.intensity = sunState.skyIntensity;
    background.copy(sunState.haze);
    updateAtmosphere(sunState, terrain.minHeight);
  };
  sun.position.copy(direction).multiplyScalar(terrain.depth);
  scene.add(sun, sun.target);

  const previousShadows = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.6;
  const shadowCamera = sun.shadow.camera;
  shadowCamera.near = 1;
  shadowCamera.far = terrain.depth * 2;
  /** Halbe Kantenlänge des beschatteten Bereichs und Texelgröße; ändern sich mit der Qualitätsstufe (Einstellungen). */
  let shadowRange = 0;
  let step = 0;
  let shadowsOn = false;
  const applyGraphics = (): void => {
    const settings = getSettings();
    const profile = qualityProfile(settings.quality);
    shadowsOn = settings.shadows;
    sun.castShadow = shadowsOn;
    if (sun.shadow.mapSize.x !== profile.shadowMapSize) {
      sun.shadow.mapSize.set(profile.shadowMapSize, profile.shadowMapSize);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    shadowRange = profile.shadowRange;
    shadowCamera.left = -shadowRange;
    shadowCamera.right = shadowRange;
    shadowCamera.top = shadowRange;
    shadowCamera.bottom = -shadowRange;
    shadowCamera.updateProjectionMatrix();
    step = (shadowRange * 2) / profile.shadowMapSize;
  };
  applyGraphics();
  const offSettings = onSettingsChange(applyGraphics);

  const forward = new THREE.Vector3();
  const focus = new THREE.Vector3();
  const snapped = new THREE.Vector3();
  const middleHeight = (terrain.minHeight + terrain.maxHeight) / 2;
  return {
    update(time, frameSeconds) {
      const target = dayFraction(time);
      shownFraction = shownFraction < 0 ? target : shownFraction + (target - shownFraction) * (1 - Math.exp(-frameSeconds * 2));
      applySun(shownFraction);
      dome.position.copy(camera.position);
      if (!shadowsOn) {
        sun.position.copy(direction).multiplyScalar(terrain.depth);
        return;
      }
      // Blickpunkt: wo die Blickrichtung das Gelände trifft (zwei Näherungen reichen).
      camera.getWorldDirection(forward);
      focus.copy(camera.position);
      if (forward.y < -0.02) {
        let height = middleHeight;
        for (let i = 0; i < 3; i++) {
          const t = Math.max(0, (camera.position.y - height) / -forward.y);
          focus.copy(camera.position).addScaledVector(forward, t);
          height = terrain.heightAt(focus.x, focus.z);
        }
        focus.y = height;
      }
      // Auf Texel-Raster einrasten, damit die Schatten beim Verschieben nicht flimmern.
      snapped.set(Math.round(focus.x / (step * 8)) * step * 8, focus.y, Math.round(focus.z / (step * 8)) * step * 8);
      sun.target.position.copy(snapped);
      sun.position.copy(snapped).addScaledVector(direction, terrain.depth * 0.6);
      sun.target.updateMatrixWorld();
    },
    dispose() {
      offSettings();
      scene.remove(hemisphere, sun, sun.target, dome);
      dome.geometry.dispose();
      (dome.material as THREE.Material).dispose();
      sun.shadow.dispose();
      renderer.shadowMap.enabled = previousShadows;
    },
  };
}
