// Licht und Himmel: sonniger Wintertag. Warmes Sonnenlicht auf kühlem Schnee, Schatten nur
// im Umkreis des Blickpunkts (die Schattenkarte folgt der Kamera, sonst wäre sie bei 4 km Karte unscharf).
import * as THREE from 'three';
import { CLOSE_SECONDS, dayNumber, OPEN_SECONDS, secondsOfDay } from '../core/day';
import type { Terrain } from '../core/terrain';
import { installAtmosphere, updateAtmosphere, updateSky, updateWeatherAtmosphere } from '../render/atmosphere';
import { cloudOffset, skyDetailFor } from '../render/sky-model';
import { forcedWeather, setCurrentWeather } from '../render/weather';
import {
  MORNING_FOG_DENSITY,
  MORNING_FOG_HEIGHT,
  morningFogAmount,
  morningFogStrength,
  stepWeatherLook,
  WEATHER_LOOKS,
  weatherForDay,
  weatherLookForDay,
  type WeatherKind,
  type WeatherLook,
} from '../render/weather-model';
import {
  daylightAt,
  weatherDaylight,
  type WeatherLight,
  NEAR_CASCADE_DEPTH,
  NEAR_CASCADE_FADE,
  NEAR_CASCADE_LEAD,
  NEAR_CASCADE_MAP_SIZE,
  NEAR_CASCADE_NEAR,
  NEAR_CASCADE_RANGE,
  NEAR_SHADOW_NORMAL_BIAS,
  nearCascadeFar,
  nearCascadeTexel,
  nearShadowBias,
  snapToLightTexels,
  type Vec3Tuple,
} from './lighting-model';
import { effectiveGraphics } from './graphics-profile';
import { getSettings, onSettingsChange } from './settings';

/**
 * Tiefenpuffer der Hauptkamera (Maßstab): 24 Bit ohne Log-Tiefe, Auflösung ≈ z² / (near · 1,7e7). Mit near 4 statt 1 ist
 * sie viermal feiner (bei 1.000 m ≈ 1,5 cm, bei 3.000 m ≈ 13 cm), damit dünne Aufleger (Pistenband, Spur) nicht flackern.
 * Dagegen ändert eine kleinere Fernebene die Auflösung kaum; sie wird nur so weit gesenkt, wie die Szene es zulässt.
 * Weiteste Sicht: Zielpunkt bis 1.000 m hinter dem Kartenrand, Abstand höchstens 1,4 · Kartentiefe (5.600 m),
 * dahinter die Kartendiagonale (≈ 7.200 m) plus Kulissenring 1.200 m: ≈ 14.000 m, im Extremfall ≈ 15.400 m, dort
 * ist alles im Dunst. `far` = 3 · längste Kartenseite (18.000 m) enthält das mit Reserve.
 */
export const CAMERA_NEAR = 4;
export function cameraFar(terrain: Pick<Terrain, 'width' | 'depth'>): number {
  return Math.max(terrain.width, terrain.depth) * 3;
}
/** Radius der Himmelskuppel: knapp innerhalb der Fernebene (sonst schneidet sie die Kuppel ab). */
export function skyDomeRadius(far: number): number {
  return far * 0.9;
}

/**
 * Himmelskuppel: ohne Vertexfarben, die Farbe kommt je Pixel aus der Blickrichtung über den Baustein aus
 * src/render/atmosphere.ts (dieselbe Formel wie der Dunst auf dem Boden, daher keine Kante zwischen Kulisse und Himmel).
 * Inzwischen zeigt dieselbe Formel Sonne, Glanz, Wolken und Fernberge (src/render/sky-model.ts); die Kuppel selbst bleibt ein Netz.
 */
function createSkyDome(radius: number): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(radius, 24, 16);
  const material = new THREE.MeshBasicMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
  installAtmosphere(material, 'sky');
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  mesh.name = 'sky-dome';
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
  /** Himmelslicht (HemisphereLight): Farbe von oben, Schneereflexion von unten, Stärke. */
  skyColor: THREE.Color;
  groundColor: THREE.Color;
  skyIntensity: number;
  /** Dunstfarbe (Horizont, Nebel), Dunst zur Sonne hin, Himmel knapp über dem Dunst und im Zenit. */
  haze: THREE.Color;
  sunHaze: THREE.Color;
  skyLow: THREE.Color;
  zenith: THREE.Color;
}

