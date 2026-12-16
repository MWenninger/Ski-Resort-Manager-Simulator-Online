// Nachbearbeitung der Stufe „hoch“ (G4 Umgebungsverdeckung und Glanz, G7 Bewegungsunschärfe), rein ohne three: Konstanten, Stärke der
// Unschärfe aus dem Tempo und der GLSL-Text der Vollbild-Durchgänge. Zeichnung: `post-effects.ts`, eingehängt in `app/render-pipeline.ts`
// zwischen Szene und Linse (alles läuft im linearen HDR-Zwischenpuffer vor dem Tone-Mapping).
//
// Kosten (je Bild, nur „hoch“, nur wenn die Wirkung an ist): Umgebungsverdeckung 1 Durchgang in halber Auflösung (13 Tiefen-Abtastungen),
// Glanz 3 Durchgänge in Viertelauflösung (Auszug, Weichzeichnen waagerecht und senkrecht), dazu 1 gemeinsamer Mischdurchgang in voller
// Auflösung (Bewegungsunschärfe nur am Bildrand mit bis zu 6 Abtastungen). Keine zusätzlichen Zeichenaufrufe der Szene: die Tiefe kommt
// als Tiefentextur aus dem Szenen-Durchgang, die Normalen werden aus der Tiefe rekonstruiert.
import { smoothstep } from '../core/math';

// --- Umgebungsverdeckung ----------------------------------------------------------------------------------------------------

/** Halbmesser der Abtastung in der Welt (m): Kontaktschatten an Gebäudesockeln, Stämmen, Stützenfüßen. */
export const AO_RADIUS = 1.6;
/** Stärke (0 = keine, 1 = voll) und Versatz gegen Selbstverdeckung flacher Flächen (Kosinus). */
export const AO_STRENGTH = 0.55;
export const AO_BIAS = 0.08;
/** Größter Halbmesser im Bild (Anteil der Bildhöhe): ganz nah würde die Abtastung sonst über den halben Schirm streuen. */
export const AO_MAX_SCREEN_RADIUS = 0.08;
/** Ausblenden nach Blickabstand (m): bis zum ersten Wert voll, ab dem zweiten keine (dort liegt Dunst, Grau würde stören). */
export const AO_FADE: readonly [number, number] = [60, 140];
/** Zahl der Abtastungen je Bildpunkt (Spirale, je 2 × 2 Bildpunkte gedreht). */
export const AO_SAMPLES = 8;

// --- Glanz --------------------------------------------------------------------------------------------------------------------

/**
 * Schwelle im linearen HDR-Puffer (vor Belichtung und Tone-Mapping, `app/lighting-model.ts`): Schnee in der Sonne liegt bei ≈ 0,7 (flach)
 * bis ≈ 0,9 (zur Sonne geneigt), im Schatten unter 0,4; die Sonnenscheibe weit über 1. Nur was über der Schwelle liegt, glänzt.
 */
export const BLOOM_THRESHOLD = 0.82;
/** Weicher Einsatz um die Schwelle (Breite) und Stärke, mit der der Glanz addiert wird (dezent). */
export const BLOOM_KNEE = 0.18;
export const BLOOM_STRENGTH = 0.35;
/** Weite des Weichzeichners (Vielfaches des Texelabstands in Viertelauflösung). */
export const BLOOM_SPREAD = 1.6;

// --- Bewegungsunschärfe -----------------------------------------------------------------------------------------------------

/** Tempo (m/s), ab dem die Unschärfe einsetzt, und ab dem sie voll ist (54 und 126 km/h; Höchsttempo 150 km/h). */
export const MOTION_BLUR_FROM = 15;
export const MOTION_BLUR_FULL = 35;
/** Größte Verschiebung (Anteil des Abstands zur Bildmitte) am Bildrand bei voller Stärke. */
export const MOTION_BLUR_MAX = 0.045;
/** Radius (Bildmitte 0, Bildrand oben/unten 1), ab dem die Unschärfe einsetzt und bis zu dem sie voll wird. */
export const MOTION_BLUR_EDGE: readonly [number, number] = [0.45, 1.15];
/** Abtastungen der Unschärfe. */
export const MOTION_BLUR_TAPS = 6;

/** Stärke der Bewegungsunschärfe 0 bis 1 zum Tempo (m/s). */
export function motionBlurAmount(speed: number): number {
  if (!Number.isFinite(speed)) return 0;
  return smoothstep(MOTION_BLUR_FROM, MOTION_BLUR_FULL, speed);
}

