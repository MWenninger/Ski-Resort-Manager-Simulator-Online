// Shader-Baustein für Höhennebel, Entfernungsdunst und Himmel (ersetzt den früheren Randnebel und `scene.fog`).
// Formeln und GLSL stehen in `atmosphere-model.ts`; hier die gemeinsamen Uniforms (ein Objekt für alle Materialien, per Referenz)
// und das Einhängen in die Shader von three. Läuft ohne `USE_FOG`: `#include <fog_fragment>` wird ersetzt, `scene.fog` bleibt leer.
//
// Rolle 'surface': Boden, Bäume, Bildtafeln, Kulisse (später Gebäude, Lifte, Gäste); Rolle 'sky': Himmelskuppel. Beide rechnen die
// Himmelsfarbe mit derselben Funktion `atmoSky`, daher ist ein Punkt mit Randfaktor 1 genau so hell wie der Himmel dahinter.
import * as THREE from 'three';
import { ownedRects, type LandState } from '../core/land';
import {
  type AtmosphereParams,
  DEFAULT_ATMOSPHERE_PARAMS,
  ATMOSPHERE_FRAGMENT_GLSL,
  ATMOSPHERE_VERTEX_GLSL,
  LAND_RECT_SLOTS,
  PROFILE_HAZE_STRENGTH,
} from './atmosphere-model';
import { CLOUD_COVER, PANORAMA_LAYERS, SKY_EXTRAS_EDGE_START, type PanoramaSpec } from './sky-model';

export type AtmosphereRole = 'surface' | 'sky';

/** Leere Plätze der Rechteckliste liegen weit weg. */
const FAR = 1e7;
const landRects: THREE.Vector4[] = Array.from({ length: LAND_RECT_SLOTS }, () => new THREE.Vector4(FAR, FAR, FAR, FAR));
/** Rechtecke des eigenen Landes (x0, z0, x1, z1); auch der Profil-Shader (R4) schraffiert damit ungekauftes Land. */
export const landRectsUniform = { value: landRects };

const D = DEFAULT_ATMOSPHERE_PARAMS;

/** Gemeinsame Uniforms aller Materialien (Farben in sRGB-Kodierung; gemischt wird vor dem Tone-Mapping, siehe `FRAGMENT_SURFACE`). */
export const atmosphereUniforms = {
  uLandRects: landRectsUniform,
  uAtmoSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uAtmoHaze: { value: new THREE.Vector3(0.71, 0.83, 0.93) },
  uAtmoSunHaze: { value: new THREE.Vector3(1, 0.94, 0.86) },
  uAtmoSkyLow: { value: new THREE.Vector3(0.61, 0.78, 0.94) },
  uAtmoZenith: { value: new THREE.Vector3(0.25, 0.53, 0.82) },
  uAtmoBase: { value: 0 },
  uAtmoStrength: { value: 1 },
  /** (σ0, 1/H0, σ1, 1/H1): Dichte am Talboden (1/m) und Kehrwert der Skalenhöhe (1/m) von Talnebel und Dunst. */
  uAtmoFog: { value: new THREE.Vector4(D.valleyDensity, 1 / D.valleyHeight, D.hazeDensity, 1 / D.hazeHeight) },
  /** (Anteil nah, Abstand nah, Anteil fern, Abstand fern): Randfaktor auf ungekauftem Land. */
  uAtmoEdge: { value: new THREE.Vector4(D.edgeNearAmount, D.edgeNearDistance, D.edgeFarAmount, D.edgeFarDistance) },
  /** (Länge der Endrampe hinter dem Kartenende, Einsatz-Abstand fürs eigene Land, Sonnenstreuung Stärke, Potenz). */
  uAtmoRamp: { value: new THREE.Vector4(D.edgeFull, D.landFade, D.sunHazeStrength, D.sunHazePower) },
  /** W6b: Sonnenfarbe (sRGB-Kodierung) für Scheibe und Fernberge. */
  uSkySun: { value: new THREE.Vector3(1, 0.93, 0.8) },
  /** W6b: (Windversatz x, z in m, Detail 0/1, Bedeckung). */
  uSkyCloud: { value: new THREE.Vector4(0, 0, 1, CLOUD_COVER) },
  /** W6b: Fernberge je Kette (Grundhöhe, Spanne, Zuschlag Gipfelseite, Abschlag Talseite), Frequenzen, Phasen. */
  uPanoRidge: { value: PANORAMA_LAYERS.map(() => new THREE.Vector4()) },
  uPanoFreq: { value: PANORAMA_LAYERS.map(() => new THREE.Vector4()) },
  uPanoPhase: { value: PANORAMA_LAYERS.map(() => new THREE.Vector4()) },
  /** W6b: (Fuß, Einblendhöhe, Schneegrenze in m, aktiv 0/1); ohne Kulisse (Tests, Menü) keine Fernberge. */
  uPanoMisc: { value: new THREE.Vector4(0, 1, 0, 0) },
  /**
   * G4/G5: Dunst ohne Landgrenze (σ Morgennebel, 1/H Morgennebel, σ Wetterdunst, 1/H Wetterdunst), siehe `atmosphere-model.ts`;
   * Dichte 0 = aus (Standard, Bild wie vorher). Gesetzt in `updateWeatherAtmosphere`.
   */
  uAtmoMist: { value: new THREE.Vector4(0, 1 / 140, 0, 1 / 2500) },
  /** G4: Wolkenschatten am Boden (Stärke 0 = aus, Bedeckung 0 bis 1), siehe `skyCloudShade` in `sky-model.ts`. */
  uAtmoCloudShadow: { value: new THREE.Vector2(0, 0.45) },
  /** G5: Sichtbarkeit der Sonne am Himmel (Scheibe, Glanz, Horizontglanz): 1 = sonnig, bedeckt weniger. */
  uSkySunVis: { value: 1 },
};

