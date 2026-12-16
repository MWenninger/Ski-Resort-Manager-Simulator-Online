// Reine Rechnung und Shader-Text zum Schneefall des Fahrmodus (ohne three/DOM, ohne `Math.random`; Paket W3e). Die Flocken sind
// fest verteilte Punkte in einer Box um die Kamera (Samen aus `hashUnitNumber`, `core/hash.ts`); ihre Bewegung rechnet allein der
// Vertex-Shader aus einer Zeit-Uniform: Fall, Wind, leichtes Pendeln, Umbruch an den Boxrändern (`mod`). Die CPU setzt je Bild nur
// die Zeit, kein Partikel wird einzeln angefasst. Die TypeScript-Spiegel (`snowfallRelative`, `snowfallAlpha`) halten den Shader
// testbar. Die Zeichnung steht in `snowfall-render.ts`.
import { smoothstep } from '../core/math';
import { hashUnitNumber } from '../core/hash';

/** Größte Zahl Flocken, für die die Puffer angelegt werden (Stufe „hoch“, `snowfallCount` in `app/settings.ts`). */
export const SNOWFALL_MAX_COUNT = 1500;
/** Kantenlängen der Box um die Kamera (m): x, y, z. Die Flocken laufen am Rand um (und blenden dort aus). */
export const SNOWFALL_BOX: readonly [number, number, number] = [36, 22, 36];
/** Fallgeschwindigkeit (m/s), je Flocke mit 0,7 … 1,3 multipliziert (`SNOWFALL_FALL_MIN`/`MAX`). */
export const SNOWFALL_FALL_SPEED = 1.3;
export const SNOWFALL_FALL_MIN = 0.7;
export const SNOWFALL_FALL_SPREAD = 0.6;
/** Wind in x und z (m/s): leichter Seitenwind. */
export const SNOWFALL_WIND: readonly [number, number] = [0.8, 0.3];
/** Ausschlag des Pendelns (m). */
export const SNOWFALL_SWAY = 0.35;
/** Die Zeit-Uniform läuft modulo diesem Wert (s): bleibt im Shader genau (32-Bit-Zahlen); einmal je Stunde springen die Flocken. */
export const SNOWFALL_TIME_WRAP = 3600;
/** Flocken, die näher als der erste Wert (m) an der Kamera liegen, sind weg, ab dem zweiten voll da. */
export const SNOWFALL_NEAR_FADE: readonly [number, number] = [0.8, 3];
/** Ab diesem Anteil der halben Boxlänge blenden die Flocken zum Rand hin aus (bis 1). */
export const SNOWFALL_EDGE_FADE_FROM = 0.7;
/** Punktgröße in Metern (Flocke 0,6 … 1,5 ×) und größte Punktgröße in Bildpunkten. */
export const SNOWFALL_POINT_SIZE = 0.045;
export const SNOWFALL_SIZE_MIN = 0.6;
export const SNOWFALL_SIZE_SPREAD = 0.9;
export const SNOWFALL_MAX_POINT_PIXELS = 14;
/** Deckkraft der Flocken. */
export const SNOWFALL_OPACITY = 0.85;

/**
 * Zahl der gezeichneten Flocken: Höchstwert aus Stufe bzw. Schalter (`maxCount`) mal Anteil des Wetters (0 bis 1), auf ganze
 * Flocken, höchstens `SNOWFALL_MAX_COUNT`.
 */
export function snowfallFlakes(maxCount: number, weatherShare: number): number {
  const share = Number.isFinite(weatherShare) ? Math.min(1, Math.max(0, weatherShare)) : 0;
  const max = Number.isFinite(maxCount) ? Math.max(0, maxCount) : 0;
  return Math.min(SNOWFALL_MAX_COUNT, Math.round(max * share));
}

/** Zeit nach `dt` weiter; bleibt in [0, `SNOWFALL_TIME_WRAP`). Negative und nicht endliche Schritte zählen als 0. */
export function advanceSnowfallTime(time: number, dt: number): number {
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const next = (Number.isFinite(time) ? time : 0) + step;
  return next % SNOWFALL_TIME_WRAP;
}

/** Samen der Flocken: Lage in der Einheitsbox [0, 1)³ (`positions`, 3 je Flocke) und eine Zufallszahl [0, 1) je Flocke (`random`). */
export function fillSnowfallSeeds(positions: Float32Array, random: Float32Array, count: number): void {
  const n = Math.min(Math.max(0, Math.floor(count)), random.length, Math.floor(positions.length / 3));
  for (let i = 0; i < n; i++) {
    positions[i * 3] = hashUnitNumber(i, 101);
    positions[i * 3 + 1] = hashUnitNumber(i, 102);
    positions[i * 3 + 2] = hashUnitNumber(i, 103);
    random[i] = hashUnitNumber(i, 104);
  }
}

/** Rest von `v` modulo `size` in [0, size), auch für negative `v` (wie GLSL `mod`). */
export function wrapAxis(v: number, size: number): number {
  return v - Math.floor(v / size) * size;
}

/**
 * Spiegel des Shaders: Lage der Flocke relativ zur Kamera (x, y, z, je in ±halbe Boxlänge) zur Zeit `time`. `seedX/Y/Z` und `rand`
 * sind die Samen der Flocke, `cam` die Kameraposition. Die Flocke bleibt in der Welt verankert und läuft am Rand um.
 */
