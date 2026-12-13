// Weitwinkel-Linse der Ich-Sicht (rein, ohne three): Panini-Projektion nach Sharpless als Nachbearbeitung. Die Szene wird wie
// immer rechtwinklig (geradlinig) mit dem eingestellten waagerechten Sichtfeld gezeichnet; ein Vollbild-Durchgang rechnet jeden
// Bildpunkt aus der Panini-Ebene in das rechtwinklige Bild zurück. So bleibt das Sichtfeld von Rand zu Rand exakt, Senkrechte
// bleiben senkrecht, die Bildmitte wird größer (natürlich) und die Ränder werden nicht mehr gedehnt. Die Ecken fallen genau auf
// die Ecken (die Abbildung verschiebt jeden Punkt auf seinem Strahl aus der Mitte), es geht also nichts verloren und nichts fehlt.
// Umgesetzt in `app/render-pipeline.ts` („die First Person passt wirklich nicht“).
import { clamp } from '../core/math';

/**
 * Stärke d der Panini-Abbildung (0 = rechtwinklig, 1 = klassisch Panini) am unteren und oberen Ende des Sichtfelds (Grad, waagerecht).
 * Bewusst sanft: weniger Randdehnung heißt bei gleichem Sichtfeld immer eine größere Bildmitte (wirkt hineingezoomt). Bei 105° ist
 * die Linse aus (das Minimum sieht aus wie bisher), bei 125° wirkt die Mitte wie rund 116° rechtwinklig, bei 150° wie rund 122°.
 */
export const LENS_STRENGTH_AT_MIN = 0;
export const LENS_STRENGTH_AT_MAX = 0.5;
export const LENS_ANGLE_MIN = 105;
export const LENS_ANGLE_MAX = 150;
/**
 * Auflösung der Ich-Sicht („in der Ferne nur sehr verpixelt“). Das weite Sichtfeld zeigt die Ferne
 * rund 2,5-mal kleiner als die Verfolgersicht (45° senkrecht); dazu vergrößert die Linse die Mitte. Deshalb zeichnet die Ich-Sicht
 * - die Zeichenfläche in der vollen Bildschirmauflösung (`devicePixelRatio`, höchstens `LENS_MAX_CANVAS_RATIO`; das Grafikprofil
 *   begrenzt sonst z. B. auf 1,5, und der Browser vergrößert dann weich),
 * - den Zwischenpuffer feiner: Vergrößerung der Mitte × `LENS_SUPERSAMPLE`, höchstens `LENS_MAX_PIXEL_RATIO`, in Achteln gestuft.
 */
export const LENS_MAX_CANVAS_RATIO = 2;
export const LENS_SUPERSAMPLE = 1.25;
export const LENS_MAX_PIXEL_RATIO = 2.25;

/** Stärke d zum waagerechten Sichtfeld (Grad): je weiter, desto stärker, linear zwischen den Enden. */
export function lensStrength(horizontalDeg: number): number {
  const t = clamp((horizontalDeg - LENS_ANGLE_MIN) / (LENS_ANGLE_MAX - LENS_ANGLE_MIN), 0, 1);
  return LENS_STRENGTH_AT_MIN + (LENS_STRENGTH_AT_MAX - LENS_STRENGTH_AT_MIN) * t;
}

/** Halbe Breite der Panini-Ebene für den halben waagerechten Winkel `phi` (rad) und Stärke `d`. */
export function paniniHalfWidth(phi: number, d: number): number {
  return ((d + 1) * Math.sin(phi)) / (d + Math.cos(phi));
}

/**
 * Rückrechnung eines Punkts (u, v) der Panini-Ebene in die rechtwinklige Bildebene (Tangens-Ebene, Abstand 1): genau die Rechnung
 * des Shaders. In der Mitte (u = 0) ist sie die Identität.
 */
export function paniniToRectilinear(u: number, v: number, d: number): { x: number; y: number } {
  const viewDist = 1 + d;
  const hyp = u * u + viewDist * viewDist;
  const isect = u * d;
  const discrim = Math.max(0, hyp - isect * isect);
  const cylMinusD = (-isect * u + viewDist * Math.sqrt(discrim)) / hyp;
  const factor = (cylMinusD + d) / viewDist / cylMinusD;
  return { x: u * factor, y: v * factor };
}

/** Wie stark die Bildmitte gegenüber dem rechtwinkligen Bild vergrößert wird (≥ 1). */
export function centerMagnification(horizontalDeg: number, d: number): number {
  const phi = (clamp(horizontalDeg, 1, 179) * Math.PI) / 360;
  return Math.tan(phi) / paniniHalfWidth(phi, d);
}

/** Werte des Shaders: halbe Größe der Panini-Ebene (`extent`) und des rechtwinkligen Bilds (`tangent`), Stärke `d`. */
export interface LensUniforms {
  readonly extent: { readonly x: number; readonly y: number };
  readonly tangent: { readonly x: number; readonly y: number };
  readonly d: number;
}

