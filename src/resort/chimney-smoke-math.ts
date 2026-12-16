// Reine Rechnung und Shader-Text zum Rauch der Kamine (ohne three/DOM, ohne `Math.random`): Jeder Rauchpunkt hat eine feste
// Zufallszahl (`aSmokeRand` aus `hashUnitNumber`, `core/hash.ts`); Alter, Aufstieg, Seitenwind, Größe und Deckkraft rechnet allein der
// Vertex-Shader aus einer Zeit-Uniform (nach dem Muster von `rider/snowfall-math.ts`), die CPU setzt je Bild nur die Zeit und füllt
// bei Kamerabewegung die Auswahl der nächsten Kamine neu. Die TypeScript-Spiegel (`smokeAge`, `smokeOffset`, `smokeAlpha`) halten
// den Shader testbar. Die Zeichnung steht in `chimney-smoke-render.ts`.
import { hashUnitNumber } from '../core/hash';
import { smoothstep } from '../core/math';

/** Lebensdauer eines Rauchpunkts (s) und Aufstiegsgeschwindigkeit (m/s): die Fahne steigt rund 9 m. */
export const SMOKE_LIFE = 8;
export const SMOKE_RISE = 1.15;
/** Wind in x und z (m/s) und Ausschlag des Pendelns (m, wächst mit dem Alter). */
export const SMOKE_WIND: readonly [number, number] = [0.9, 0.35];
export const SMOKE_SWAY = 0.5;
/** Punktgröße (m): am Anfang `SMOKE_SIZE0`, wächst bis `SMOKE_SIZE0 + SMOKE_GROW`. Größte Punktgröße in Bildpunkten. */
export const SMOKE_SIZE0 = 0.7;
export const SMOKE_GROW = 3.3;
export const SMOKE_MAX_POINT_PIXELS = 56;
/** Größte Deckkraft der Fahne (Einblenden in den ersten 8 % des Alters, Ausblenden ab 45 %). */
export const SMOKE_OPACITY = 0.5;
/** Die Zeit-Uniform läuft modulo diesem Wert (s, durch `SMOKE_LIFE` teilbar: kein Sprung im Alter). */
export const SMOKE_TIME_WRAP = 3600;
/** Rauchpunkte je Kamin. */
export const SMOKE_PER_CHIMNEY = 12;

/** Zeit nach `dt` weiter; bleibt in [0, `SMOKE_TIME_WRAP`). Negative und nicht endliche Schritte zählen als 0. */
export function smokeTime(time: number): number {
  const t = Number.isFinite(time) ? time : 0;
  return ((t % SMOKE_TIME_WRAP) + SMOKE_TIME_WRAP) % SMOKE_TIME_WRAP;
}

/** Alter 0 … 1 eines Rauchpunkts mit Zufallszahl `rand` zur Zeit `time` (Spiegel des Shaders). */
export function smokeAge(time: number, rand: number): number {
  const x = time / SMOKE_LIFE + rand;
  return x - Math.floor(x);
}

/** Verschiebung gegenüber dem Kamin (x, y, z in m) bei Alter `age` (Spiegel des Shaders). */
export function smokeOffset(age: number, rand: number): [number, number, number] {
  const t = age * SMOKE_LIFE;
  return [SMOKE_WIND[0] * t + SMOKE_SWAY * Math.sin(t * 1.3 + rand * 31) * age, SMOKE_RISE * t, SMOKE_WIND[1] * t + SMOKE_SWAY * Math.cos(t * 1.1 + rand * 17) * age];
}

/** Deckkraft bei Alter `age` (Spiegel des Shaders). */
export function smokeAlpha(age: number): number {
  return smoothstep(0, 0.08, age) * (1 - smoothstep(0.45, 1, age)) * SMOKE_OPACITY;
}

/** Punktgröße (m) bei Alter `age`. */
export function smokeSize(age: number): number {
  return SMOKE_SIZE0 + SMOKE_GROW * age;
}

/**
 * Wählt aus den Kaminen (flach x, y, z) die `maxChimneys` nächsten im Umkreis `range` (m, waagerecht; die Höhe der Kamera über dem Boden
 * `height` zählt in den Abstand mit) und gibt ihre Nummern zurück, nächster zuerst.
 */
export function chooseChimneys(chimneys: ArrayLike<number>, camX: number, camZ: number, height: number, range: number, maxChimneys: number): number[] {
  const r2 = range * range - height * height;
  if (!(range > 0) || r2 <= 0 || maxChimneys <= 0) return [];
  const found: { index: number; d2: number }[] = [];
  for (let i = 0; i + 2 < chimneys.length; i += 3) {
    const dx = (chimneys[i] as number) - camX;
    const dz = (chimneys[i + 2] as number) - camZ;
    const d2 = dx * dx + dz * dz;
    if (d2 <= r2) found.push({ index: i / 3, d2 });
  }
  found.sort((a, b) => a.d2 - b.d2 || a.index - b.index);
  return found.slice(0, maxChimneys).map((f) => f.index);
}

