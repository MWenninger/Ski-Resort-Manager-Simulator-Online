// REFERENZIMPLEMENTIERUNG NUR FÜR TESTS: Rechnung in TypeScript zu den Formeln, die in
// `atmosphere-model.ts` als GLSL-Text (`ATMOSPHERE_VERTEX_GLSL`, `ATMOSPHERE_FRAGMENT_GLSL`) im Shader laufen. Diese Datei wird
// ausschließlich von Tests importiert; kein Spielcode ruft sie auf. Sie ist KEIN Beweis, dass der Shader dasselbe rechnet: Wer eine
// GLSL-Formel ändert, muss diese Datei von Hand nachziehen. Eine echte Verbindung zum GLSL-Text stellen nur die Tests her, die
// einzelne GLSL-Funktionen auswerten (`atmosphere-model.test.ts`, Abschnitt „GLSL gegen Referenz“).
// `skyColor` spiegelt nur den Grundhimmel (Verlauf und Dunst); die Zusätze aus W6b (Wolken, Sonne, Glanz, Fernberge) stehen in
// `sky-model.ts` und sind hier bewusst nicht gespiegelt (Prüfung dort in `sky-model.test.ts`).
//
// Farben sind `[r, g, b]` im Ausgaberaum (sRGB, wie `gl_FragColor` an der Stelle von `fog_fragment`).
import { smoothstep } from '../core/math';
import { TERRAIN_HALF_DEPTH, TERRAIN_HALF_WIDTH } from '../core/terrain-edits';
import type { LandRect } from '../core/land';
import { DEFAULT_ATMOSPHERE_PARAMS, type AtmosphereParams } from './atmosphere-model';

const HALF_X = TERRAIN_HALF_WIDTH;
const HALF_Z = TERRAIN_HALF_DEPTH;

export type Rgb = readonly [number, number, number];
export type Vec3 = readonly [number, number, number];

/** Wie GLSL `mix`: bei t = 1 genau b. */
const mix = (a: number, b: number, t: number): number => a * (1 - t) + b * t;
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

/**
 * Optische Dicke einer Schicht (Dichte `sigma` am Boden) längs eines Strahls der Länge `length` von der relativen Höhe `hc`
 * (Kamerahöhe über dem Talboden / Skalenhöhe) um `u` (Höhenunterschied / Skalenhöhe). Für sehr kleine `u` die Reihenentwicklung.
 */
export function layerDepth(sigma: number, hc: number, u: number, length: number): number {
  const top = Math.exp(-hc);
  if (Math.abs(u) < 1e-3) return sigma * length * top * (1 - u / 2);
  return (sigma * length * (top - Math.exp(-(hc + u)))) / u;
}

/** Durchlass (0 bis 1) von der Kamera auf Höhe `camY` längs des Weltvektors `ray` (Kamera → Punkt); `baseY` = Talboden; `strength` skaliert die Dichten. */
export function hazeTransmittance(camY: number, baseY: number, ray: Vec3, strength = 1, p: AtmosphereParams = DEFAULT_ATMOSPHERE_PARAMS): number {
  const length = Math.hypot(ray[0], ray[1], ray[2]);
  const h = camY - baseY;
  const valley = layerDepth(p.valleyDensity, h / p.valleyHeight, ray[1] / p.valleyHeight, length);
  const haze = layerDepth(p.hazeDensity, h / p.hazeHeight, ray[1] / p.hazeHeight, length);
  return Math.exp(-strength * (valley + haze));
}

/** Dunstanteil des Himmels in Blickrichtung (Höhenanteil `dirY` der Einheitsrichtung): 1 am und unter dem Horizont, fällt nach oben. */
export function skyHazeAmount(camY: number, baseY: number, dirY: number, p: AtmosphereParams = DEFAULT_ATMOSPHERE_PARAMS): number {
  const h = camY - baseY;
  const column = p.valleyDensity * p.valleyHeight * Math.exp(-h / p.valleyHeight) + p.hazeDensity * p.hazeHeight * Math.exp(-h / p.hazeHeight);
  return 1 - Math.exp(-column / Math.max(dirY, 1e-4));
}

/** Abstand eines Punktes zu einem Rechteck (0 darin). */
function distanceToRect(rect: LandRect, x: number, z: number): number {
  return Math.hypot(Math.max(rect.x0 - x, x - rect.x1, 0), Math.max(rect.z0 - z, z - rect.z1, 0));
}

