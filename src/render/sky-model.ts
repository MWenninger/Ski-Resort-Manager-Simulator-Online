// Himmel und Panorama, rein ohne three: Konstanten, Seed-Werte der Fernberge, GLSL-Text und Spiegel in TypeScript.
//
// Alles sitzt in der gemeinsamen Himmelsfunktion `atmoSky` (atmosphere-model.ts), nicht in eigenen Netzen: Die Kulisse ist ab 600 m
// hinter dem Kartenende genau `atmoSky` (Randfaktor 1, Kernbedingung N3) und schreibt Tiefe. Fernberge als Netze dahinter bekämen
// dort eine himmelfarbene Kerbe in Form der Kulissen-Silhouette; in `atmoSky` sind Kulisse und Kuppel dagegen per Konstruktion gleich.
// Kosten: kein Zeichenaufruf, kein Dreieck; nur Rechenzeit je Pixel der Kuppel und der Kulisse (Randfaktor > 0).
//
// Bestandteile in `atmoSky` (Reihenfolge): Verlauf → Sonnenscheibe (nur Kuppel) → Sonnenglanz → Wolken → Dunst → Glanz am Horizont
// → Fernberge. Die Berge sind deckend (nahe vor fernen) und verdecken Sonne und Wolken; vor ihnen liegt der Dunst der Strecke.
import type { Rng } from '../core/rng';
import { createRng, deriveSeed } from '../core/rng';

// --- Fernberge --------------------------------------------------------------------------------------------------------------

/**
 * Drei Bergketten auf Ellipsen um die Kartenmitte (Halbachsen x, z in m), von nah nach fern, mit dem Anteil, der vom Berg durch den
 * Dunst kommt (mal dem Durchlass der Strecke). Die nächste Ellipse umschließt den Kulissenring (Karte ± 1.200 m) mit Abstand.
 */
export interface PanoramaLayer {
  readonly a: number;
  readonly b: number;
  readonly clear: number;
}
export const PANORAMA_LAYERS: readonly PanoramaLayer[] = [
  { a: 6400, b: 5000, clear: 0.72 },
  { a: 8400, b: 7000, clear: 0.52 },
  { a: 10800, b: 9400, clear: 0.36 },
];
/** Gewichte der vier Kamm-Wellen (Summe 1); die vierte, feinste nur auf „mittel“/„hoch“. */
export const PANORAMA_WEIGHTS = [0.5, 0.28, 0.15, 0.07] as const;
/** Bereiche der ganzzahligen Frequenzen je Welle (Zyklen je Umlauf): ganzzahlig, damit der Kamm bei 360° ohne Sprung schließt. */
const FREQ_RANGES: readonly (readonly [number, number])[] = [
  [4, 7],
  [10, 15],
  [21, 29],
  [43, 59],
];
/**
 * Höhen je Kette als Anteil der Höhenspanne R der Karte (max − min) über dem Talboden: Grundhöhe, Spanne der Wellen, Zuschlag hinter
 * dem Gipfelrand (−z, Alpenhauptkamm), Abschlag zur Talseite (+z, offener Blick ins Tal). Fernere Ketten sind höher, damit sie über
 * die näheren schauen.
 */
const HEIGHT_SHARES: readonly (readonly [number, number, number, number])[] = [
  [0.25, 0.45, 0.15, 0.1],
  [0.35, 0.8, 0.3, 0.12],
  [0.5, 0.95, 0.35, 0.1],
];
/** Fuß der Berge: unterhalb Talboden − `PANORAMA_FOOT` sind sie ganz im Dunst, darüber blenden sie über `PANORAMA_FADE` m ein. */
export const PANORAMA_FOOT = 300;
export const PANORAMA_FADE = 500;
/**
 * Gipfel über dem Dunst: Die Ketten sind Wände auf ihrer Ellipse (von oben gesehen sonst ein harter Ring); unterhalb des Kamms nimmt
 * ihre Deckkraft über `PANORAMA_DEEP` m auf den Anteil `PANORAMA_DEEP_CLEAR` ab, so tauchen die Flanken in den Taldunst.
 */
export const PANORAMA_DEEP = 900;
export const PANORAMA_DEEP_CLEAR = 0.3;
/** Schneegrenze der Fernberge über der Baumgrenze der Karte (m). */
export const PANORAMA_SNOW_ABOVE_TREELINE = 120;