/** Werte der Wirkungen (im Spiel Uniforms; Dev-Regler `__post`). */
export interface PostEffectsParams {
  aoRadius: number;
  aoStrength: number;
  bloomThreshold: number;
  bloomKnee: number;
  bloomStrength: number;
  motionBlurMax: number;
}

export const DEFAULT_POST_EFFECTS_PARAMS: Readonly<PostEffectsParams> = {
  aoRadius: AO_RADIUS,
  aoStrength: AO_STRENGTH,
  bloomThreshold: BLOOM_THRESHOLD,
  bloomKnee: BLOOM_KNEE,
  bloomStrength: BLOOM_STRENGTH,
  motionBlurMax: MOTION_BLUR_MAX,
};

const f = (value: number): string => {
  const text = value.toFixed(6);
  return text.includes('.') ? text : `${text}.0`;
};

/** Vertex-Shader aller Vollbild-Durchgänge. */
export const POST_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

/**
 * Umgebungsverdeckung in halber Auflösung: Lage im Blickraum aus der Tiefe (`uProjInv`), Normale aus den nächsten Nachbarn, Spirale mit
 * `AO_SAMPLES` Abtastungen. Ausgabe: R = Verdeckung (1 = frei), G = Blickabstand (m) für das Hochrechnen am Rand von Gegenständen.
 */
export const AO_FRAGMENT_SHADER = /* glsl */ `
uniform highp sampler2D tDepth;
uniform highp mat4 uProjInv;
uniform float uProjScale;
uniform float uAspect;
uniform vec2 uDepthTexel;
uniform float uRadius;
uniform float uStrength;
varying vec2 vUv;
highp vec3 aoViewPos( vec2 uv ) {
  float d = texture2D( tDepth, uv ).x;
  highp vec4 p = uProjInv * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
  return p.xyz / p.w;
}
void main() {
  float depth = texture2D( tDepth, vUv ).x;
  if ( depth >= 1.0 ) {
    gl_FragColor = vec4( 1.0, 1.0e4, 0.0, 1.0 );
    return;
  }
  highp vec3 p = aoViewPos( vUv );
  float dist = - p.z;
  float fade = 1.0 - smoothstep( ${f(AO_FADE[0])}, ${f(AO_FADE[1])}, dist );
  if ( fade <= 0.0 ) {
    gl_FragColor = vec4( 1.0, dist, 0.0, 1.0 );
    return;
  }
  highp vec3 pr = aoViewPos( vUv + vec2( uDepthTexel.x, 0.0 ) );
  highp vec3 pl = aoViewPos( vUv - vec2( uDepthTexel.x, 0.0 ) );
  highp vec3 pu = aoViewPos( vUv + vec2( 0.0, uDepthTexel.y ) );
  highp vec3 pd = aoViewPos( vUv - vec2( 0.0, uDepthTexel.y ) );
  highp vec3 dx = abs( pr.z - p.z ) < abs( p.z - pl.z ) ? pr - p : p - pl;
  highp vec3 dy = abs( pu.z - p.z ) < abs( p.z - pd.z ) ? pu - p : p - pd;
  vec3 n = normalize( cross( dx, dy ) );
  float screen = min( uRadius * uProjScale / max( dist, 0.01 ), ${f(AO_MAX_SCREEN_RADIUS)} );
  vec2 pixel = floor( gl_FragCoord.xy );
  float rot = 6.2831853 * ( 0.25 * mod( pixel.x + 2.0 * pixel.y, 4.0 ) + 0.125 * mod( pixel.y, 2.0 ) );
  float r2 = uRadius * uRadius;
  float sum = 0.0;
  for ( int i = 0; i < ${AO_SAMPLES}; i ++ ) {
    float a = ( float( i ) + 0.5 ) / ${f(AO_SAMPLES)};
    float angle = a * 6.2831853 * 2.5 + rot;
    vec2 offset = vec2( cos( angle ) / uAspect, sin( angle ) ) * screen * a;
    highp vec3 v = aoViewPos( vUv + offset ) - p;
    float vv = dot( v, v );
    float vn = dot( v, n ) * inversesqrt( vv + 1.0e-4 );
    sum += max( vn - ${f(AO_BIAS)}, 0.0 ) * max( 1.0 - vv / r2, 0.0 );
  }
  float ao = 1.0 - uStrength * fade * clamp( sum / ${f(AO_SAMPLES)} * 2.0, 0.0, 1.0 );
  gl_FragColor = vec4( ao, dist, 0.0, 1.0 );
}
`;

