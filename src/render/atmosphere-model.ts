// Höhennebel und Entfernungsdunst: Konstanten, Parameter und der GLSL-Text der Shader, ohne three.
// Die gleichen Formeln als TypeScript (Referenz für Tests) stehen in `atmosphere-reference.ts`; kein Spielcode nutzt sie.
//
// Modell: zwei Luftschichten mit exponentiell abnehmender Dichte (Talnebel, flach; Entfernungsdunst, hoch). Der Durchlass T längs
// des Sehstrahls Kamera → Punkt wird analytisch integriert. Der Himmel ist derselbe Strahl ins Unendliche (`skyHazeAmount`). Dazu
// kommt der Randfaktor E (waagerechter Abstand zum eigenen Land und zum Kartenende), der zur **Himmelsfarbe in derselben
// Blickrichtung** mischt: Bei E = 1 ist ein Punkt genau der Himmel dahinter, die Kante Kulisse/Himmel verschwindet bei jeder
// Kamerahöhe und Tageszeit.
//
// Entscheidungen von //  - Ungekauftes Land bleibt lesbar: E steigt in 150 m auf 30 %, danach langsam bis 55 %. Erst hinter dem Kartenende
//    steigt E sanft auf 100 % (genau 1 ab `EDGE_FOG_FULL` = 600 m dahinter, an allen vier Seiten). Innerhalb der Karte auf eigenem
//    Land ist E überall 0 (keine Endrampe mehr auf bebaubarem Land).
//  - Eigenes Land bekommt weder Talnebel noch Dunst: Der Dunst wirkt mit dem Faktor A = smoothstep(0, `HAZE_LAND_FADE`, d),
//    d = Abstand zum eigenen Land.
//  - Höhenprofil: Dichten × `PROFILE_HAZE_STRENGTH` (der Randfaktor bleibt voll).
//
import { LAND_BASE_FIRST_COL, LAND_BASE_LAST_COL, LAND_COLS, LAND_ROWS } from '../core/land';
import { TERRAIN_HALF_DEPTH, TERRAIN_HALF_WIDTH } from '../core/terrain-edits';
import { SKY_FRAGMENT_GLSL } from './sky-model';

/** Talnebel: Dichte am Talboden (1/m) und Skalenhöhe (m). Bei 1.500 m über dem Tal noch 5 % der Dichte. */
export const VALLEY_FOG_DENSITY = 6e-5;
export const VALLEY_FOG_HEIGHT = 500;
/** Entfernungsdunst: Dichte am Talboden (1/m) und Skalenhöhe (m), fast gleichmäßig über die Höhe des Bergs. */
export const DISTANCE_HAZE_DENSITY = 2e-5;
export const DISTANCE_HAZE_HEIGHT = 6000;

/** Randfaktor auf ungekauftem Land: Anteil nach `EDGE_NEAR_DISTANCE` m vom eigenen Land, danach bis `EDGE_FAR_DISTANCE` weiter bis `EDGE_FAR_AMOUNT`. */
export const EDGE_NEAR_AMOUNT = 0.3;
export const EDGE_NEAR_DISTANCE = 150;
export const EDGE_FAR_AMOUNT = 0.55;
const EDGE_FAR_DISTANCE = 900;
/** So weit (m) hinter dem Kartenende ist der Randfaktor genau 1 (Punkt = Himmel dahinter). */
export const EDGE_FOG_FULL = 600;
/**
 * Einsatz von Talnebel und Dunst nach dem Abstand zum eigenen Land (m): 0 auf eigenem Land, voll ab diesem Abstand.
 * 500 m = halber Landblock: Ein ungekaufter Nachbarblock (1.000 m) liegt ab seiner Mitte voll im Dunst, der Übergang ist viel breiter
 * als ein Dreieck (Boden 20 m, Kulisse 40 m, Wert je Eckpunkt) und als die 150-m-Rampe des Randfaktors, wirkt also weich.
 */
export const HAZE_LAND_FADE = 500;
/** Sonnenstreuung: wie stark der Dunst zur Sonne hin in `sunHaze` übergeht, und wie eng (Potenz des Kosinus). */
const SUN_HAZE_STRENGTH = 0.55;
const SUN_HAZE_POWER = 6;
/** Dichten-Faktor im Höhenprofil (Taste H). */
export const PROFILE_HAZE_STRENGTH = 0.4;
/** Rechtecke des eigenen Landes im Shader: die Grundkarte und alle käuflichen Blöcke (aus dem Kartenlayout in `core/land.ts` abgeleitet, heute 1 + 8). */
export const LAND_RECT_SLOTS = 1 + (LAND_COLS - (LAND_BASE_LAST_COL - LAND_BASE_FIRST_COL + 1)) * LAND_ROWS;

const HALF_X = TERRAIN_HALF_WIDTH;
const HALF_Z = TERRAIN_HALF_DEPTH;