/** Schreibt Parameter in die Uniforms (Dichten als Kehrwert der Höhe, wie im GLSL). */
function applyParams(p: Readonly<AtmosphereParams>): void {
  atmosphereUniforms.uAtmoFog.value.set(p.valleyDensity, 1 / p.valleyHeight, p.hazeDensity, 1 / p.hazeHeight);
  atmosphereUniforms.uAtmoEdge.value.set(p.edgeNearAmount, p.edgeNearDistance, p.edgeFarAmount, p.edgeFarDistance);
  atmosphereUniforms.uAtmoRamp.value.set(p.edgeFull, p.landFade, p.sunHazeStrength, p.sunHazePower);
}

/** Liest die Parameter aus den Uniforms zurück. */
export function getAtmosphereParams(): AtmosphereParams {
  const fog = atmosphereUniforms.uAtmoFog.value;
  const edge = atmosphereUniforms.uAtmoEdge.value;
  const ramp = atmosphereUniforms.uAtmoRamp.value;
  return {
    valleyDensity: fog.x,
    valleyHeight: 1 / fog.y,
    hazeDensity: fog.z,
    hazeHeight: 1 / fog.w,
    edgeNearAmount: edge.x,
    edgeNearDistance: edge.y,
    edgeFarAmount: edge.z,
    edgeFarDistance: edge.w,
    edgeFull: ramp.x,
    landFade: ramp.y,
    sunHazeStrength: ramp.z,
    sunHazePower: ramp.w,
  };
}

/** Ändert einzelne Parameter (die übrigen bleiben), wirkt sofort in allen Materialien. */
export function setAtmosphereParams(change: Partial<AtmosphereParams>): void {
  applyParams({ ...getAtmosphereParams(), ...change });
}

/** Setzt alle Parameter auf die Konstanten aus `atmosphere-model.ts` zurück. */
export function resetAtmosphereParams(): void {
  applyParams(DEFAULT_ATMOSPHERE_PARAMS);
}