/** Seed-Werte der Fernberge (im Shader Uniforms `uPanoRidge`, `uPanoFreq`, `uPanoPhase`, `uPanoMisc`). */
export interface PanoramaSpec {
  /** Je Kette: Grundhöhe (m, absolut), Spanne (m), Zuschlag hinter dem Gipfel (m), Abschlag zum Tal (m). */
  readonly ridge: readonly (readonly [number, number, number, number])[];
  /** Je Kette vier ganzzahlige Frequenzen und Phasen. */
  readonly freq: readonly (readonly [number, number, number, number])[];
  readonly phase: readonly (readonly [number, number, number, number])[];
  /** Fuß (m), Einblendhöhe (m), Schneegrenze (m). */
  readonly foot: number;
  readonly fade: number;
  readonly snowLine: number;
}

function intBetween(rng: Rng, lo: number, hi: number): number {
  return lo + Math.min(hi - lo, Math.floor(rng.next() * (hi - lo + 1)));
}

/** Fernberge aus dem Seed und den Höhen der Karte (deterministisch, eigener Zufallsstrom). */
export function panoramaSpec(seed: number, minHeight: number, maxHeight: number, treeLine: number): PanoramaSpec {
  const rng = createRng(deriveSeed(seed, 'panorama'));
  const range = Math.max(200, maxHeight - minHeight);
  const ridge: [number, number, number, number][] = [];
  const freq: [number, number, number, number][] = [];
  const phase: [number, number, number, number][] = [];
  for (let k = 0; k < PANORAMA_LAYERS.length; k++) {
    const share = HEIGHT_SHARES[k]!;
    // Jede Kette etwas anders hoch (± 8 % der Spanne), damit die Staffel nicht schematisch wirkt.
    const jitter = (rng.next() - 0.5) * 0.16;
    ridge.push([minHeight + (share[0] + jitter) * range, share[1] * range, share[2] * range, share[3] * range]);
    const f = FREQ_RANGES.map(([lo, hi]) => intBetween(rng, lo, hi));
    freq.push([f[0]!, f[1]!, f[2]!, f[3]!]);
    phase.push([rng.next() * Math.PI * 2, rng.next() * Math.PI * 2, rng.next() * Math.PI * 2, rng.next() * Math.PI * 2]);
  }
  return { ridge, freq, phase, foot: minHeight - PANORAMA_FOOT, fade: PANORAMA_FADE, snowLine: treeLine + PANORAMA_SNOW_ABOVE_TREELINE };
}

/**
 * Kammhöhe (m) der Kette `k` am Winkel `theta` (auf der Einheitsellipse, `side` = z-Anteil −1 hinter dem Gipfel bis +1 Talseite) und
 * die Ableitung nach `theta` (nur die zwei groben Wellen, ohne den Zuschlag: Licht auf großen Flanken, keine Streifen); Spiegel von `skyPanoRidge` im GLSL. `detail` = 0 lässt die feinste Welle weg.
 */
export function panoramaRidge(spec: PanoramaSpec, k: number, theta: number, side: number, detail: number): { height: number; slope: number } {
  const r = spec.ridge[k]!;
  let h = 0;
  let dh = 0;
  for (let j = 0; j < 4; j++) {
    const w = PANORAMA_WEIGHTS[j]! * (j === 3 ? detail : 1);
    const f = spec.freq[k]![j]!;
    const arg = f * theta + spec.phase[k]![j]!;
    const s = Math.sin(arg);
    const g = 1 - Math.abs(s);
    h += w * g * g;
    if (j < 2) dh += w * -2 * g * Math.sign(s) * Math.cos(arg) * f;
  }
  const bias = r[2] * smooth01(-side) - r[3] * smooth01(side);
  return { height: r[0] + bias + r[1] * h, slope: r[1] * dh };
}