/**
 * Alle einstellbaren Werte des Modells (im Spiel Uniforms, siehe `atmosphere.ts`). Standard = die Konstanten oben.
 * Einheiten: Dichten 1/m, Höhen/Abstände m, Anteile 0 bis 1.
 */
export interface AtmosphereParams {
  /** Talnebel: Dichte am Talboden (1/m) und Skalenhöhe (m). */
  valleyDensity: number;
  valleyHeight: number;
  /** Entfernungsdunst: Dichte am Talboden (1/m) und Skalenhöhe (m). */
  hazeDensity: number;
  hazeHeight: number;
  /** Randfaktor auf ungekauftem Land: Anteil nach `edgeNearDistance` m, danach bis `edgeFarAmount` nach `edgeFarDistance` m. */
  edgeNearAmount: number;
  edgeNearDistance: number;
  edgeFarAmount: number;
  edgeFarDistance: number;
  /** Abstand (m) hinter dem Kartenende, ab dem der Randfaktor genau 1 ist. */
  edgeFull: number;
  /** Abstand (m) zum eigenen Land, ab dem Talnebel und Dunst voll wirken. */
  landFade: number;
  /** Sonnenstreuung: Stärke (0 bis 1) und Potenz des Kosinus. */
  sunHazeStrength: number;
  sunHazePower: number;
}

export const DEFAULT_ATMOSPHERE_PARAMS: Readonly<AtmosphereParams> = {
  valleyDensity: VALLEY_FOG_DENSITY,
  valleyHeight: VALLEY_FOG_HEIGHT,
  hazeDensity: DISTANCE_HAZE_DENSITY,
  hazeHeight: DISTANCE_HAZE_HEIGHT,
  edgeNearAmount: EDGE_NEAR_AMOUNT,
  edgeNearDistance: EDGE_NEAR_DISTANCE,
  edgeFarAmount: EDGE_FAR_AMOUNT,
  edgeFarDistance: EDGE_FAR_DISTANCE,
  edgeFull: EDGE_FOG_FULL,
  landFade: HAZE_LAND_FADE,
  sunHazeStrength: SUN_HAZE_STRENGTH,
  sunHazePower: SUN_HAZE_POWER,
};

const f = (value: number): string => {
  // Wissenschaftliche Schreibweise für kleine Dichten (GLSL kennt `6.0e-05`), sonst feste Nachkommastellen.
  if (value !== 0 && Math.abs(value) < 0.01) {
    const [mantissa, exponent] = value.toExponential(6).split('e');
    return `${mantissa}e${exponent}`;
  }
  return value.toFixed(4);
};

/** GLSL im Vertex-Shader: Randfaktor E und Dunst-Einsatz A je Eckpunkt aus der Weltlage. */
export const ATMOSPHERE_VERTEX_GLSL = `
uniform highp vec4 uLandRects[ ${LAND_RECT_SLOTS} ];
uniform highp vec4 uAtmoEdge;
uniform highp vec4 uAtmoRamp;
varying float vAtmoEdge;
varying float vAtmoLand;
vec2 atmoEdge( vec2 p ) {
  float d = 1.0e7;
  for ( int i = 0; i < ${LAND_RECT_SLOTS}; i ++ ) {
    vec4 r = uLandRects[ i ];
    vec2 q = max( max( r.xy - p, p - r.zw ), vec2( 0.0 ) );
    d = min( d, length( q ) );
  }
  float unowned = uAtmoEdge.x * smoothstep( 0.0, uAtmoEdge.y, d )
    + ( uAtmoEdge.z - uAtmoEdge.x ) * smoothstep( uAtmoEdge.y, uAtmoEdge.w, d );
  float outside = length( max( abs( p ) - vec2( ${f(HALF_X)}, ${f(HALF_Z)} ), vec2( 0.0 ) ) );
  float edge = 1.0 - ( 1.0 - unowned ) * ( 1.0 - smoothstep( 0.0, uAtmoRamp.x, outside ) );
  return vec2( edge, smoothstep( 0.0, uAtmoRamp.y, d ) );
}
`;

/**
 * Dunst ohne Landgrenze (`uAtmoMist`): zwei weitere Schichten wie Talnebel und Dunst, aber auch auf eigenem Land: Talnebel am
 * Morgen (dicht, flach) und Wetterdunst (Sicht bei Schneefall, hoch). Abweichung von plan-nebel §9 („eigenes Land ohne Talnebel und
 * Dunst“) nur für diese zwei zeitweisen Schichten; ohne Morgen und bei sonnigem Wetter sind beide 0 und das Bild ist wie vorher.
 * Auch der Himmel bekommt sie (`atmoSkyWith`), damit ein Punkt mit Randfaktor 1 weiter genau der Himmel dahinter ist.
 *
 * GLSL im Fragment-Shader: Dunstfarbe, Himmel und Durchlass (dieselben Formeln wie oben). Inzwischen enthält `atmoSky` auch Wolken,
 * Sonnenglanz, Glanz am Horizont und die Fernberge (`sky-model.ts`), die Sonnenscheibe nur auf der Kuppel (`ATMO_SKY`).
 * `atmoSkyWith( dir, extras )`: `extras` (0 bis 1) blendet diese Zusätze ein; Böden nehmen sie erst ab Randfaktor 0,6, bei 1 voll
 * (Kernbedingung: Boden mit Randfaktor 1 = Himmel dahinter, mit allen Zusätzen).
 */
