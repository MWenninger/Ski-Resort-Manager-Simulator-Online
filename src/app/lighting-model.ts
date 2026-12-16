// Lichtwerte des Tages und Schattenkaskaden, rein ohne Three.js: Farben als Hex (sRGB), gerechnet wird
// linear wie im Shader. `lighting.ts` setzt diese Werte in Licht und Schattenkarten um; die Tests prüfen Helligkeit und Farbe des
// Schnees über ein kleines Modell des Lambert-Shaders mit Neutral-Tone-Mapping (`snowColor`).

/** Lineares RGB (0..1 und mehr). */
export type Rgb = readonly [number, number, number];

// --- W1b: Licht ---------------------------------------------------------------------------------------------------------------

/** Sonne mittags: leicht gelblich. */
export const SUN_COLOR_NOON = 0xffe6c0;
/** Sonne früh (8:30): warm. */
export const SUN_COLOR_MORNING = 0xffd09a;
/** Sonne spät (16:30): wärmer als morgens (Abendlicht). */
export const SUN_COLOR_EVENING = 0xffb070;
/** Stärke der Sonne mittags und an den Rändern des Tags. */
export const SUN_INTENSITY_NOON = 2.4;
export const SUN_INTENSITY_EDGE = 2.0;

/**
 * Himmelslicht (HemisphereLight) von oben: kühles Blau. Es ist das einzige Licht im Schatten; ein fast weißer Wert (früher 0xe2f0ff)
 * ließ Schnee im Schatten grau wirken, ein satteres Blau bei höherer Stärke macht ihn bläulich-hell.
 */
export const SKY_LIGHT_COLOR_NOON = 0xc4daf7;
/** Am Rand des Tags etwas tiefer blau (die Sonne steht flach, der Himmel trägt mehr). */
export const SKY_LIGHT_COLOR_EDGE = 0xb8d0f4;
/** Licht von unten: Schnee wirft hell und kühl zurück (beleuchtet Wände, Bäume, die Unterseite der Figuren). */
export const SNOW_BOUNCE_COLOR = 0xc8d6e4;
/** Stärke des Himmelslichts mittags und an den Rändern. */
export const SKY_LIGHT_INTENSITY_NOON = 1.85;
export const SKY_LIGHT_INTENSITY_EDGE = 1.75;

/** Licht des Tages zum Anteil `f` (0 = 8:30, 1 = 16:30), linear. */
export interface Daylight {
  sunColor: Rgb;
  sunIntensity: number;
  skyColor: Rgb;
  groundColor: Rgb;
  skyIntensity: number;
}

/** sRGB-Hex nach linearem RGB (wie `THREE.Color.setHex` mit Farbverwaltung). */
export function hexToLinear(hex: number): Rgb {
  const channel = (value: number): number => {
    const c = value / 255;
    return c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4);
  };
  return [channel((hex >> 16) & 255), channel((hex >> 8) & 255), channel(hex & 255)];
}

export function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Tiefe der Sonne: 1 an den Rändern des Tags, 0 mittags (Sinusbogen wie der Sonnenstand). */
export function sunLowness(f: number): number {
  return 1 - Math.sin(Math.PI * Math.min(1, Math.max(0, f)));
}

export function daylightAt(f: number): Daylight {
  const low = sunLowness(f);
  const edgeColor = f < 0.5 ? SUN_COLOR_MORNING : SUN_COLOR_EVENING;
  return {
    sunColor: lerpRgb(hexToLinear(SUN_COLOR_NOON), hexToLinear(edgeColor), low),
    sunIntensity: SUN_INTENSITY_NOON + (SUN_INTENSITY_EDGE - SUN_INTENSITY_NOON) * low,
    skyColor: lerpRgb(hexToLinear(SKY_LIGHT_COLOR_NOON), hexToLinear(SKY_LIGHT_COLOR_EDGE), low),
    groundColor: hexToLinear(SNOW_BOUNCE_COLOR),
    skyIntensity: SKY_LIGHT_INTENSITY_NOON + (SKY_LIGHT_INTENSITY_EDGE - SKY_LIGHT_INTENSITY_NOON) * low,
  };
}

// --- G5: Wetter -----------------------------------------------------------------------------------------------------------------