function smooth01(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/**
 * Abstand t ≥ 0 längs der waagerechten Blickrichtung (dx, dz, Einheitsvektor) von (px, pz) bis zur Ellipse mit Halbachsen a, b, und zwar
 * die **fernere** Schnittstelle (Spiegel des GLSL): Innen gibt es nur sie; steht die Kamera außerhalb einer Kette, sieht sie deren
 * Rückseite nicht, sondern die Kette auf der anderen Seite der Karte. Ohne Treffer null.
 */
export function rayEllipseFar(px: number, pz: number, dx: number, dz: number, a: number, b: number): number | null {
  const qx = dx / a;
  const qz = dz / b;
  const ux = px / a;
  const uz = pz / b;
  const qa = qx * qx + qz * qz;
  const qb = ux * qx + uz * qz;
  const qc = ux * ux + uz * uz - 1;
  const disc = qb * qb - qa * qc;
  if (disc <= 0) return null;
  const t = (-qb + Math.sqrt(disc)) / qa;
  return t > 0 ? t : null;
}

// --- Wolken, Sonne -----------------------------------------------------------------------------------------------------------

/** Höhe der Wolkenebene über der Kamera (m, Projektion je Blickrichtung) und Kantenlänge einer Rauschzelle (m). */
export const CLOUD_HEIGHT = 2600;
export const CLOUD_CELL = 1800;
/** Krümmung der Wolkenebene zum Horizont (verhindert unendlich gedehnte Wolken knapp über dem Horizont). */
const CLOUD_CURVE = 0.12;
/** Wie stark die Wolken der Kamera folgen (0 = fest am Himmel wie die Kuppel, 1 = fest über dem Boden). */
const CLOUD_PARALLAX = 0.5;
/** Rauschraster wiederholt sich nach so vielen Zellen; der Windversatz wird um ein Vielfaches davon zurückgesetzt (Genauigkeit). */
export const CLOUD_PERIOD = 256;
/** Wind der Wolken (m/s Anzeigezeit, Richtung x, z): gemächlich, ≈ eine Zelle in vier Minuten. */
export const CLOUD_WIND: readonly [number, number] = [6.5, 2.5];
/** Bedeckung (Anteil 0 bis 1, dezent), weiche Kante, Deckkraft, Ausblenden zum Horizont (Blickrichtung y). */
export const CLOUD_COVER = 0.3;
const CLOUD_SOFT = 0.2;
const CLOUD_OPACITY = 0.6;
const CLOUD_HORIZON = 0.14;
/**
 * Wolkenschatten am Boden (`skyCloudShade`): dasselbe Rauschen wie die Wolken, aber mit eigenem, kleinerem Raster am Boden
 * (`CLOUD_SHADOW_CELL`; mit dem Himmelsraster wären die Flecken 3–4 km groß und kaum zu sehen) und eigener Bedeckung (Uniform
 * `uAtmoCloudShadow` = (Stärke, Bedeckung); sonnig 0,45 ≈ 29 % des Bodens im Schatten, Messung mit einem TS-Spiegel des Rauschens).
 * 2 Oktaven, 3 auf „mittel“/„hoch“. Der Schatten zieht mit dem Wind (`uSkyCloud.xy`, Anzeigezeit) über den Hang, versetzt um den
 * Weg zur Sonne in `CLOUD_SHADOW_ALTITUDE` Höhe. `CLOUD_SHADOW_CELL` = `CLOUD_CELL` / 3, damit der Umbruch des Windversatzes
 * (`CLOUD_PERIOD` × `CLOUD_CELL`) ein Vielfaches der Rauschperiode bleibt (kein Sprung).
 */
const CLOUD_SHADOW_MIN_SUN = 0.2;
const CLOUD_SHADOW_SOFT = 0.12;
export const CLOUD_SHADOW_CELL = 600;
const CLOUD_SHADOW_ALTITUDE = 1200;
/** Schattenseite der Wolken (Anteil zur grauen Farbe) und Silberrand zur Sonne (nur „mittel“/„hoch“). */
const CLOUD_SHADE = 0.45;
const CLOUD_SILVER = 0.35;

/** Sonnenscheibe: Winkelradius (rad, ≈ 0,7°, größer als echt), Helligkeit (Faktor auf die Sonnenfarbe in sRGB-Kodierung). */
export const SUN_DISK_RADIUS = 0.012;
export const SUN_DISK_GAIN = 2.2;
/** Glanz um die Sonne: enger Kern (≈ 2°) und weiter Hof (≈ 8°, nur „mittel“/„hoch“); Stärke und Potenz des Kosinus. */
export const SUN_GLOW_CORE = 0.55;
export const SUN_GLOW_CORE_POWER = 900;
export const SUN_GLOW_WIDE = 0.2;
export const SUN_GLOW_WIDE_POWER = 50;
/** Sonnenglanz am Horizont unter der Sonne: Stärke (bei tiefer Sonne voll), Breite (Potenz), Abfall nach oben/unten. */
export const HORIZON_GLOW = 0.14;
const HORIZON_GLOW_POWER = 6;
const HORIZON_GLOW_FALL = 9;
/** Sonnenhöhe (Sinus) für „tief“ und „hoch“ (17° und 36°, wie `lighting.ts`). */
const SUN_LOW_SIN = Math.sin((17 * Math.PI) / 180);
const SUN_HIGH_SIN = Math.sin((36 * Math.PI) / 180);
/** Erst ab diesem Randfaktor zeigen Böden die Zusätze (Wolken, Glanz, Berge): ungekauftes Land der Karte (≤ 0,55) bleibt frei davon. */
export const SKY_EXTRAS_EDGE_START = 0.6;

/** Detailstufe des Himmels je Grafikqualität: 1 = Wolken 5 Oktaven, weiter Hof, feinste Kamm-Welle; 0 („niedrig“) = 3 Oktaven, ohne. */
export function skyDetailFor(quality: 'low' | 'medium' | 'high'): number {
  return quality === 'low' ? 0 : 1;
}

/** Windversatz der Wolken (m) nach `seconds` Anzeigezeit, auf eine Periode des Rauschens zurückgesetzt (bleibt nahtlos, siehe GLSL). */
export function cloudOffset(seconds: number): [number, number] {
  const period = CLOUD_PERIOD * CLOUD_CELL;
  const wrap = (v: number): number => ((v % period) + period) % period;
  return [wrap(CLOUD_WIND[0] * seconds), wrap(CLOUD_WIND[1] * seconds)];
}

const f = (value: number): string => {
  const text = value.toFixed(6);
  return text.includes('.') ? text : `${text}.0`;
};
const v3 = (r: number, g: number, b: number): string => `vec3( ${f(r)}, ${f(g)}, ${f(b)} )`;

/** Uniforms der Zusätze (Werte in `atmosphere.ts`). */
const SKY_UNIFORMS_GLSL = `
uniform vec3 uSkySun;
uniform highp vec4 uSkyCloud;
uniform highp vec4 uPanoRidge[ ${PANORAMA_LAYERS.length} ];
uniform highp vec4 uPanoFreq[ ${PANORAMA_LAYERS.length} ];
uniform highp vec4 uPanoPhase[ ${PANORAMA_LAYERS.length} ];
uniform highp vec4 uPanoMisc;
uniform vec2 uAtmoCloudShadow;
uniform float uSkySunVis;
`;

const PANO_SHAPE = `const vec3 PANO_SHAPE[ ${PANORAMA_LAYERS.length} ] = vec3[ ${PANORAMA_LAYERS.length} ]( ${PANORAMA_LAYERS.map((l) => v3(l.a, l.b, l.clear)).join(', ')} );`;

/**
 * GLSL der Zusätze; braucht `atmoHaze`, `atmoTransmittance` und die Atmosphäre-Uniforms davor. `uSkyCloud` = (Windversatz x, z in m,
 * Detail 0/1, Bedeckung), `uPanoMisc` = (Fuß, Einblendhöhe, Schneegrenze, aktiv 0/1), `uSkySun` = Sonnenfarbe (sRGB-Kodierung).
 */
export const SKY_FRAGMENT_GLSL = `${SKY_UNIFORMS_GLSL}${PANO_SHAPE}
float skyHash( vec2 i ) {
  i = mod( i, ${f(CLOUD_PERIOD)} );
  return fract( sin( dot( i, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}
float skyNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 g = fract( p );
  vec2 u = g * g * ( 3.0 - 2.0 * g );
  float a = mix( skyHash( i ), skyHash( i + vec2( 1.0, 0.0 ) ), u.x );
  float b = mix( skyHash( i + vec2( 0.0, 1.0 ) ), skyHash( i + vec2( 1.0, 1.0 ) ), u.x );
  return mix( a, b, u.y );
}
float skyCloudAmount( vec3 dir ) {
  if ( dir.y <= 0.0 || uSkyCloud.w <= 0.0 ) return 0.0;
  vec2 p = ( dir.xz / ( dir.y + ${f(CLOUD_CURVE)} ) * ${f(CLOUD_HEIGHT)} + cameraPosition.xz * ${f(CLOUD_PARALLAX)} + uSkyCloud.xy ) / ${f(CLOUD_CELL)};
  float octaves = uSkyCloud.z > 0.5 ? 5.0 : 3.0;
  float n = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  for ( int i = 0; i < 5; i ++ ) {
    if ( float( i ) >= octaves ) break;
    n += amp * skyNoise( p );
    norm += amp;
    p = p * 2.0 + vec2( 17.0, 9.0 );
    amp *= 0.5;
  }
  n /= norm;
  float edge = 1.0 - uSkyCloud.w;
  return smoothstep( edge, edge + ${f(CLOUD_SOFT)}, n ) * smoothstep( 0.0, ${f(CLOUD_HORIZON)}, dir.y );
}
float skyCloudShade( highp vec3 p ) {
  if ( uAtmoCloudShadow.x <= 0.0 || uSkyCloud.w <= 0.0 ) return 1.0;
  vec3 s = uAtmoSunDir;
  highp vec2 q = ( p.xz + s.xz / max( s.y, ${f(CLOUD_SHADOW_MIN_SUN)} ) * ${f(CLOUD_SHADOW_ALTITUDE)} + uSkyCloud.xy ) / ${f(CLOUD_SHADOW_CELL)};
  float n = 0.5 * skyNoise( q ) + 0.25 * skyNoise( q * 2.0 + vec2( 17.0, 9.0 ) );
  float norm = 0.75;
  if ( uSkyCloud.z > 0.5 ) {
    n += 0.125 * skyNoise( q * 4.0 + vec2( 51.0, 27.0 ) );
    norm = 0.875;
  }
  n /= norm;
  float edge = 1.0 - uAtmoCloudShadow.y;
  return 1.0 - uAtmoCloudShadow.x * smoothstep( edge - ${f(CLOUD_SHADOW_SOFT)}, edge + ${f(CLOUD_SHADOW_SOFT)}, n );
}
vec3 skyClouds( vec3 dir, vec3 sky, float amount ) {
  if ( amount <= 0.0 ) return sky;
  float toSun = max( dot( dir, uAtmoSunDir ), 0.0 );
  vec3 lit = mix( ${v3(0.97, 0.98, 1.0)}, uAtmoSunHaze, 0.3 ) * ( 1.0 + ${f(CLOUD_SILVER)} * uSkyCloud.z * pow( toSun, 12.0 ) );
  vec3 shade = mix( uAtmoSkyLow, ${v3(0.82, 0.85, 0.9)}, 0.65 );
  vec3 cloud = mix( lit, shade, smoothstep( 0.35, 1.0, amount ) * ${f(CLOUD_SHADE)} );
  return mix( sky, cloud, amount * ${f(CLOUD_OPACITY)} );
}
vec3 skySunGlow( vec3 dir ) {
  float c = max( dot( dir, uAtmoSunDir ), 0.0 );
  float glow = ${f(SUN_GLOW_CORE)} * pow( c, ${f(SUN_GLOW_CORE_POWER)} ) + uSkyCloud.z * ${f(SUN_GLOW_WIDE)} * pow( c, ${f(SUN_GLOW_WIDE_POWER)} );
  return uAtmoSunHaze * glow * uSkySunVis;
}
vec3 skyHorizonGlow( vec3 dir ) {
  vec2 h = normalize( dir.xz + vec2( 1.0e-5 ) );
  vec2 s = normalize( uAtmoSunDir.xz + vec2( 1.0e-5 ) );
  float low = 1.0 - smoothstep( ${f(SUN_LOW_SIN)}, ${f(SUN_HIGH_SIN)}, uAtmoSunDir.y );
  float glow = ${f(HORIZON_GLOW)} * ( 0.35 + 0.65 * low ) * pow( max( dot( h, s ), 0.0 ), ${f(HORIZON_GLOW_POWER)} ) * exp( - abs( dir.y ) * ${f(HORIZON_GLOW_FALL)} );
  return uAtmoSunHaze * glow * uSkySunVis;
}
vec3 skySunDisk( vec3 dir, vec3 sky, float cloud ) {
  float c = dot( dir, uAtmoSunDir );
  float angle = sqrt( max( 2.0 * ( 1.0 - c ), 0.0 ) );
  float disk = 1.0 - smoothstep( ${f(SUN_DISK_RADIUS * 0.75)}, ${f(SUN_DISK_RADIUS)}, angle );
  return mix( sky, uSkySun * ${f(SUN_DISK_GAIN)}, disk * ( 1.0 - 0.85 * cloud ) * uSkySunVis );
}
vec2 skyPanoRidge( int k, float theta, float side ) {
  vec4 fr = uPanoFreq[ k ];
  vec4 arg = fr * theta + uPanoPhase[ k ];
  vec4 s = sin( arg );
  vec4 g = 1.0 - abs( s );
  vec4 w = vec4( ${PANORAMA_WEIGHTS.slice(0, 3).map(f).join(', ')}, ${f(PANORAMA_WEIGHTS[3])} * uSkyCloud.z );
  float h = dot( w, g * g );
  float dh = dot( w * vec4( 1.0, 1.0, 0.0, 0.0 ), - 2.0 * g * sign( s ) * cos( arg ) * fr );
  vec4 r = uPanoRidge[ k ];
  float bias = r.z * smoothstep( 0.0, 1.0, - side ) - r.w * smoothstep( 0.0, 1.0, side );
  return vec2( r.x + bias + r.y * h, r.y * dh );
}
vec3 skyPanorama( vec3 dir, vec3 sky ) {
  if ( uPanoMisc.w < 0.5 ) return sky;
  float len = length( dir.xz );
  if ( len < 1.0e-4 ) return sky;
  vec2 d = dir.xz / len;
  float rise = dir.y / len;
  for ( int k = 0; k < ${PANORAMA_LAYERS.length}; k ++ ) {
    vec2 ab = PANO_SHAPE[ k ].xy;
    vec2 p = cameraPosition.xz / ab;
    vec2 q = d / ab;
    float qa = dot( q, q );
    float qb = dot( p, q );
    float disc = qb * qb - qa * ( dot( p, p ) - 1.0 );
    if ( disc <= 0.0 ) continue;
    float t = ( - qb + sqrt( disc ) ) / qa;
    if ( t <= 0.0 ) continue;
    vec2 e = ( cameraPosition.xz + d * t ) / ab;
    float theta = atan( e.y, e.x );
    vec2 ridge = skyPanoRidge( k, theta, e.y );
    float y = cameraPosition.y + rise * t;
    if ( y > ridge.x ) continue;
    vec2 tangent = vec2( - ab.x * sin( theta ), ab.y * cos( theta ) );
    float arc = length( tangent );
    vec2 tn = tangent / arc;
    float along = clamp( ridge.y / arc, -0.8, 0.8 ) * 0.6;
    vec3 normal = normalize( vec3( - d.x * 0.8 - tn.x * along, 0.7, - d.y * 0.8 - tn.y * along ) );
    float lit = 0.35 + 0.65 * clamp( dot( normal, uAtmoSunDir ), 0.0, 1.0 );
    float snow = smoothstep( uPanoMisc.z - 150.0, uPanoMisc.z + 150.0, y );
    vec3 snowColor = mix( ${v3(0.74, 0.8, 0.9)}, uSkySun * 0.98, lit );
    vec3 rockColor = ${v3(0.42, 0.48, 0.58)} * ( 0.75 + 0.35 * lit );
    vec3 mountain = mix( rockColor, snowColor, snow );
    float clear = PANO_SHAPE[ k ].z * atmoTransmittance( cameraPosition.y, vec3( d.x * t, y - cameraPosition.y, d.y * t ) )
      * smoothstep( uPanoMisc.x, uPanoMisc.x + uPanoMisc.y, y )
      * ( 1.0 - ${f(1 - PANORAMA_DEEP_CLEAR)} * smoothstep( 0.0, ${f(PANORAMA_DEEP)}, ridge.x - y ) );
    return mix( atmoHaze( dir ), mountain, clear );
  }
  return sky;
}
`;