/** Abstand zum eigenen Land (0 darauf). */
export function ownedLandDistance(rects: readonly LandRect[], x: number, z: number): number {
  let d = Infinity;
  for (const rect of rects) d = Math.min(d, distanceToRect(rect, x, z));
  return d;
}

/** Randfaktor E (0 bis 1) an einem Punkt: ungekauftes Land 0 → 30 % → 55 %, hinter dem Kartenende stetig bis genau 1 nach `EDGE_FOG_FULL`. */
export function edgeFogAmountFor(rects: readonly LandRect[], x: number, z: number, p: AtmosphereParams = DEFAULT_ATMOSPHERE_PARAMS): number {
  const d = ownedLandDistance(rects, x, z);
  const unowned = p.edgeNearAmount * smoothstep(0, p.edgeNearDistance, d) + (p.edgeFarAmount - p.edgeNearAmount) * smoothstep(p.edgeNearDistance, p.edgeFarDistance, d);
  const outside = Math.hypot(Math.max(Math.abs(x) - HALF_X, 0), Math.max(Math.abs(z) - HALF_Z, 0));
  // Multiplikativ zusammengesetzt: knickfrei, an der Kartenkante gleich `unowned`, genau 1 ab `EDGE_FOG_FULL`.
  return 1 - (1 - unowned) * (1 - smoothstep(0, p.edgeFull, outside));
}

/** Einsatz von Talnebel und Dunst (0 auf eigenem Land, 1 ab `HAZE_LAND_FADE`). */
export function hazeLandFactorFor(rects: readonly LandRect[], x: number, z: number, p: AtmosphereParams = DEFAULT_ATMOSPHERE_PARAMS): number {
  return smoothstep(0, p.landFade, ownedLandDistance(rects, x, z));
}

/** Farben des Tages (aus `sunAt` in src/app/lighting.ts) und Richtung zur Sonne. */
export interface AtmosphereColors {
  sunDir: Vec3;
  haze: Rgb;
  sunHaze: Rgb;
  skyLow: Rgb;
  zenith: Rgb;
}

/** Dunstfarbe in Blickrichtung `dir` (Einheitsvektor): zur Sonne hin heller und wärmer. */
export function hazeColor(dir: Vec3, colors: AtmosphereColors, p: AtmosphereParams = DEFAULT_ATMOSPHERE_PARAMS): Rgb {
  const cos = Math.max(dir[0] * colors.sunDir[0] + dir[1] * colors.sunDir[1] + dir[2] * colors.sunDir[2], 0);
  return mixRgb(colors.haze, colors.sunHaze, p.sunHazeStrength * Math.pow(cos, p.sunHazePower));
}

/** Himmelsfarbe in Blickrichtung `dir` (Einheitsvektor) von der Kamerahöhe `camY` aus. */
export function skyColor(dir: Vec3, camY: number, baseY: number, colors: AtmosphereColors, p: AtmosphereParams = DEFAULT_ATMOSPHERE_PARAMS): Rgb {
  const up = 1 - Math.max(dir[1], 0);
  const grad = mixRgb(colors.skyLow, colors.zenith, 1 - up * up * up);
  return mixRgb(grad, hazeColor(dir, colors, p), skyHazeAmount(camY, baseY, dir[1], p));
}

/** Endfarbe eines Punkts (Spiegel des Fragment-Shaders): `ray` = Kamera → Punkt, `edge` = E, `land` = A. */
export function shadeSurface(
  color: Rgb,
  ray: Vec3,
  camY: number,
  baseY: number,
  edge: number,
  land: number,
  colors: AtmosphereColors,
  strength = 1,
  p: AtmosphereParams = DEFAULT_ATMOSPHERE_PARAMS,
): Rgb {
  const length = Math.hypot(ray[0], ray[1], ray[2]);
  const dir: Vec3 = [ray[0] / length, ray[1] / length, ray[2] / length];
  const t = mix(1, hazeTransmittance(camY, baseY, ray, strength, p), land);
  const hazed = mixRgb(hazeColor(dir, colors, p), color, t);
  return mixRgb(hazed, skyColor(dir, camY, baseY, colors, p), edge);
}
