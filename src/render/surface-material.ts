// Materialfabrik der Zeichen-Dateien: jedes feste Material der Szene entsteht hier und bekommt den
// Atmosphäre-Baustein (Höhennebel, Dunst) gleich mit. Wer ein Material ohne `installAtmosphere` braucht (Bedienoberfläche,
// Bau-Vorschau), steht auf der Ausnahmeliste in `atmosphere-coverage.test.ts`.
import * as THREE from 'three';
import { getSettings, onSettingsChange } from '../app/settings';
import { installAtmosphere } from './atmosphere';
import {
  SNOW_FRAGMENT_DECLARATION,
  SNOW_NOISE_SIZE,
  SNOW_SPECS,
  SNOW_VERTEX_BODY,
  SNOW_VERTEX_DECLARATION,
  snowMaterialFor,
  snowNoiseData,
  snowNormalGlsl,
  type SnowMaterialKind,
  type SnowSurface,
} from './snow-model';

/** Polygon-Versatz gegen Flackern bei Flächen, die knapp über dem Gelände liegen (`strength` größer = näher an der Kamera). */
export function decalOffset(strength: number): { polygonOffset: true; polygonOffsetFactor: number; polygonOffsetUnits: number } {
  return { polygonOffset: true, polygonOffsetFactor: -strength, polygonOffsetUnits: -strength };
}

/** Beleuchtetes Material mit Dunst, z. B. Gebäude, Lifte, Pisten, Asphalt. */
export function createSurfaceMaterial(parameters: THREE.MeshLambertMaterialParameters): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial(parameters);
  installAtmosphere(material, 'surface');
  return material;
}

/** Unbeleuchtetes Material mit Dunst (leuchtende Fenster, Bodenmarkierungen). */
export function createUnlitSurfaceMaterial(parameters: THREE.MeshBasicMaterialParameters): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial(parameters);
  installAtmosphere(material, 'surface');
  return material;
}

/** Durchscheinendes Glas mit Scheitelpunktfarben (Fenster, Hauben, Tore), doppelseitig, ohne Tiefenschreiben. */
export function createGlassMaterial(opacity: number): THREE.MeshLambertMaterial {
  return createSurfaceMaterial({ vertexColors: true, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
}

/** Gemeinsame Rausch-Textur aller Schneematerialien (einmal angelegt, lebt bis zum Seitenende). */
const snowNoiseUniform: { value: THREE.DataTexture | null } = { value: null };

function snowNoiseTexture(): THREE.DataTexture {
  if (!snowNoiseUniform.value) {
    const texture = new THREE.DataTexture(snowNoiseData(), SNOW_NOISE_SIZE, SNOW_NOISE_SIZE, THREE.RGBAFormat);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    snowNoiseUniform.value = texture;
  }
  return snowNoiseUniform.value;
}

/**
 * Hängt die feine Normalen-Störung des Schnees an ein Standard-Material. Ein schon gesetztes `onBeforeCompile` läuft zuerst
 * (Profil-Shader des Bodens), sein Programm-Schlüssel bleibt Teil des neuen; `installAtmosphere` kommt danach als letztes.
 */
export function installSnowNormals(material: THREE.MeshStandardMaterial, surface: SnowSurface): void {
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  const glsl = snowNormalGlsl(surface);
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    if (!shader.fragmentShader.includes('#include <normal_fragment_maps>') || !shader.vertexShader.includes('#include <project_vertex>')) {
      console.warn(`installSnowNormals: Anker fehlt im Shader von ${material.type}, keine Schnee-Normalen`);
    }
    snowNoiseTexture();
    shader.uniforms.uSnowNoise = snowNoiseUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SNOW_VERTEX_DECLARATION}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${SNOW_VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SNOW_FRAGMENT_DECLARATION}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${glsl}`);
  };
  material.customProgramCacheKey = () => `${previousKey}|snow-${surface}`;
}

/**
 * Schneematerial für „mittel“ und „hoch“: Standard-Material, dielektrisch (metalness 0), Rauheit je Art (Gelände matter,
 * Piste gewalzt und glatter), feine Normalen-Störung aus der Weltposition mit Abstandsausblendung, Dunst zuletzt.
 * `prepare` läuft vor dem Schnee-Zusatz und darf `onBeforeCompile` setzen (Profil-Shader des Bodens).
 */
export function createSnowMaterial(
  parameters: THREE.MeshStandardMaterialParameters,
  surface: SnowSurface,
  prepare?: (material: THREE.MeshStandardMaterial) => void,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ metalness: 0, roughness: SNOW_SPECS[surface].roughness, ...parameters });
  prepare?.(material);
  installSnowNormals(material, surface);
  installAtmosphere(material, 'surface');
  return material;
}

/** Material, das mit der Qualitätseinstellung wechselt (Lambert auf „niedrig“, Schneematerial sonst). */
export interface QualityMaterial {
  /** Das Material der aktuellen Stufe (ändert sich beim Wechsel). */
  readonly current: THREE.Material;
  /** Meldet den Tausch: Aufrufer hängen das neue Material an ihre Netze; das alte wird danach freigegeben. Gibt die Abmeldung zurück. */
  onSwap(listener: (material: THREE.Material) => void): () => void;
  /** Meldet sich bei den Einstellungen ab und gibt das aktuelle Material frei. */
  dispose(): void;
}

/** Baut das Material der aktuellen Qualitätsstufe und tauscht es bei Änderung der Einstellung (nur wenn sich die Art ändert). */
export function createQualityMaterial(make: (kind: SnowMaterialKind) => THREE.Material): QualityMaterial {
  let kind = snowMaterialFor(getSettings().quality);
  let current = make(kind);
  const listeners = new Set<(material: THREE.Material) => void>();
  const offSettings = onSettingsChange((settings) => {
    const next = snowMaterialFor(settings.quality);
    if (next === kind) return;
    kind = next;
    const old = current;
    current = make(next);
    for (const listener of listeners) listener(current);
    old.dispose();
  });
  return {
    get current() {
      return current;
    },
    onSwap(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      offSettings();
      listeners.clear();
      current.dispose();
    },
  };
}