/** Übernimmt den Landbesitz (beim Start der Sitzung und nach jedem Kauf). */
export function setAtmosphereLand(land: Pick<LandState, 'blocks'> | undefined): void {
  const rects = ownedRects(land);
  landRects.forEach((vector, index) => {
    const rect = rects[index];
    if (rect) vector.set(rect.x0, rect.z0, rect.x1, rect.z1);
    else vector.set(FAR, FAR, FAR, FAR);
  });
}

/** Licht des Tages, wie `SunState` in src/app/lighting.ts. */
export interface AtmosphereLight {
  direction: THREE.Vector3;
  haze: THREE.Color;
  sunHaze: THREE.Color;
  skyLow: THREE.Color;
  zenith: THREE.Color;
  /** Farbe der Sonne (W6b: Scheibe und Licht auf den Fernbergen); ohne Angabe bleibt die vorige. */
  sunColor?: THREE.Color;
}

const rgb = { r: 0, g: 0, b: 0 };
const setColor = (target: THREE.Vector3, color: THREE.Color): void => {
  color.getRGB(rgb, THREE.SRGBColorSpace);
  target.set(rgb.r, rgb.g, rgb.b);
};

/** Übernimmt Sonnenrichtung und Tagesfarben; `baseY` = Talboden (Bezug der Schichthöhen). */
export function updateAtmosphere(light: AtmosphereLight, baseY: number): void {
  atmosphereUniforms.uAtmoSunDir.value.copy(light.direction).normalize();
  setColor(atmosphereUniforms.uAtmoHaze.value, light.haze);
  setColor(atmosphereUniforms.uAtmoSunHaze.value, light.sunHaze);
  setColor(atmosphereUniforms.uAtmoSkyLow.value, light.skyLow);
  setColor(atmosphereUniforms.uAtmoZenith.value, light.zenith);
  atmosphereUniforms.uAtmoBase.value = baseY;
  if (light.sunColor) setColor(atmosphereUniforms.uSkySun.value, light.sunColor);
}

/**
 * W6b: Detail des Himmels (1 = „mittel“/„hoch“, 0 = „niedrig“, siehe `skyDetailFor`) und Windversatz der Wolken (m, `cloudOffset`);
 * G5: Wolkendecke des Wetters (Standard `CLOUD_COVER`).
 */
export function updateSky(detail: number, cloudX: number, cloudZ: number, cover: number = CLOUD_COVER): void {
  const cloud = atmosphereUniforms.uSkyCloud.value;
  cloud.set(cloudX, cloudZ, skyExtrasOn ? detail : 0, skyExtrasOn ? cover : 0);
}

/**
 * G4/G5: Dunst ohne Landgrenze und Wolkenschatten. `morningDensity`/`mistDensity` in 1/m am Talboden, Höhen in m, `cloudShadow`
 * Stärke 0 bis 1, `shadowCover` Anteil des Bodens unter Wolken (0 bis 1). Ohne Wolken (`setSkyExtras(false)`) keine Wolkenschatten.
 */
export function updateWeatherAtmosphere(morningDensity: number, morningHeight: number, mistDensity: number, mistHeight: number, cloudShadow: number, shadowCover = 0.45, sunVisibility = 1): void {
  atmosphereUniforms.uSkySunVis.value = Math.min(1, Math.max(0, sunVisibility));
  atmosphereUniforms.uAtmoMist.value.set(Math.max(0, morningDensity), 1 / Math.max(1, morningHeight), Math.max(0, mistDensity), 1 / Math.max(1, mistHeight));
  atmosphereUniforms.uAtmoCloudShadow.value.set(skyExtrasOn ? Math.max(0, cloudShadow) : 0, Math.min(1, Math.max(0, shadowCover)));
}

let skyExtrasOn = true;

/** Leistungstest: Wolken, Sonne und Fernberge ein- oder ausschalten (überstimmt `updateSky`: Wolkendecke und Detail 0; Standard an). */
export function setSkyExtras(enabled: boolean): void {
  skyExtrasOn = enabled;
}