/** Glanz, Schritt 1: helle Anteile über der Schwelle, 4 × 4 Bildpunkte gemittelt (4 bilineare Abtastungen) in Viertelauflösung. */
export const BLOOM_BRIGHT_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
vec3 bright( vec3 c ) {
  float l = max( max( c.r, c.g ), c.b );
  float soft = clamp( l - uThreshold + uKnee, 0.0, 2.0 * uKnee );
  soft = soft * soft / ( 4.0 * uKnee + 1.0e-5 );
  float w = max( soft, l - uThreshold ) / max( l, 1.0e-4 );
  return c * w;
}
void main() {
  vec3 c = bright( texture2D( tDiffuse, vUv + uTexel * vec2( -1.0, -1.0 ) ).rgb );
  c += bright( texture2D( tDiffuse, vUv + uTexel * vec2( 1.0, -1.0 ) ).rgb );
  c += bright( texture2D( tDiffuse, vUv + uTexel * vec2( -1.0, 1.0 ) ).rgb );
  c += bright( texture2D( tDiffuse, vUv + uTexel * vec2( 1.0, 1.0 ) ).rgb );
  gl_FragColor = vec4( min( c * 0.25, vec3( 8.0 ) ), 1.0 );
}
`;

/** Glanz, Schritt 2 und 3: Gauß mit 9 Gewichten über 5 bilineare Abtastungen in Richtung `uDir` (Texelschritt). */
export const BLOOM_BLUR_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 c = texture2D( tDiffuse, vUv ).rgb * 0.227027;
  c += texture2D( tDiffuse, vUv + uDir * 1.384615 ).rgb * 0.316216;
  c += texture2D( tDiffuse, vUv - uDir * 1.384615 ).rgb * 0.316216;
  c += texture2D( tDiffuse, vUv + uDir * 3.230769 ).rgb * 0.070270;
  c += texture2D( tDiffuse, vUv - uDir * 3.230769 ).rgb * 0.070270;
  gl_FragColor = vec4( c, 1.0 );
}
`;

/**
 * Mischen in voller Auflösung: Bewegungsunschärfe zur Bildmitte hin (nur am Rand), Umgebungsverdeckung (bilateral aus der halben
 * Auflösung hochgerechnet, nach Blickabstand gewichtet), Glanz addiert. Schalter als Uniforms (0 = aus), damit ein Programm genügt.
 */
export const COMBINE_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tAO;
uniform sampler2D tBloom;
uniform vec2 uAOTexel;
uniform float uAOOn;
uniform float uBloom;
uniform float uMotion;
uniform float uAspect;
varying vec2 vUv;
void main() {
  vec4 color = texture2D( tDiffuse, vUv );
  if ( uMotion > 0.0 ) {
    vec2 fromCenter = vUv - 0.5;
    float r = length( fromCenter * vec2( uAspect, 1.0 ) ) * 2.0;
    float amount = uMotion * smoothstep( ${f(MOTION_BLUR_EDGE[0])}, ${f(MOTION_BLUR_EDGE[1])}, r );
    if ( amount > 1.0e-4 ) {
      vec3 sum = color.rgb;
      for ( int i = 1; i < ${MOTION_BLUR_TAPS}; i ++ ) {
        sum += texture2D( tDiffuse, vUv - fromCenter * amount * float( i ) / ${f(MOTION_BLUR_TAPS - 1)} ).rgb;
      }
      color.rgb = sum / ${f(MOTION_BLUR_TAPS)};
    }
  }
  if ( uAOOn > 0.5 ) {
    vec2 c = texture2D( tAO, vUv ).rg;
    float wsum = 1.0;
    float ao = c.r;
    for ( int i = 0; i < 4; i ++ ) {
      vec2 o = vec2( i < 2 ? -1.0 : 1.0, mod( float( i ), 2.0 ) < 0.5 ? -1.0 : 1.0 ) * uAOTexel;
      vec2 s = texture2D( tAO, vUv + o ).rg;
      float w = 1.0 / ( 1.0 + 40.0 * abs( s.g - c.g ) / max( c.g, 0.1 ) );
      ao += s.r * w;
      wsum += w;
    }
    color.rgb *= ao / wsum;
  }
  if ( uBloom > 0.0 ) color.rgb += texture2D( tBloom, vUv ).rgb * uBloom;
  gl_FragColor = color;
}
`;
