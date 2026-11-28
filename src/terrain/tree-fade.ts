// Sanfter Übergang zwischen 3D-Baum und Bildtafel (Version 1.4.10): Im Übergangsband hinter der Nahzone (`near` bis `near + band` Meter
// von der Kamera) werden die 3D-Bäume aus- und die Bildtafeln eingeblendet, ohne Transparenz: ein Bildschirmraster-Muster
// (Interleaved-Gradient-Noise je Pixel) verwirft Pixel. Beide Seiten nutzen dieselbe Schwelle, aber gegenläufig, daher deckt jedes Pixel
// genau eines von beiden (keine Löcher, kein Doppeltes), ohne Sortierung und ohne Flackern bei Kamerabewegung (das Muster hängt am
// Bildschirm, der Anteil nur am Abstand). Die Rechnung steht als reine Funktion (getestet) und als GLSL im Vertex-/Fragment-Shader.
// Gewählt gegenüber Alpha-Blending (bräuchte Sortierung der Instanzen) und gegenüber Größenänderung (der Baum „wächst“ sichtbar).
import * as THREE from 'three';
import { smoothstep } from './noise';

/** Breite des Übergangsbands in Metern. */
export const TREE_FADE_BAND = 150;

/** Anteil der Bildtafel im Band: 0 = nur 3D-Baum (näher als `near`), 1 = nur Bildtafel (ferner als `near + band`). */
export function treeFadeAmount(distance: number, near: number, band: number = TREE_FADE_BAND): number {
  return smoothstep(near, near + band, distance);
}

/** Pixelrauschen 0 bis 1 am Bildschirm (Interleaved Gradient Noise), Spiegel des Shaders. */
export function ditherNoise(x: number, y: number): number {
  const inner = (x * 0.06711056 + y * 0.00583715) % 1;
  return (52.9829189 * inner) % 1;
}

/** Ob das Pixel gezeichnet wird: 3D-Baum, solange der Bildtafel-Anteil höchstens das Rauschen ist; Bildtafel im Rest (gegenläufig). */
export function ditherKeeps(role: TreeFadeRole, fade: number, noise: number): boolean {
  return role === 'model' ? fade <= noise : fade > noise;
}

/** Grenzen für die Verteilung auf die Meshes (als Quadrate): 3D-Modell bis `modelMaxSquared`, Bildtafel ab `billboardMinSquared`; `margin` = Kamerabewegung bis zur Neuverteilung. */
export function lodRanges(near: number, band: number, margin: number): { modelMaxSquared: number; billboardMinSquared: number } {
  const modelMax = near + band + margin;
  const billboardMin = Math.max(0, near - margin);
  return { modelMaxSquared: modelMax * modelMax, billboardMinSquared: billboardMin * billboardMin };
}

export type TreeFadeRole = 'model' | 'billboard';

/** Gemeinsame Uniform: Beginn und Ende des Bands (Abstand zur Kamera in Metern). */
export interface TreeFadeUniform {
  value: THREE.Vector2;
}

export function createTreeFadeUniform(near: number): TreeFadeUniform {
  return { value: new THREE.Vector2(near, near + TREE_FADE_BAND) };
}

export function setTreeFadeRange(uniform: TreeFadeUniform, near: number): void {
  uniform.value.set(near, near + TREE_FADE_BAND);
}

/**
 * Hängt das Ausblenden an ein Material mit Instanzen: Der Vertex-Shader bestimmt den Bildtafel-Anteil aus dem Abstand der Instanzmitte
 * zur Kamera, der Fragment-Shader verwirft Pixel nach `ditherKeeps`. Läuft nach einem schon gesetzten `onBeforeCompile`; bei der
 * Bildtafel muss `bbCenter` (Mitte in Weltkoordinaten) im Vertex-Shader schon stehen.
 */
export function installTreeFade(material: THREE.Material, uniform: TreeFadeUniform, role: TreeFadeRole): void {
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.uTreeFade = uniform;
    const center = role === 'billboard' ? 'bbCenter' : '( modelMatrix * instanceMatrix[ 3 ] ).xyz';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uTreeFade;\nvarying float vTreeFade;')
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
float tfAmount = clamp( ( distance( cameraPosition, ${center} ) - uTreeFade.x ) / ( uTreeFade.y - uTreeFade.x ), 0.0, 1.0 );
vTreeFade = tfAmount * tfAmount * ( 3.0 - 2.0 * tfAmount );`,
      );
    const verdict = role === 'billboard' ? 'if ( vTreeFade <= tfNoise ) discard;' : 'if ( vTreeFade > tfNoise ) discard;';
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTreeFade;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
float tfNoise = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
${verdict}`,
      );
  };
  material.customProgramCacheKey = () => `${previousKey}|treefade-${role}`;
}
