// Pistenmaterial im Shader, rein: Konstanten und GLSL-Text, ohne three und DOM, damit Text und Werte testbar
// sind. Eingehängt wird er in `piste-render.ts` (nur „mittel“ und „hoch“, auf dem Schneematerial aus `render/surface-material.ts`;
// „niedrig“ bleibt Lambert mit Vertexfarben). Je Eckpunkt liegen Pistenkoordinaten und die Werte der Piste als Attribute vor
// (`PISTE_ATTRIBUTES`), weil sich alle Pisten einer Überlagerungs-Ebene ein Material teilen.
//
// Was der Shader zeichnet:
// - Farbe: nah Schnee mit weichem, farbigem Randstreifen; fern (Strategie) die Pistenfarbe als Fläche, Übergang nach Abstand.
// - Weicher Rand: die äußersten Zentimeter laufen über Alpha ins Gelände aus (Material durchsichtig, schreibt aber Tiefe).
// - Walzrillen: Normalen-Muster quer zur Piste (Streifen in Fahrtrichtung), nah voll, mit Abstand und Bildpunktgröße ausgeblendet.
// - Zustand: Rinnen und Flecken als Helligkeit, Buckel als Normalen-Muster aus der Schnee-Rauschtextur (ein Abruf mehr).

/** Breite des farbigen Randstreifens (m); auch die Geometrie (Randspalten für „niedrig“) nutzt sie. */
export const PISTE_EDGE_WIDTH = 1.5;
/** Halbe Breite des weichen Übergangs am inneren Rand des Farbstreifens (m), mindestens ein Bildpunkt. */
export const PISTE_STRIP_SOFT = 0.35;
/** Breite des Alpha-Auslaufs am Außenrand (m), mindestens ein Bildpunkt. */
export const PISTE_SOFT_EDGE = 0.6;
/** Abstand zur Kamera (m): bis `PISTE_NEAR` Schnee mit Randstreifen, ab `PISTE_FAR` volle Farbfläche (`PISTE_FAR_FILL`). */
export const PISTE_NEAR = 120;
export const PISTE_FAR = 400;
/** Anteil der Pistenfarbe in der Fläche fern (Rest Schnee: bleibt hell genug, damit Zustand und Überlast-Labels lesbar bleiben). */
export const PISTE_FAR_FILL = 0.7;
/** Dunkle Pistenfarbe (schwarz, Helligkeit linear unter 0,1) bekommt nur diesen Teil der Füllung: mittelgrau statt asphaltdunkel. */
export const PISTE_DARK_FILL = 0.6;

/** Walzrillen: Wellenlänge quer zur Piste (m), größte Querneigung, Abstand der Ausblendung (m). */
export const CORDUROY_WAVE = 0.32;
export const CORDUROY_TILT = 0.12;
export const CORDUROY_FADE_START = 8;
export const CORDUROY_FADE_END = 30;
/** Bildpunktgröße als Bruchteil der Wellenlänge, zwischen denen ein Muster ausläuft (gegen Flimmern). */
export const PATTERN_FOOTPRINT_FROM = 0.08;
export const PATTERN_FOOTPRINT_TO = 0.25;

/** Zustand: Buckel- und Fleckenmuster (Wellenlänge m), Rinnen (Abstand quer m), Ausblendung nach Abstand (m). */
export const WEAR_WAVE = 4;
export const RUT_WAVE = 2.4;
export const WEAR_FADE_START = 25;
export const WEAR_FADE_END = 90;
/** Faktor von `PisteLook.bump` auf die Querneigung der Buckel. */
export const MOGUL_TILT = 2;

/**
 * Attribute je Eckpunkt (Name, Anzahl Werte), in dieser Reihenfolge hinter der Vertexfarbe gepackt (`PISTE_STRIDE`).
 * - `pisteUv`: Länge entlang der Mittellinie (m), quer −1 … 1 (Mitte 0, Rand ±1), halbe Breite (m), Stärke der Walzrillen.
 * - `pisteSide`: Querrichtung (x, z) in der Welt, Einheitsvektor; `quer` wächst in diese Richtung.
 * - `pisteWear`: Rinnen, Flecken, Buckel (`PisteLook.groove`, `noise`, `bump`).
 * - `pisteEdge`, `pisteSnow`: Pistenfarbe und Schneefarbe (linear, wie Vertexfarben).
 */
export const PISTE_ATTRIBUTES = [
  ['pisteUv', 4],
  ['pisteSide', 2],
  ['pisteWear', 3],
  ['pisteEdge', 3],
  ['pisteSnow', 3],
] as const;
/** Werte je Eckpunkt vor dem Zerschneiden: Vertexfarbe (3) und `PISTE_ATTRIBUTES`. */
export const PISTE_STRIDE = 3 + PISTE_ATTRIBUTES.reduce((sum, [, size]) => sum + size, 0);

const f = (value: number): string => value.toFixed(4);
const TAU = 2 * Math.PI;

/** Vertex-Zusatz hinter `#include <common>`. */
export const PISTE_VERTEX_DECLARATION = `attribute vec4 pisteUv;
attribute vec2 pisteSide;
attribute vec3 pisteWear;
attribute vec3 pisteEdge;
attribute vec3 pisteSnow;
varying vec4 vPisteUv;
varying vec2 vPisteSide;
varying vec3 vPisteWear;
varying vec3 vPisteEdge;
varying vec3 vPisteSnow;`;