const HAZE_BASE = new THREE.Color(0xb4d4ee);
const HAZE_LOW = new THREE.Color(0xf2cdb4);
const SUN_HAZE_HIGH = new THREE.Color(0xfff0dc);
const SUN_HAZE_LOW = new THREE.Color(0xffcfa0);
const SKY_LOW = new THREE.Color(0x9cc8f0);
const ZENITH_HIGH = new THREE.Color(0x3f86d0);
const ZENITH_LOW = new THREE.Color(0x5a8cc8);
/** G5: Farben unter geschlossener Wolkendecke (Dunst, Himmel knapp über dem Dunst, Zenit): helles, leicht kühles Grau. */
const OVERCAST_HAZE = new THREE.Color(0xd3d9e0);
const OVERCAST_SKY_LOW = new THREE.Color(0xcdd3db);
const OVERCAST_ZENITH = new THREE.Color(0xa9b3bf);

const SUNNY: WeatherLight = { sun: 1, sky: 1, gray: 0 };

/**
 * Sonnenstand und Lichtfarben zum Anteil `f` des Skitags (rein, ohne Szene). `weather`: Faktoren des Wetters auf Licht und
 * Farben; ohne Angabe sonnig (unverändert wie vor G5).
 */
export function sunAt(f: number, out: SunState, weather: WeatherLight = SUNNY): SunState {
  // Höhe: Sinusbogen über den Tag; Tiefe der Sonne `low` = 1 an den Rändern, 0 mittags.
  const arc = Math.sin(Math.PI * f);
  const low = 1 - arc;
  const elevation = (SUN_ELEVATION_LOW + (SUN_ELEVATION_HIGH - SUN_ELEVATION_LOW) * arc) * DEG;
  const azimuth = (SUN_AZIMUTH_MORNING + (SUN_AZIMUTH_EVENING - SUN_AZIMUTH_MORNING) * f) * DEG;
  out.direction.set(Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.cos(azimuth)).normalize();
  // Lichtfarben und Stärken aus `lighting-model.ts` (linear, wie `THREE.Color` intern rechnet).
  const light = weatherDaylight(daylightAt(f), weather);
  out.sunColor.setRGB(light.sunColor[0], light.sunColor[1], light.sunColor[2]);
  out.sunIntensity = light.sunIntensity;
  out.skyColor.setRGB(light.skyColor[0], light.skyColor[1], light.skyColor[2]);
  out.groundColor.setRGB(light.groundColor[0], light.groundColor[1], light.groundColor[2]);
  out.skyIntensity = light.skyIntensity;
  out.haze.copy(HAZE_BASE).lerp(HAZE_LOW, low * 0.8);
  out.sunHaze.copy(SUN_HAZE_HIGH).lerp(SUN_HAZE_LOW, low);
  out.skyLow.copy(SKY_LOW);
  out.zenith.copy(ZENITH_HIGH).lerp(ZENITH_LOW, low);
  const gray = Math.min(1, Math.max(0, weather.gray));
  if (gray > 0) {
    out.haze.lerp(OVERCAST_HAZE, gray);
    out.sunHaze.lerp(OVERCAST_HAZE, gray);
    out.skyLow.lerp(OVERCAST_SKY_LOW, gray);
    out.zenith.lerp(OVERCAST_ZENITH, gray);
  }
  return out;
}

export const SHADOW_BIAS = -0.0006;
export const SHADOW_NORMAL_BIAS = 0.25;

/** Kennung des Kaskaden-Zusatzes im Shader-Baustein (verhindert doppeltes Einsetzen). */
const CASCADE_MARK = '// ski-sim: Schattenkaskaden';
/** Stelle im three-Baustein `lights_fragment_begin`, an der der Schatten des Richtungslichts `i` berechnet wird. */
export const CASCADE_ANCHOR = `#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];`;
/**
 * Schattenkaskaden: Mit zwei schattenwerfenden Richtungslichtern ist Licht 0 die Sonne (ferne Karte) und Licht 1 die nahe
 * Karte ohne eigenes Licht (Stärke 0). Für die Sonne nimmt der Shader innerhalb der nahen Karte deren Schatten, am Rand
 * überblendet (`NEAR_CASCADE_FADE`), sonst den fernen; der Schatten von Licht 1 wird nicht ausgewertet. Mit einer Karte
 * (mittel, niedrig, ohne Schatten) bleibt three unverändert. Die Reihenfolge der Lichter: three sortiert Schattenwerfer nach vorn,
 * bei Gleichstand stabil in Szenenreihenfolge; deshalb kommt die nahe Karte nach der Sonne in die Szene.
 */