export const ATMOSPHERE_FRAGMENT_GLSL = `
uniform vec3 uAtmoSunDir;
uniform vec3 uAtmoHaze;
uniform vec3 uAtmoSunHaze;
uniform vec3 uAtmoSkyLow;
uniform vec3 uAtmoZenith;
uniform highp float uAtmoBase;
uniform float uAtmoStrength;
uniform highp vec4 uAtmoFog;
uniform highp vec4 uAtmoRamp;
uniform highp vec4 uAtmoMist;
vec3 atmoHaze( vec3 dir ) {
  float c = max( dot( dir, uAtmoSunDir ), 0.0 );
  return mix( uAtmoHaze, uAtmoSunHaze, uAtmoRamp.z * pow( c, uAtmoRamp.w ) );
}
float atmoSkyHaze( float camY, float dirY ) {
  float h = camY - uAtmoBase;
  float column = uAtmoFog.x / uAtmoFog.y * exp( - h * uAtmoFog.y )
    + uAtmoFog.z / uAtmoFog.w * exp( - h * uAtmoFog.w );
  return 1.0 - exp( - column / max( dirY, 1.0e-4 ) );
}
float atmoLayer( float sigma, float scaleHeight, float h, float dy, float len ) {
  float hc = h / scaleHeight;
  float u = dy / scaleHeight;
  float top = exp( - hc );
  if ( abs( u ) < 1.0e-3 ) return sigma * len * top * ( 1.0 - 0.5 * u );
  return sigma * len * ( top - exp( - ( hc + u ) ) ) / u;
}
float atmoTransmittance( float camY, highp vec3 ray ) {
  float len = length( ray );
  float h = camY - uAtmoBase;
  float tau = atmoLayer( uAtmoFog.x, 1.0 / uAtmoFog.y, h, ray.y, len )
    + atmoLayer( uAtmoFog.z, 1.0 / uAtmoFog.w, h, ray.y, len );
  return exp( - uAtmoStrength * tau );
}
float atmoMistTransmittance( float camY, highp vec3 ray ) {
  if ( uAtmoMist.x + uAtmoMist.z <= 0.0 ) return 1.0;
  float len = length( ray );
  float h = camY - uAtmoBase;
  float tau = atmoLayer( uAtmoMist.x, 1.0 / uAtmoMist.y, h, ray.y, len )
    + atmoLayer( uAtmoMist.z, 1.0 / uAtmoMist.w, h, ray.y, len );
  return exp( - uAtmoStrength * tau );
}
float atmoMistSky( float camY, float dirY ) {
  if ( uAtmoMist.x + uAtmoMist.z <= 0.0 ) return 0.0;
  float h = camY - uAtmoBase;
  float column = uAtmoMist.x / uAtmoMist.y * exp( - h * uAtmoMist.y )
    + uAtmoMist.z / uAtmoMist.w * exp( - h * uAtmoMist.w );
  return 1.0 - exp( - uAtmoStrength * column / max( dirY, 1.0e-4 ) );
}
${SKY_FRAGMENT_GLSL}
vec3 atmoSkyClear( vec3 dir, float extras ) {
  float up = 1.0 - max( dir.y, 0.0 );
  vec3 grad = mix( uAtmoSkyLow, uAtmoZenith, 1.0 - up * up * up );
  if ( extras <= 0.0 ) return mix( grad, atmoHaze( dir ), atmoSkyHaze( cameraPosition.y, dir.y ) );
  float cloud = extras * skyCloudAmount( dir );
#ifdef ATMO_SKY
  grad = skySunDisk( dir, grad, cloud );
#endif
  grad = skyClouds( dir, grad + extras * skySunGlow( dir ), cloud );
  vec3 sky = mix( grad, atmoHaze( dir ), atmoSkyHaze( cameraPosition.y, dir.y ) );
  return mix( sky, skyPanorama( dir, sky ), extras ) + extras * skyHorizonGlow( dir );
}
vec3 atmoSkyWith( vec3 dir, float extras ) {
  return mix( atmoSkyClear( dir, extras ), atmoHaze( dir ), atmoMistSky( cameraPosition.y, dir.y ) );
}
vec3 atmoSky( vec3 dir ) {
  return atmoSkyWith( dir, 1.0 );
}
`;
