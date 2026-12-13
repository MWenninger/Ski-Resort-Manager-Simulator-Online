// Schneematerial, rein: welche Qualitätsstufe welches Material bekommt, die Werte je Art und der Shader-Text der feinen
// Normalen-Störung. Ohne three und DOM, damit die Auswahl und der Text getestet werden können; das Material baut `surface-material.ts`.
import type { Quality } from '../app/settings';

/** Art des Schneematerials: Lambert (niedrig, wie vor W1d) oder Standard-Material mit Glanz und feinen Normalen (mittel, hoch). */
export type SnowMaterialKind = 'lambert' | 'standard';

/** Welches Material eine Qualitätsstufe bekommt: nur „niedrig“ bleibt bei Lambert (kein Mehraufwand im Fragment-Shader). */
export function snowMaterialFor(quality: Quality): SnowMaterialKind {
  return quality === 'low' ? 'lambert' : 'standard';
}

/** Oberfläche: Gelände (Boden, Kulisse) oder Piste (gewalzt, glatter). */
export type SnowSurface = 'terrain' | 'piste';

export interface SnowSpec {
  /** Rauheit des Standard-Materials (0 = Spiegel, 1 = matt); Schnee ist dielektrisch (metalness 0). */
  readonly roughness: number;
  /**
   * Stärke der Normalen-Störung: Faktor auf die Weltebenen-Neigung aus dem Value-Noise (Rauschwerte ±0,5 mal Gewichte, mal 2).
   * Per Augenschein abgestimmt: der helle Schnee ist nach dem Tone-Mapping fast weiß, kleine Werte (< 1) bleiben unsichtbar.
   */
  readonly bump: number;
  /** W3c: Stärke der Körnung (dritte, feinste Oktave, Faktor auf die Neigung wie `bump`). */
  readonly grain: number;
  /** W3c: Stärke der Windverwehungen (lange Wellen quer zur Windrichtung, Neigung entlang des Winds). */
  readonly drift: number;
  /** W3c: Helligkeit des Glitzerns in Sonnenrichtung (zusätzliche Ausstrahlung einzelner Kristallpunkte; 0 = aus). */
  readonly glitter: number;
}

export const SNOW_SPECS: Readonly<Record<SnowSurface, SnowSpec>> = {
  terrain: { roughness: 0.8, bump: 1.2, grain: 0.9, drift: 0.8, glitter: 1.6 },
  piste: { roughness: 0.6, bump: 0.6, grain: 0.35, drift: 0.2, glitter: 0.8 },
};

/** Wellenlängen der beiden Oktaven (m) und ihr Anteil an der Störung. */
export const SNOW_WAVE_WIDE = 3;
export const SNOW_WAVE_FINE = 0.9;
export const SNOW_WEIGHT_WIDE = 0.65;
export const SNOW_WEIGHT_FINE = 0.35;
/** W3c: Wellenlänge der Körnung und Gewicht der Oktave (Textur-Abruf Nummer drei, nur innerhalb der Ausblendung). */
export const SNOW_WAVE_GRAIN = 0.35;
export const SNOW_WEIGHT_GRAIN = 0.5;
/** W3c: Windrichtung in der Weltebene (x, z; normiert), Wellenlänge der Verwehungen (m) und Verzerrung durch das Rauschen (Bogenmaß). */
export const SNOW_WIND = [0.8, 0.6] as const;
export const SNOW_DRIFT_WAVE = 2.4;
export const SNOW_DRIFT_WARP = 5;
/** W3c: Glitzer: Schwelle des Kristallpunkts im Rauschen (0..0,5 über der Mitte), Schärfe des Glanzpunkts. */
export const SNOW_GLITTER_FLAKE_FROM = 0.36;
export const SNOW_GLITTER_FLAKE_TO = 0.46;
export const SNOW_GLITTER_SHARPNESS = 24;
/** Abstand zur Kamera (m), ab dem die Störung ausläuft (null ab `SNOW_FADE_END`): weiter weg würde sie flimmern. */
export const SNOW_FADE_START = 20;
export const SNOW_FADE_END = 60;
/** Bildpunktgröße (m) als Bruchteil der Wellenlänge, zwischen denen eine Oktave ausläuft (gegen Flimmern bei streifendem Blick). */
export const SNOW_FOOTPRINT_FROM = 0.06;
export const SNOW_FOOTPRINT_TO = 0.25;

const f = (value: number): string => value.toFixed(4);

/** Vertex-Zusatz: Weltposition (für die Noise-Koordinaten). Anker: `#include <common>` und `#include <project_vertex>`. */
export const SNOW_VERTEX_DECLARATION = 'varying vec3 vSnowPos;';
export const SNOW_VERTEX_BODY = 'vSnowPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;';

/** Kantenlänge der Rausch-Textur (Texel); sie wiederholt sich nach `SNOW_NOISE_SIZE * Wellenlänge` Metern (Oktave 1: 192 m). */
export const SNOW_NOISE_SIZE = 64;

/**
 * Inhalt der Rausch-Textur (RGBA, 8 Bit): ganzzahliger Hash je Texel, vier unabhängige Werte, ohne Zufallsquelle (`Math.random`
 * ist verboten) und deshalb auf jedem Rechner gleich. Die Textur ersetzt die Hash-Rechnung im Fragment-Shader (billiger).
 */