/** Himmelslicht unter geschlossener Wolkendecke: fast neutrales, leicht kühles Weiß (statt Himmelsblau). */
export const OVERCAST_SKY_LIGHT_COLOR = 0xdde3ea;
/** Sonne durch Wolken: entsättigt (weißlich). */
export const OVERCAST_SUN_COLOR = 0xf2efe8;

/** Licht des Wetters: Faktoren auf Sonne und Himmelslicht, `gray` 0 bis 1 Richtung bedeckt (siehe `render/weather-model.ts`). */
export interface WeatherLight {
  readonly sun: number;
  readonly sky: number;
  readonly gray: number;
}

/** Tageslicht unter dem Wetter: sonnig (1, 1, 0) gibt `light` unverändert zurück. */
export function weatherDaylight(light: Daylight, weather: WeatherLight): Daylight {
  const g = Math.min(1, Math.max(0, weather.gray));
  return {
    sunColor: lerpRgb(light.sunColor, hexToLinear(OVERCAST_SUN_COLOR), g),
    sunIntensity: light.sunIntensity * Math.max(0, weather.sun),
    skyColor: lerpRgb(light.skyColor, hexToLinear(OVERCAST_SKY_LIGHT_COLOR), g),
    groundColor: light.groundColor,
    skyIntensity: light.skyIntensity * Math.max(0, weather.sky),
  };
}

/** Neutral-Tone-Mapping von three (`NeutralToneMapping` in tonemapping_pars_fragment), mit Belichtung. */
export function neutralToneMap(color: Rgb, exposure: number): Rgb {
  let [r, g, b] = [color[0] * exposure, color[1] * exposure, color[2] * exposure];
  const x = Math.min(r, g, b);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  r -= offset;
  g -= offset;
  b -= offset;
  const start = 0.8 - 0.04;
  const peak = Math.max(r, g, b);
  if (peak < start) return [r, g, b];
  const d = 1 - start;
  const newPeak = 1 - (d * d) / (peak + d - start);
  const scale = newPeak / peak;
  const desat = 1 - 1 / (0.15 * (peak - newPeak) + 1);
  return [r * scale + (newPeak - r * scale) * desat, g * scale + (newPeak - g * scale) * desat, b * scale + (newPeak - b * scale) * desat];
}

/**
 * Bildfarbe (linear, nach Tone-Mapping) einer Schneefläche nach oben (Normale +y) mit Albedo `albedoHex`: Lambert wie im Shader,
 * (Sonne · nDotL · sichtbar + Himmelslicht) · Albedo / π. `nDotL` = Kosinus zwischen Normale und Sonne (1 = Hang voll zur Sonne).
 */
export function snowColor(albedoHex: number, light: Daylight, nDotL: number, sunVisible: boolean, exposure: number): Rgb {
  const albedo = hexToLinear(albedoHex);
  const direct = sunVisible ? Math.max(0, nDotL) * light.sunIntensity : 0;
  const out: number[] = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const irradiance = light.sunColor[i]! * direct + light.skyColor[i]! * light.skyIntensity;
    out[i] = (irradiance * albedo[i]!) / Math.PI;
  }
  return neutralToneMap(out as unknown as Rgb, exposure);
}

/** Leuchtdichte (Rec. 709) eines linearen Farbwerts. */
export function luminance(color: Rgb): number {
  return 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
}

// --- W1c: Schattenkaskaden -----------------------------------------------------------------------------------------------------

/**
 * Nahe Kaskade (nur Qualitätsstufe „hoch“): halbe Kantenlänge des scharfen Schattenbereichs um den Fahrer bzw. den Blickpunkt (m).
 * Auf dem Boden ist das Feld in Sonnenrichtung um 1/sin(Sonnenhöhe) gestreckt (17° flache Sonne: ≈ 3,4-fach).
 */