/** Vertex-Zusatz hinter `#include <begin_vertex>`. */
export const PISTE_VERTEX_BODY = `vPisteUv = pisteUv;
vPisteSide = pisteSide;
vPisteWear = pisteWear;
vPisteEdge = pisteEdge;
vPisteSnow = pisteSnow;`;

/** Fragment-Zusatz hinter `#include <common>`. */
export const PISTE_FRAGMENT_DECLARATION = `varying vec4 vPisteUv;
varying vec2 vPisteSide;
varying vec3 vPisteWear;
varying vec3 vPisteEdge;
varying vec3 vPisteSnow;`;

/**
 * Fragment-Zusatz hinter `#include <color_fragment>`: Farbe, weicher Rand, Zustand als Helligkeit. Alle Ableitungen (`fwidth`) und der
 * Abruf der Rauschtextur (`snowNoise` aus dem Schnee-Zusatz, muss installiert sein) stehen vor jeder Verzweigung; die Werte nutzt der
 * Normalen-Teil weiter (gleicher Gültigkeitsbereich in `main`).
 */
export const PISTE_COLOR_GLSL = `float pisteDist = length( vViewPosition );
float pisteC = vPisteUv.y * vPisteUv.z;
float pisteEdgeM = vPisteUv.z - abs( pisteC );
float pistePx = fwidth( pisteC );
float pisteFoot = length( fwidth( vec2( pisteC, vPisteUv.x ) ) );
float pisteSoft = max( ${f(PISTE_STRIP_SOFT)}, pistePx );
float pisteStrip = 1.0 - smoothstep( ${f(PISTE_EDGE_WIDTH)} - pisteSoft, ${f(PISTE_EDGE_WIDTH)} + pisteSoft, pisteEdgeM );
float pisteFar = smoothstep( ${f(PISTE_NEAR)}, ${f(PISTE_FAR)}, pisteDist );
vec4 pisteN = snowNoise( vec2( pisteC, vPisteUv.x ) * ${f(1 / WEAR_WAVE)} + vec2( 23.7, 5.1 ) );
float pisteWearFade = ( 1.0 - smoothstep( ${f(WEAR_FADE_START)}, ${f(WEAR_FADE_END)}, pisteDist ) )
  * ( 1.0 - smoothstep( ${f(WEAR_WAVE * PATTERN_FOOTPRINT_FROM)}, ${f(WEAR_WAVE * PATTERN_FOOTPRINT_TO)}, pisteFoot ) );
float pisteRutFade = 1.0 - smoothstep( ${f(RUT_WAVE * PATTERN_FOOTPRINT_FROM)}, ${f(RUT_WAVE * PATTERN_FOOTPRINT_TO)}, pistePx );
float pisteRut = smoothstep( 0.3, 1.0, sin( pisteC * ${f(TAU / RUT_WAVE)} + pisteN.z * 4.0 ) ) * pisteRutFade;
float pisteShade = 1.0 + ( pisteN.w * 2.0 * vPisteWear.y - pisteRut * vPisteWear.x ) * pisteWearFade;
float pisteFill = ${f(PISTE_FAR_FILL)} * mix( ${f(PISTE_DARK_FILL)}, 1.0, clamp( dot( vPisteEdge, vec3( 0.2126, 0.7152, 0.0722 ) ) * 10.0, 0.0, 1.0 ) );
diffuseColor.rgb = mix( vPisteSnow, vPisteEdge, max( pisteStrip, pisteFar * pisteFill ) ) * pisteShade;
diffuseColor.a *= smoothstep( 0.0, max( ${f(PISTE_SOFT_EDGE)}, pistePx ), pisteEdgeM );
float pisteCordFade = vPisteUv.w * ( 1.0 - smoothstep( ${f(CORDUROY_FADE_START)}, ${f(CORDUROY_FADE_END)}, pisteDist ) )
  * ( 1.0 - smoothstep( ${f(CORDUROY_WAVE * PATTERN_FOOTPRINT_FROM)}, ${f(CORDUROY_WAVE * PATTERN_FOOTPRINT_TO)}, pistePx ) );`;

/**
 * Fragment-Zusatz hinter `#include <normal_fragment_maps>`: Walzrillen (Querneigung aus der Querkoordinate) und Buckel (Neigung aus
 * der Rauschtextur) in der Weltebene, über die Querrichtung `pisteSide` gedreht, in den Blickraum, in die Tangentialebene gedrückt.
 */
export const PISTE_NORMAL_GLSL = `{
  vec2 pisteTilt = vec2( ${f(CORDUROY_TILT)} * pisteCordFade * cos( pisteC * ${f(TAU / CORDUROY_WAVE)} ), 0.0 )
    + pisteN.xy * ( vPisteWear.z * ${f(MOGUL_TILT)} * pisteWearFade );
  if ( dot( pisteTilt, pisteTilt ) > 0.0 ) {
    vec2 pisteAlong = vec2( -vPisteSide.y, vPisteSide.x );
    vec2 pisteW = vPisteSide * pisteTilt.x + pisteAlong * pisteTilt.y;
    vec3 pisteV = ( viewMatrix * vec4( pisteW.x, 0.0, pisteW.y, 0.0 ) ).xyz;
    pisteV -= normal * dot( pisteV, normal );
    normal = normalize( normal + pisteV );
  }
}`;

/** Programm-Schlüssel des Zusatzes (Teil von `customProgramCacheKey`; trennt das Pistenprogramm vom Schneematerial des Geländes). */
export const PISTE_SHADER_KEY = 'piste-w3b-2';