/** Zufallszahl [0, 1) des Rauchpunkts `k` am Kamin `chimney`: gleichmäßig über die Lebensdauer verteilt, mit festem Versatz je Kamin. */
export function smokeRand(chimney: number, k: number, perChimney: number): number {
  return (k + hashUnitNumber(chimney, 311)) / perChimney;
}

/**
 * Füllt die Puffer: je gewähltem Kamin `perChimney` Punkte (Lage = Öffnung des Kamins, Zufallszahl `smokeRand`); gibt die Zahl der Punkte
 * zurück. `positions` hat 3, `rands` 1 Wert je Punkt.
 */
export function fillSmokePoints(positions: Float32Array, rands: Float32Array, chimneys: ArrayLike<number>, chosen: readonly number[], perChimney: number): number {
  const capacity = Math.min(rands.length, Math.floor(positions.length / 3));
  let n = 0;
  for (const chimney of chosen) {
    for (let k = 0; k < perChimney && n < capacity; k++) {
      positions[n * 3] = chimneys[chimney * 3] as number;
      positions[n * 3 + 1] = chimneys[chimney * 3 + 1] as number;
      positions[n * 3 + 2] = chimneys[chimney * 3 + 2] as number;
      rands[n] = smokeRand(chimney, k, perChimney);
      n++;
    }
  }
  return n;
}

/** Weiche Scheibe (RGBA) für die Rauchpunkte: weiß, Deckkraft fällt zum Rand glatt auf 0. */
export function smokePuffPixels(size: number): Uint8Array {
  const n = Math.max(2, Math.floor(size));
  const data = new Uint8Array(n * n * 4);
  const mid = (n - 1) / 2;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const t = Math.min(1, Math.max(0, 1 - Math.hypot(x - mid, y - mid) / (n / 2)));
      const o = (y * n + x) * 4;
      data[o] = 255;
      data[o + 1] = 255;
      data[o + 2] = 255;
      data[o + 3] = Math.round(t * t * (3 - 2 * t) * 255);
    }
  }
  return data;
}

const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/** Deklarationen des Vertex-Shaders (hinter `#include <common>`). */
export const SMOKE_VERTEX_DECLARATIONS = `
attribute float aSmokeRand;
uniform float uSmokeTime;
uniform float uSmokeMaxPx;
varying float vSmokeAlpha;
`;

/** Ersatz für `#include <begin_vertex>`: Weltposition des Rauchpunkts aus Kamin (`position`), Zeit und Zufallszahl (Gleichungen wie `smokeAge`/`smokeOffset`/`smokeAlpha`). */
export const SMOKE_VERTEX_BEGIN = `
float smokeAge = fract( uSmokeTime / ${f(SMOKE_LIFE)} + aSmokeRand );
float smokeT = smokeAge * ${f(SMOKE_LIFE)};
vec3 transformed = position;
transformed.x += ${f(SMOKE_WIND[0])} * smokeT + ${f(SMOKE_SWAY)} * sin( smokeT * 1.3 + aSmokeRand * 31.0 ) * smokeAge;
transformed.y += ${f(SMOKE_RISE)} * smokeT;
transformed.z += ${f(SMOKE_WIND[1])} * smokeT + ${f(SMOKE_SWAY)} * cos( smokeT * 1.1 + aSmokeRand * 17.0 ) * smokeAge;
vSmokeAlpha = smoothstep( 0.0, 0.08, smokeAge ) * ( 1.0 - smoothstep( 0.45, 1.0, smokeAge ) ) * ${f(SMOKE_OPACITY)};
`;

/** Ersatz für `gl_PointSize = size;`: wachsende Größe. Vor `#include <logdepthbuf_vertex>`: nicht größer als `uSmokeMaxPx` Bildpunkte. */
export const SMOKE_VERTEX_SIZE = `gl_PointSize = size * ( ${f(SMOKE_SIZE0)} + ${f(SMOKE_GROW)} * smokeAge );`;
export const SMOKE_VERTEX_CLAMP = 'gl_PointSize = min( gl_PointSize, uSmokeMaxPx );';
/** Fragment-Shader: Deklaration und Anwendung der Deckkraft. */
export const SMOKE_FRAGMENT_DECLARATIONS = 'varying float vSmokeAlpha;';
export const SMOKE_FRAGMENT_ALPHA = 'diffuseColor.a *= vSmokeAlpha;';