export const NEAR_CASCADE_RANGE = 50;
/** Auflösung der nahen Schattenkarte: 100 m / 2048 ≈ 4,9 cm je Texel (ferne Karte auf „hoch“: 760 m / 2048 ≈ 37 cm). */
export const NEAR_CASCADE_MAP_SIZE = 2048;
/** Im Fahrmodus liegt die Mitte so weit vor dem Fahrer (in Blickrichtung): hinter ihm sieht die Verfolgerkamera kaum Boden. */
export const NEAR_CASCADE_LEAD = 15;
/**
 * Tiefe der nahen Schattenkamera: sie steht so weit von der Mitte zur Sonne hin (m) und reicht so weit hinter die Mitte. Der Boden
 * wirft keinen Schatten (nur Bäume, Liftteile, Gebäude, Fahrer, höchstens ≈ 30 m hoch). Der Bodenausschnitt der Karte liegt bis
 * ≈ Reichweite / tan(Sonnenhöhe) vor bzw. hinter der Mitte (bei 17°: ≈ 165 m), dazu Hangneigung und Höhe der Werfer (bei 17° ≈ 100 m
 * entlang des Strahls). Kürzer als nötig hieße fehlende Schatten am Rand; länger kostet Werfer im Schattenlauf.
 */
export const NEAR_CASCADE_DEPTH = 300;
export const NEAR_CASCADE_BELOW = 250;
/**
 * Tiefen-Versatz der nahen Karte in Metern (umgerechnet über die Tiefe der Schattenkamera). Die ferne Karte hat ≈ 4,8 m: Gegenstände
 * näher als das am Boden werfen dort keinen Schatten, auch nicht der Fahrer. Hier reichen wenige Zentimeter, weil `normalBias` die
 * Akne an flach beschienenen Hängen abfängt.
 */
export const NEAR_SHADOW_BIAS_METERS = 0.08;
/** Versatz entlang der Flächennormale (m), unter einem Texel der nahen Karte. */
export const NEAR_SHADOW_NORMAL_BIAS = 0.045;
/** Breite des Übergangs am Rand der nahen Karte (Anteil der Kartenbreite), in dem sie in die ferne überblendet. */
export const NEAR_CASCADE_FADE = 0.1;

/** Texelgröße der nahen Karte (m). */
export function nearCascadeTexel(): number {
  return (NEAR_CASCADE_RANGE * 2) / NEAR_CASCADE_MAP_SIZE;
}

/** Nah- und Fernebene der nahen Schattenkamera (m, ab ihrer Position). */
export const NEAR_CASCADE_NEAR = 1;
export function nearCascadeFar(): number {
  return NEAR_CASCADE_DEPTH + NEAR_CASCADE_BELOW;
}

/** `shadow.bias` der nahen Karte (relativ zur Tiefe der Schattenkamera, negativ = zur Sonne hin). */
export function nearShadowBias(): number {
  return -NEAR_SHADOW_BIAS_METERS / (nearCascadeFar() - NEAR_CASCADE_NEAR);
}

export type Vec3Tuple = [number, number, number];

/**
 * Achsen der Schattenkamera wie `Matrix4.lookAt(Sonne, Mitte, oben = +y)` in three: z zeigt zur Sonne, x = oben × z, y = z × x.
 * `toSun` muss normiert sein.
 */
export function lightAxes(toSun: Readonly<Vec3Tuple>): { x: Vec3Tuple; y: Vec3Tuple; z: Vec3Tuple } {
  const z: Vec3Tuple = [toSun[0], toSun[1], toSun[2]];
  let up: Vec3Tuple = [0, 1, 0];
  if (Math.abs(z[1]) > 0.999) up = [0, 0, 1];
  let x: Vec3Tuple = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
  const length = Math.hypot(x[0], x[1], x[2]);
  x = [x[0] / length, x[1] / length, x[2] / length];
  const y: Vec3Tuple = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return { x, y, z };
}

const dot = (a: Readonly<Vec3Tuple>, b: Readonly<Vec3Tuple>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Rastet die Mitte einer Schattenkarte im Lichtraum auf das Texelraster ein (Lichtraum-x und -y auf Vielfache von `texel`, die
 * Tiefe bleibt). So verschiebt sich die Karte beim Fahren nur um ganze Texel, und die Schattenkanten flimmern nicht.
 */
export function snapToLightTexels(center: Readonly<Vec3Tuple>, toSun: Readonly<Vec3Tuple>, texel: number, out: Vec3Tuple): Vec3Tuple {
  const axes = lightAxes(toSun);
  const u = Math.round(dot(center, axes.x) / texel) * texel;
  const v = Math.round(dot(center, axes.y) / texel) * texel;
  const w = dot(center, axes.z);
  for (let i = 0; i < 3; i++) out[i] = axes.x[i]! * u + axes.y[i]! * v + axes.z[i]! * w;
  return out;
}