const CASCADE_BRANCH = `${CASCADE_MARK}
		#if defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 1 )
		#if ( UNROLLED_LOOP_INDEX == 0 )
		if ( directLight.visible && receiveShadow ) {
			vec4 skiNearCoord = vDirectionalShadowCoord[ 1 ];
			vec3 skiNear = skiNearCoord.xyz / skiNearCoord.w;
			vec2 skiEdge = min( skiNear.xy, 1.0 - skiNear.xy );
			float skiNearWeight = smoothstep( 0.0, ${NEAR_CASCADE_FADE.toFixed(4)}, min( skiEdge.x, skiEdge.y ) ) * step( skiNear.z, 1.0 ) * step( 0.0, skiNear.z );
			float skiShadow = 1.0;
			if ( skiNearWeight < 1.0 ) {
				DirectionalLightShadow skiFarLight = directionalLightShadows[ 0 ];
				skiShadow = getShadow( directionalShadowMap[ 0 ], skiFarLight.shadowMapSize, skiFarLight.shadowIntensity, skiFarLight.shadowBias, skiFarLight.shadowRadius, vDirectionalShadowCoord[ 0 ] );
			}
			if ( skiNearWeight > 0.0 ) {
				DirectionalLightShadow skiNearLight = directionalLightShadows[ 1 ];
				float skiNearShadow = getShadow( directionalShadowMap[ 1 ], skiNearLight.shadowMapSize, skiNearLight.shadowIntensity, skiNearLight.shadowBias, skiNearLight.shadowRadius, vDirectionalShadowCoord[ 1 ] );
				skiShadow = mix( skiShadow, skiNearShadow, skiNearWeight );
			}
			directLight.color *= skiShadow;
		}
		#endif
		#elif defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
		directionalLightShadow = directionalLightShadows[ i ];`;

/**
 * Setzt den Kaskaden-Zweig einmal in `THREE.ShaderChunk.lights_fragment_begin` ein (gilt für alle beleuchteten Materialien, ohne
 * `onBeforeCompile`; muss vor dem ersten Übersetzen laufen). Gibt false zurück, wenn three die Stelle nicht mehr enthält.
 */
export function installCascadeShadowChunk(): boolean {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  if (chunk.includes(CASCADE_MARK)) return true;
  if (!chunk.includes(CASCADE_ANCHOR)) return false;
  THREE.ShaderChunk.lights_fragment_begin = chunk.replace(CASCADE_ANCHOR, CASCADE_BRANCH);
  return true;
}

export interface Lighting {
  /** `riderX`/`riderZ`: Position des Fahrers im Fahrmodus (sonst null); die nahe Schattenkarte folgt ihm. */
  update(time: number, frameSeconds: number, riderX?: number | null, riderZ?: number | null): void;
  dispose(): void;
}

/**
 * Wetter des Tags: erzwungen (Dev-Haken `__weather`), „immer sonnig“ oder fest aus Seed und Tagesnummer. Das Aussehen trägt den
 * Morgennebel-Faktor des Tags.
 */
export function weatherTarget(seed: number, time: number, alwaysSunny: boolean, forced: WeatherKind | null): { kind: WeatherKind; look: WeatherLook } {
  const day = dayNumber(time);
  if (forced) {
    const look = { ...WEATHER_LOOKS[forced] };
    look.morningFog *= morningFogStrength(seed, day);
    return { kind: forced, look };
  }
  return { kind: alwaysSunny ? 'sunny' : weatherForDay(seed, day), look: weatherLookForDay(seed, day, alwaysSunny) };
}