export function snowNoiseData(size: number = SNOW_NOISE_SIZE): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    for (let c = 0; c < 4; c++) {
      let h = Math.imul(i * 4 + c + 1, 0x9e3779b1);
      h ^= h >>> 15;
      h = Math.imul(h, 0x85ebca6b);
      h ^= h >>> 13;
      h = Math.imul(h, 0xc2b2ae35);
      h ^= h >>> 16;
      data[i * 4 + c] = h & 0xff;
    }
  }
  return data;
}

/** Fragment-Zusatz, Teil 1: Rausch-Textur (linear gefiltert, wiederholend); ein Abruf liefert die Neigung von zwei Oktaven (rg und ba). */
export const SNOW_FRAGMENT_DECLARATION = `varying vec3 vSnowPos;
uniform sampler2D uSnowNoise;
vec4 snowNoise( vec2 p ) {
  return texture2D( uSnowNoise, p * ${(1 / SNOW_NOISE_SIZE).toFixed(6)} ) - 0.5;
}`;

/**
 * Fragment-Zusatz, Teil 2 (hinter `#include <normal_fragment_maps>`): Neigung aus zwei Oktaven Rauschen (Textur) in der Weltebene,
 * in den Blickraum gedreht, in die Tangentialebene gedrückt, auf die Normale addiert. Ausblendung nach Kamera-Abstand und nach
 * Bildpunktgröße (`fwidth`, vor der Verzweigung berechnet).
 */
export function snowNormalGlsl(surface: SnowSurface): string {
  const { bump, grain, drift, glitter } = SNOW_SPECS[surface];
  return `{
  float snowDist = length( vViewPosition );
  float snowFade = 1.0 - smoothstep( ${f(SNOW_FADE_START)}, ${f(SNOW_FADE_END)}, snowDist );
  float snowPx = length( fwidth( vSnowPos.xz ) );
  if ( snowFade > 0.0 ) {
    float snowWide = 1.0 - smoothstep( ${f(SNOW_WAVE_WIDE * SNOW_FOOTPRINT_FROM)}, ${f(SNOW_WAVE_WIDE * SNOW_FOOTPRINT_TO)}, snowPx );
    float snowFine = 1.0 - smoothstep( ${f(SNOW_WAVE_FINE * SNOW_FOOTPRINT_FROM)}, ${f(SNOW_WAVE_FINE * SNOW_FOOTPRINT_TO)}, snowPx );
    float snowGrain = 1.0 - smoothstep( ${f(SNOW_WAVE_GRAIN * SNOW_FOOTPRINT_FROM)}, ${f(SNOW_WAVE_GRAIN * SNOW_FOOTPRINT_TO)}, snowPx );
    vec4 snowA = snowNoise( vSnowPos.xz / ${f(SNOW_WAVE_WIDE)} );
    vec4 snowB = snowNoise( vSnowPos.xz / ${f(SNOW_WAVE_FINE)} + 11.3 );
    vec2 snowT = snowA.rg * ( snowWide * ${f(SNOW_WEIGHT_WIDE)} ) + snowB.ba * ( snowFine * ${f(SNOW_WEIGHT_FINE)} );
    // Windverwehungen: Wellen quer zum Wind, Phase vom weiten Rauschen verzogen, Höhe vom Rauschen moduliert; Neigung entlang des Winds.
    vec2 snowWind = vec2( ${f(SNOW_WIND[0])}, ${f(SNOW_WIND[1])} );
    float snowPhase = dot( vSnowPos.xz, snowWind ) / ${f(SNOW_DRIFT_WAVE)} + snowA.b * ${f(SNOW_DRIFT_WARP)};
    snowT += snowWind * ( cos( snowPhase ) * ( 0.5 + snowA.a ) * ( snowWide * ${f(drift * 0.25)} ) );
    // Körnung und Glitzer: feinste Oktave (ein zusätzlicher Abruf), nur wo der Bildpunkt klein genug ist.
    float snowSparkle = 0.0;
    if ( snowGrain > 0.0 ) {
      vec4 snowC = snowNoise( vSnowPos.xz / ${f(SNOW_WAVE_GRAIN)} + 5.7 );
      snowT += snowC.rg * ( snowGrain * ${f(SNOW_WEIGHT_GRAIN * grain)} );
      snowSparkle = smoothstep( ${f(SNOW_GLITTER_FLAKE_FROM)}, ${f(SNOW_GLITTER_FLAKE_TO)}, snowC.b ) * snowGrain;
    }
    vec3 snowV = ( viewMatrix * vec4( snowT.x, 0.0, snowT.y, 0.0 ) ).xyz * ( 2.0 * ${f(bump)} * snowFade );
    snowV -= normal * dot( snowV, normal );
    normal = normalize( normal + snowV );
#if NUM_DIR_LIGHTS > 0
    // Glitzer in Sonnenrichtung: Halbvektor aus Sonne (erste Richtungslicht) und Blick, Kristallpunkte als Maske.
    vec3 snowH = normalize( directionalLights[ 0 ].direction + normalize( vViewPosition ) );
    float snowGlint = pow( max( dot( normal, snowH ), 0.0 ), ${f(SNOW_GLITTER_SHARPNESS)} );
    totalEmissiveRadiance += directionalLights[ 0 ].color * ( snowSparkle * snowGlint * snowFade * ${f(glitter)} );
#endif
  }
}`;
}