/** W6b: Fernberge aus dem Seed (`panoramaSpec`) übernehmen; null schaltet sie ab. */
export function setAtmospherePanorama(spec: PanoramaSpec | null): void {
  const u = atmosphereUniforms;
  if (!spec) {
    u.uPanoMisc.value.w = 0;
    return;
  }
  PANORAMA_LAYERS.forEach((_, k) => {
    u.uPanoRidge.value[k]!.fromArray(spec.ridge[k]!);
    u.uPanoFreq.value[k]!.fromArray(spec.freq[k]!);
    u.uPanoPhase.value[k]!.fromArray(spec.phase[k]!);
  });
  u.uPanoMisc.value.set(spec.foot, spec.fade, spec.snowLine, 1);
}

/** Höhenprofil (Taste H): schwächerer Dunst; der Randfaktor bleibt voll. */
export function setAtmosphereProfile(active: boolean): void {
  atmosphereUniforms.uAtmoStrength.value = active ? PROFILE_HAZE_STRENGTH : 1;
}

/** Vertex: Weltvektor Kamera → Punkt (gilt für Netze, Instanzen, Bildtafeln und Points, weil `mvPosition` überall der Ort im Blickraum ist). */
const VERTEX_RAY = 'vAtmoRay = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;';
const VERTEX_EDGE = 'vec2 atmoEdgeLand = atmoEdge( cameraPosition.xz + vAtmoRay.xz );\nvAtmoEdge = atmoEdgeLand.x;\nvAtmoLand = atmoEdgeLand.y;';

// Bildweg W1a: Die Mischung sitzt vor `#include <tonemapping_fragment>`. Dort ist `gl_FragColor` in beiden Bildwegen linear und
// noch nicht tonegemappt (direkt auf den Bildschirm wie in den Zwischenpuffer des EffectComposers); so sieht jede Qualitätsstufe
// gleich aus und auch Dunst und Himmel gehen durch das Tone-Mapping. Gemischt wird wie bisher in sRGB-Kodierung (Hin- und
// Rückweg über die Übertragungsfunktionen von three), damit Dunst und Himmel ihre abgestimmten Werte behalten.
const FRAGMENT_SURFACE = `vec3 atmoDir = normalize( vAtmoRay );
float atmoT = mix( 1.0, atmoTransmittance( cameraPosition.y, vAtmoRay ), vAtmoLand ) * atmoMistTransmittance( cameraPosition.y, vAtmoRay );
vec3 atmoColor = sRGBTransferOETF( vec4( max( gl_FragColor.rgb, vec3( 0.0 ) ) * skyCloudShade( cameraPosition + vAtmoRay ), 1.0 ) ).rgb;
atmoColor = mix( atmoHaze( atmoDir ), atmoColor, atmoT );
if ( vAtmoEdge > 0.0 ) atmoColor = mix( atmoColor, atmoSkyWith( atmoDir, smoothstep( ${SKY_EXTRAS_EDGE_START.toFixed(2)}, 1.0, vAtmoEdge ) ), vAtmoEdge );
gl_FragColor.rgb = sRGBTransferEOTF( vec4( atmoColor, 1.0 ) ).rgb;`;
const FRAGMENT_SKY = `vec3 atmoDir = normalize( vAtmoRay );
gl_FragColor.rgb = sRGBTransferEOTF( vec4( atmoSky( atmoDir ), 1.0 ) ).rgb;`;

/**
 * Hängt den Baustein an ein Material (immer zuletzt: ein schon gesetztes `onBeforeCompile` läuft zuerst, sein Programm-Schlüssel
 * bleibt Teil des neuen). Der Baustein setzt hinter `#include <fog_vertex>` an, mischt vor `#include <tonemapping_fragment>`
 * und entfernt `#include <fog_fragment>` (läuft ohne `scene.fog`).
 */