/** `seed`: Seed der Welt (Wetter je Tag). */
export function createLighting(scene: THREE.Scene, renderer: THREE.WebGLRenderer, terrain: Terrain, camera: THREE.Camera, seed = 0): Lighting {
  const cascadesReady = installCascadeShadowChunk();
  if (!cascadesReady) console.warn('Schattenkaskaden: Stelle im Shader-Baustein nicht gefunden, nur eine Schattenkarte.');
  // Rückfall hinter der Kuppel: die Dunstfarbe des Tages. `scene.fog` bleibt leer (Nebel kommt aus dem Baustein).
  const background = new THREE.Color(HAZE_BASE);
  scene.background = background;
  // Himmelskuppel: Farbe je Blickrichtung aus dem Dunst-Baustein, folgt der Kamera, ohne Tiefenschreiben.
  const dome = createSkyDome(skyDomeRadius(cameraFar(terrain)));
  scene.add(dome);
  // Himmelslicht: kühles Blau von oben, helle Schneereflexion von unten; Farben und Stärke setzt `applySun`.
  const hemisphere = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  scene.add(hemisphere);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  // Sonne steht schräg im Süden: lange Schatten ergeben Form an Hängen und Bäumen.
  const sunState: SunState = {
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
  };
  const direction = sunState.direction;
  /** Geglätteter Tagesanteil: beim Nachtsprung (16:30 → 8:30) gleitet das Licht zurück statt zu springen. */
  let shownFraction = -1;
  /** Anzeigezeit der Wolken (s, Summe der Bildzeiten; keine Uhr): der Wind schiebt sie gemächlich weiter, auch in der Pause. */
  let cloudSeconds = 0;
  let skyDetail = 1;
  /** Gezeigtes Wetter: gleitet zum Wetter des Tags (`stepWeatherLook`), damit der Nachtsprung nicht springt. */
  let weatherShown: WeatherLook | null = null;
  let goal: { kind: WeatherKind; look: WeatherLook } = { kind: 'sunny', look: WEATHER_LOOKS.sunny };
  let goalKey = '';
  const applySun = (f: number, weather: WeatherLight): void => {
    sunAt(f, sunState, weather);
    sun.color.copy(sunState.sunColor);
    sun.intensity = sunState.sunIntensity;
    hemisphere.color.copy(sunState.skyColor);
    hemisphere.groundColor.copy(sunState.groundColor);
    hemisphere.intensity = sunState.skyIntensity;
    background.copy(sunState.haze);
    updateAtmosphere(sunState, terrain.minHeight);
  };
  sun.position.copy(direction).multiplyScalar(terrain.depth);
  scene.add(sun, sun.target);
  // Nahe Schattenkarte (nur „hoch“): Richtungslicht ohne eigenes Licht (Stärke 0), nur für die Schattenkarte. Muss nach der
  // Sonne in der Szene stehen (Index 1 im Shader, siehe `CASCADE_BRANCH`).
  const near = new THREE.DirectionalLight(0xffffff, 0);
  near.name = 'shadow-near-cascade';
  near.visible = false;
  near.shadow.mapSize.set(NEAR_CASCADE_MAP_SIZE, NEAR_CASCADE_MAP_SIZE);
  near.shadow.bias = nearShadowBias();
  near.shadow.normalBias = NEAR_SHADOW_NORMAL_BIAS;
  const nearCamera = near.shadow.camera;
  nearCamera.left = -NEAR_CASCADE_RANGE;
  nearCamera.right = NEAR_CASCADE_RANGE;
  nearCamera.top = NEAR_CASCADE_RANGE;
  nearCamera.bottom = -NEAR_CASCADE_RANGE;
  nearCamera.near = NEAR_CASCADE_NEAR;
  nearCamera.far = nearCascadeFar();
  nearCamera.updateProjectionMatrix();
  scene.add(near, near.target);

  const previousShadows = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = true;
  // PCFSoftShadowMap gibt es in three 0.187 nicht mehr (fällt auf PCF zurück); Weichheit nur über `shadow.radius`.
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Maßstab: Objekte sind real klein (Station ≈ 6–8 m, Hütte ≈ 8 m). normalBias schiebt den Empfänger entlang seiner Normale
  // (m); 0,6 war größer als viele Details, 0,25 bleibt unter dem Texel (0,37–0,74 m) und genügt gegen Streifen bei steiler Sonne.
  // bias ist relativ zur Tiefe der Schattenkamera (8.000 m): −0,0006 ≈ 4,8 m, unverändert (hält die flache Morgensonne ruhig).
  sun.shadow.bias = SHADOW_BIAS;
  sun.shadow.normalBias = SHADOW_NORMAL_BIAS;
  const shadowCamera = sun.shadow.camera;
  shadowCamera.near = 1;
  shadowCamera.far = terrain.depth * 2;
  /** Halbe Kantenlänge des beschatteten Bereichs und Texelgröße; ändern sich mit der Qualitätsstufe (Einstellungen). */
  let shadowRange = 0;
  let step = 0;
  let shadowsOn = false;
  let cascadesOn = false;
  const applyGraphics = (): void => {
    const settings = getSettings();
    const graphics = effectiveGraphics(settings);
    const profile = graphics.profile;
    shadowsOn = graphics.shadows !== 'off';
    skyDetail = skyDetailFor(settings.quality);
    sun.castShadow = shadowsOn;
    // Zwei Kaskaden nur auf „hoch“; Umschalten ändert die Zahl der Schattenlichter (Shader werden einmal neu übersetzt).
    cascadesOn = cascadesReady && graphics.shadows === 'cascade';
    near.visible = cascadesOn;
    near.castShadow = cascadesOn;
    if (!cascadesOn) {
      near.shadow.map?.dispose();
      near.shadow.map = null;
    }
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
  const nearCenter: Vec3Tuple = [0, 0, 0];
  const nearSnapped: Vec3Tuple = [0, 0, 0];
  const toSun: Vec3Tuple = [0, 0, 0];
  const nearTexel = nearCascadeTexel();
  const middleHeight = (terrain.minHeight + terrain.maxHeight) / 2;
  return {
    update(time, frameSeconds, riderX = null, riderZ = null) {
      const target = dayFraction(time);
      shownFraction = shownFraction < 0 ? target : shownFraction + (target - shownFraction) * (1 - Math.exp(-frameSeconds * 2));
      // Ziel nur neu rechnen, wenn sich Tag, Schalter oder Dev-Wetter ändern (keine Objekte je Bild).
      const alwaysSunny = getSettings().weather === 'sunny';
      const forced = forcedWeather();
      const key = `${dayNumber(time)}|${alwaysSunny ? 1 : 0}|${forced ?? ''}`;
      if (key !== goalKey) {
        goal = weatherTarget(seed, time, alwaysSunny, forced);
        goalKey = key;
      }
      weatherShown = weatherShown ? stepWeatherLook(weatherShown, goal.look, frameSeconds) : { ...goal.look };
      setCurrentWeather(goal.kind, weatherShown);
      applySun(shownFraction, weatherShown);
      cloudSeconds += Math.max(0, frameSeconds);
      const [cloudX, cloudZ] = cloudOffset(cloudSeconds);
      updateSky(skyDetail, cloudX, cloudZ, weatherShown.cloudCover);
      // Talnebel am Morgen (8:30 dicht, bis 10:30 aufgelöst) und Wetterdunst, beide ohne Landgrenze. Die Uhrzeit kommt aus dem
      // geglätteten Tagesanteil (wie das Licht), damit der Nebel beim Nachtsprung einblendet statt in einem Bild zu erscheinen.
      // Schalter „Morgennebel und Wolkenschatten“ aus: beides 0.
      const skyEffects = getSettings().skyEffects;
      const shownClock = OPEN_SECONDS + shownFraction * (CLOSE_SECONDS - OPEN_SECONDS);
      const morning = skyEffects ? MORNING_FOG_DENSITY * weatherShown.morningFog * morningFogAmount(shownClock) : 0;
      updateWeatherAtmosphere(morning, MORNING_FOG_HEIGHT, weatherShown.mist, weatherShown.mistHeight, skyEffects ? weatherShown.cloudShadow : 0, weatherShown.shadowCover, 1 - weatherShown.gray);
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
      if (!cascadesOn) return;
      // Nahe Karte: im Fahrmodus um den Fahrer (etwas voraus in Blickrichtung), sonst um den Blickpunkt; im Lichtraum auf ganze
      // Texel eingerastet (die Karte steht beim Fahren still und springt nur um ganze Texel).
      if (riderX !== null && riderZ !== null) {
        const flat = Math.hypot(forward.x, forward.z);
        const ahead = flat > 1e-3 ? NEAR_CASCADE_LEAD / flat : 0;
        nearCenter[0] = riderX + forward.x * ahead;
        nearCenter[2] = riderZ + forward.z * ahead;
        nearCenter[1] = terrain.heightAt(nearCenter[0], nearCenter[2]);
      } else {
        nearCenter[0] = focus.x;
        nearCenter[1] = focus.y;
        nearCenter[2] = focus.z;
      }
      toSun[0] = direction.x;
      toSun[1] = direction.y;
      toSun[2] = direction.z;
      snapToLightTexels(nearCenter, toSun, nearTexel, nearSnapped);
      near.target.position.set(nearSnapped[0], nearSnapped[1], nearSnapped[2]);
      near.position.copy(near.target.position).addScaledVector(direction, NEAR_CASCADE_DEPTH);
      near.target.updateMatrixWorld();
    },
    dispose() {
      offSettings();
      // Gemeinsame Werte zurück auf sonnig ohne Morgennebel (die Uniforms gelten global).
      updateWeatherAtmosphere(0, MORNING_FOG_HEIGHT, 0, WEATHER_LOOKS.sunny.mistHeight, 0);
      updateSky(skyDetail, 0, 0);
      setCurrentWeather('sunny', WEATHER_LOOKS.sunny);
      scene.remove(hemisphere, sun, sun.target, near, near.target, dome);
      dome.geometry.dispose();
      (dome.material as THREE.Material).dispose();
      sun.shadow.dispose();
      near.shadow.dispose();
      renderer.shadowMap.enabled = previousShadows;
    },
  };
}