export function snowfallRelative(seedX: number, seedY: number, seedZ: number, rand: number, time: number, cam: readonly [number, number, number], out: number[] = [0, 0, 0]): number[] {
  const [bx, by, bz] = SNOWFALL_BOX;
  const fall = SNOWFALL_FALL_SPEED * (SNOWFALL_FALL_MIN + SNOWFALL_FALL_SPREAD * rand);
  const x = seedX * bx + SNOWFALL_WIND[0] * time + SNOWFALL_SWAY * Math.sin(time * 0.9 + rand * 37);
  const y = seedY * by - fall * time;
  const z = seedZ * bz + SNOWFALL_WIND[1] * time + SNOWFALL_SWAY * Math.cos(time * 0.7 + rand * 23);
  out[0] = wrapAxis(x - cam[0] + bx / 2, bx) - bx / 2;
  out[1] = wrapAxis(y - cam[1] + by / 2, by) - by / 2;
  out[2] = wrapAxis(z - cam[2] + bz / 2, bz) - bz / 2;
  return out;
}

/** Spiegel des Shaders: Deckkraftfaktor 0 … 1 einer Flocke an der Lage `rel` (zum Rand und zur Kamera hin ausgeblendet). */
export function snowfallAlpha(rel: readonly [number, number, number] | number[]): number {
  const [bx, by, bz] = SNOWFALL_BOX;
  const edge = Math.max(Math.abs(rel[0]!) / (bx / 2), Math.abs(rel[1]!) / (by / 2), Math.abs(rel[2]!) / (bz / 2));
  const near = Math.hypot(rel[0]!, rel[1]!, rel[2]!);
  return (1 - smoothstep(SNOWFALL_EDGE_FADE_FROM, 1, edge)) * smoothstep(SNOWFALL_NEAR_FADE[0], SNOWFALL_NEAR_FADE[1], near);
}

const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/** Deklarationen des Vertex-Shaders (hinter `#include <common>`). */
export const SNOWFALL_VERTEX_DECLARATIONS = `
attribute float aSnowRand;
uniform float uSnowTime;
uniform float uSnowMaxPx;
varying float vSnowAlpha;
const vec3 SNOW_BOX = vec3( ${f(SNOWFALL_BOX[0])}, ${f(SNOWFALL_BOX[1])}, ${f(SNOWFALL_BOX[2])} );
`;

/**
 * Ersatz für `#include <begin_vertex>`: Weltposition der Flocke aus Samen (`position` in [0, 1)³), Zeit und Kameraposition
 * (`cameraPosition`), Umbruch um die Kamera, Ausblenden zum Rand und zur Kamera hin (Gleichungen wie `snowfallRelative`/`snowfallAlpha`).
 */
export const SNOWFALL_VERTEX_BEGIN = `
float snowRand = aSnowRand;
float snowT = uSnowTime;
vec3 snowFlake = position * SNOW_BOX;
snowFlake.y -= ${f(SNOWFALL_FALL_SPEED)} * ( ${f(SNOWFALL_FALL_MIN)} + ${f(SNOWFALL_FALL_SPREAD)} * snowRand ) * snowT;
snowFlake.x += ${f(SNOWFALL_WIND[0])} * snowT + ${f(SNOWFALL_SWAY)} * sin( snowT * 0.9 + snowRand * 37.0 );
snowFlake.z += ${f(SNOWFALL_WIND[1])} * snowT + ${f(SNOWFALL_SWAY)} * cos( snowT * 0.7 + snowRand * 23.0 );
vec3 snowRel = mod( snowFlake - cameraPosition + 0.5 * SNOW_BOX, SNOW_BOX ) - 0.5 * SNOW_BOX;
vec3 transformed = cameraPosition + snowRel;
vec3 snowUnit = abs( snowRel ) / ( 0.5 * SNOW_BOX );
vSnowAlpha = ( 1.0 - smoothstep( ${f(SNOWFALL_EDGE_FADE_FROM)}, 1.0, max( snowUnit.x, max( snowUnit.y, snowUnit.z ) ) ) )
  * smoothstep( ${f(SNOWFALL_NEAR_FADE[0])}, ${f(SNOWFALL_NEAR_FADE[1])}, length( snowRel ) );
`;

/** Ersatz für `gl_PointSize = size;`: Größe je Flocke. */
export const SNOWFALL_VERTEX_SIZE = `gl_PointSize = size * ( ${f(SNOWFALL_SIZE_MIN)} + ${f(SNOWFALL_SIZE_SPREAD)} * snowRand );`;
/** Vor `#include <logdepthbuf_vertex>`: nahe Flocken nicht größer als `uSnowMaxPx` Bildpunkte. */
export const SNOWFALL_VERTEX_CLAMP = 'gl_PointSize = min( gl_PointSize, uSnowMaxPx );';
/** Fragment-Shader: Deklaration und Anwendung des Ausblendens. */
export const SNOWFALL_FRAGMENT_DECLARATIONS = 'varying float vSnowAlpha;';
export const SNOWFALL_FRAGMENT_ALPHA = 'diffuseColor.a *= vSnowAlpha;';