export function installAtmosphere(material: THREE.Material, role: AtmosphereRole): void {
  const previous = material.onBeforeCompile;
  // Schlüssel jetzt festhalten (der Standardschlüssel ist der Text von `onBeforeCompile`, der gleich ersetzt wird).
  const previousKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    if (!shader.vertexShader.includes('#include <fog_vertex>') || !shader.fragmentShader.includes('#include <tonemapping_fragment>')) {
      console.warn(`installAtmosphere: Anker fehlt im Shader von ${material.type}, Nebel wirkungslos`);
    }
    Object.assign(shader.uniforms, atmosphereUniforms);
    const surface = role === 'surface';
    const vertexHead = `#include <common>\nvarying highp vec3 vAtmoRay;${surface ? ATMOSPHERE_VERTEX_GLSL : ''}`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', vertexHead)
      .replace('#include <fog_vertex>', `#include <fog_vertex>\n${VERTEX_RAY}${surface ? `\n${VERTEX_EDGE}` : ''}`);
    const fragmentHead = `#include <common>
${surface ? '' : '#define ATMO_SKY\n'}varying highp vec3 vAtmoRay;
${surface ? 'varying float vAtmoEdge;\nvarying float vAtmoLand;\n' : ''}${ATMOSPHERE_FRAGMENT_GLSL}`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', fragmentHead)
      .replace('#include <tonemapping_fragment>', `${surface ? FRAGMENT_SURFACE : FRAGMENT_SKY}\n#include <tonemapping_fragment>`)
      .replace('#include <fog_fragment>', '');
  };
  material.customProgramCacheKey = () => `${previousKey}|atmo-${role}`;
}

/**
 * Nur im Entwicklungsmodus: Regler in der Browser-Konsole.
 *   __atmosphere.get()                      aktuelle Werte (Parameter plus `strength`)
 *   __atmosphere.set({ valleyDensity: 1e-4, edgeFull: 900 })   einzelne Werte ändern, wirkt sofort
 *   __atmosphere.reset()                    alle Werte auf die Standardwerte
 * Parameter (Einheit, Standard):
 *   valleyDensity (1/m, 6e-5)  Talnebel-Dichte am Talboden;   valleyHeight (m, 500)  dessen Skalenhöhe
 *   hazeDensity (1/m, 2e-5)    Dunst-Dichte am Talboden;      hazeHeight (m, 6000)   dessen Skalenhöhe
 *   edgeNearAmount (0..1, 0,3) Randfaktor nach edgeNearDistance (m, 150) Abstand zum eigenen Land
 *   edgeFarAmount (0..1, 0,55) Randfaktor nach edgeFarDistance (m, 900) Abstand zum eigenen Land
 *   edgeFull (m, 600)          Länge der Endrampe hinter dem Kartenende bis Randfaktor 1
 *   landFade (m, 500)          Abstand zum eigenen Land, ab dem Talnebel und Dunst voll wirken (0 auf eigenem Land)
 *   sunHazeStrength (0..1, 0,55) Stärke der Sonnenstreuung;   sunHazePower (6)  Enge (Potenz des Kosinus)
 *   strength (1)               Faktor auf alle Dichten (`uAtmoStrength`; das Höhenprofil setzt ihn selbst auf 0,4)
 * Die Uniforms selbst (Farben, Sonne usw.) hängen als `__atmosphere.uniforms`.
 */
export interface AtmosphereDevApi {
  get(): AtmosphereParams & { strength: number };
  set(change: Partial<AtmosphereParams & { strength: number }>): void;
  reset(): void;
  uniforms: typeof atmosphereUniforms;
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  const api: AtmosphereDevApi = {
    get: () => ({ ...getAtmosphereParams(), strength: atmosphereUniforms.uAtmoStrength.value }),
    set: ({ strength, ...params }) => {
      setAtmosphereParams(params);
      if (strength !== undefined) atmosphereUniforms.uAtmoStrength.value = strength;
    },
    reset: () => {
      resetAtmosphereParams();
      atmosphereUniforms.uAtmoStrength.value = 1;
    },
    uniforms: atmosphereUniforms,
  };
  (window as unknown as { __atmosphere?: AtmosphereDevApi }).__atmosphere = api;
}