/** Shader-Werte zum waagerechten Sichtfeld (Grad), Stärke `d` und Seitenverhältnis (Breite/Höhe) des Bilds. */
export function lensUniforms(horizontalDeg: number, d: number, aspect: number): LensUniforms {
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  const phi = (clamp(horizontalDeg, 1, 179) * Math.PI) / 360;
  const u = paniniHalfWidth(phi, d);
  const t = Math.tan(phi);
  return { extent: { x: u, y: u / a }, tangent: { x: t, y: t / a }, d };
}

/** Pixelverhältnisse der Ich-Sicht: Zeichenfläche (`canvas`) und Zwischenpuffer der Szene (`scene`), siehe oben. */
export interface LensPixelRatios {
  readonly canvas: number;
  readonly scene: number;
}

/**
 * Pixelverhältnisse mit Linse zum Sichtfeld (Grad), Stärke `d`, Pixelverhältnis des Grafikprofils (`basePixelRatio`) und des
 * Bildschirms (`devicePixelRatio`). Nie gröber als ohne Linse. Gestuft (Achtel): Tempo-Sichtfeld und Sturz-Überblendung ändern den
 * Wert laufend, die Zwischenpuffer sollen nicht je Bild neu entstehen.
 */
export function lensPixelRatios(horizontalDeg: number, d: number, basePixelRatio: number, devicePixelRatio: number): LensPixelRatios {
  const base = basePixelRatio > 0 && Number.isFinite(basePixelRatio) ? basePixelRatio : 1;
  const device = devicePixelRatio > 0 && Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  const canvas = Math.max(base, Math.min(device, LENS_MAX_CANVAS_RATIO));
  const wanted = canvas * Math.max(1, centerMagnification(horizontalDeg, d)) * LENS_SUPERSAMPLE;
  const scene = Math.max(canvas, Math.min(Math.max(canvas, LENS_MAX_PIXEL_RATIO), Math.floor(wanted * 8 + 1e-9) / 8));
  return { canvas, scene };
}

/** Kleinstes Pixelverhältnis der Zeichenfläche unter dem Auflösungsregler (`resolution-governor.ts`). */
export const LENS_MIN_CANVAS_RATIO = 1;

/**
 * Pixelverhältnisse mal Faktor des Auflösungsreglers (1 = unverändert), in Achteln gestuft; die Zeichenfläche nie unter
 * `LENS_MIN_CANVAS_RATIO`, der Zwischenpuffer nie gröber als die Zeichenfläche.
 */
export function scaleLensRatios(ratios: LensPixelRatios, factor: number): LensPixelRatios {
  if (!(factor > 0) || factor >= 1) return ratios;
  const eighth = (v: number): number => Math.round(v * 8) / 8;
  const canvas = Math.min(ratios.canvas, Math.max(LENS_MIN_CANVAS_RATIO, eighth(ratios.canvas * factor)));
  const scene = Math.min(ratios.scene, Math.max(canvas, eighth(ratios.scene * factor)));
  return { canvas, scene };
}

/** Wie breit (Grad, waagerecht) die Bildmitte mit Linse wirkt: das rechtwinklige Sichtfeld mit gleicher Größe in der Mitte. */
export function centerEquivalentAngle(horizontalDeg: number, d: number): number {
  const phi = (clamp(horizontalDeg, 1, 179) * Math.PI) / 360;
  return (2 * Math.atan(paniniHalfWidth(phi, d)) * 180) / Math.PI;
}

/** Vertex-Shader des Vollbild-Durchgangs. */
export const LENS_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** Fragment-Shader: Panini-Ebene → rechtwinkliges Bild (wie `paniniToRectilinear`). */
export const LENS_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uExtent;
uniform vec2 uTangent;
uniform float uD;
varying vec2 vUv;
void main() {
  vec2 p = (vUv * 2.0 - 1.0) * uExtent;
  float viewDist = 1.0 + uD;
  float hyp = p.x * p.x + viewDist * viewDist;
  float isect = p.x * uD;
  float discrim = max(0.0, hyp - isect * isect);
  float cylMinusD = (-isect * p.x + viewDist * sqrt(discrim)) / hyp;
  vec2 proj = p * ((cylMinusD + uD) / viewDist / cylMinusD);
  vec2 uv = proj / uTangent * 0.5 + 0.5;
  // Vier Abtastungen über den Fußabdruck des Bildpunkts im Zwischenpuffer (gedrehtes Raster): am Rand staucht die Linse, dort
  // würde eine einzelne bilineare Abtastung flimmern; in der Mitte (Fußabdruck ≈ 1 Texel) wirkt es wie eine leichte Glättung.
  vec2 du = dFdx(uv);
  vec2 dv = dFdy(uv);
  vec4 c = texture2D(tDiffuse, clamp(uv + 0.125 * du + 0.375 * dv, 0.0, 1.0));
  c += texture2D(tDiffuse, clamp(uv - 0.375 * du + 0.125 * dv, 0.0, 1.0));
  c += texture2D(tDiffuse, clamp(uv - 0.125 * du - 0.375 * dv, 0.0, 1.0));
  c += texture2D(tDiffuse, clamp(uv + 0.375 * du - 0.125 * dv, 0.0, 1.0));
  gl_FragColor = c * 0.25;
}
`;
