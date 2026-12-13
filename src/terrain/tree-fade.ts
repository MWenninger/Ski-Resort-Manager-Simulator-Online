// Sanfter Übergang zwischen 3D-Baum und Bildtafel (Version 1.4.10): Im Übergangsband hinter der Nahzone (`near` bis `near + band` Meter
// von der Kamera) werden die 3D-Bäume aus- und die Bildtafeln eingeblendet, ohne Transparenz: ein Bildschirmraster-Muster
// (Interleaved-Gradient-Noise je Pixel) verwirft Pixel. Beide Seiten nutzen dieselbe Schwelle, aber gegenläufig, daher deckt jedes Pixel
// genau eines von beiden (keine Löcher, kein Doppeltes), ohne Sortierung und ohne Flackern bei Kamerabewegung (das Muster hängt am
// Bildschirm, der Anteil nur am Abstand). Die Rechnung steht als reine Funktion (getestet) und als GLSL im Vertex-/Fragment-Shader.
// Gewählt gegenüber Alpha-Blending (bräuchte Sortierung der Instanzen) und gegenüber Größenänderung (der Baum „wächst“ sichtbar).
// Seit 2.5.3 (W1L-e) drei Stufen: Vollmodell → Mittelmodell → Bildtafel. Zwei Bänder (innen: Voll → Mittel, außen: Mittel → Bildtafel,
// die sich nicht überlappen) teilen sich dasselbe Rauschen: Voll zeichnet bei `noise >= innen`, Mittel bei `außen <= noise < innen`,
// Bildtafel bei `noise < außen`; jedes Pixel gehört genau einer Stufe.
import * as THREE from 'three';
import { smoothstep } from './noise';
import { lodRanges, TREE_FADE_BAND, TREE_FADE_BAND_INNER } from './tree-lod';

// Bandbreiten und Grenzen der Verteilung stehen rein in `tree-lod.ts` (diese Datei zeichnet, die Rechnung nicht).
export { lodRanges, TREE_FADE_BAND, TREE_FADE_BAND_INNER };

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
export function ditherKeeps(role: 'model' | 'billboard', fade: number, noise: number): boolean {
  return role === 'model' ? fade <= noise : fade > noise;
}

/** Welche Stufe ein Pixel zeigt, wenn `fadeInner` der Anteil Mittel statt Voll und `fadeOuter` der Anteil Bildtafel statt Mittel ist (`fadeInner >= fadeOuter`). */
export function treeLodLayer(fadeInner: number, fadeOuter: number, noise: number): 'full' | 'mid' | 'billboard' {
  if (noise >= fadeInner) return 'full';
  return noise >= fadeOuter ? 'mid' : 'billboard';
}

/** `model` = Vollmodell (blendet über das innere Band aus), `mid` = Mittelmodell (innen ein, außen aus), `billboard` = Bildtafel (über das äußere Band ein). */
export type TreeFadeRole = 'model' | 'mid' | 'billboard';

/** Gemeinsame Uniform: Beginn und Ende des Bands (Abstand zur Kamera in Metern). */
export interface TreeFadeUniform {
  value: THREE.Vector2;
}

export function createTreeFadeUniform(near: number, band: number = TREE_FADE_BAND): TreeFadeUniform {
  return { value: new THREE.Vector2(near, near + band) };
}

export function setTreeFadeRange(uniform: TreeFadeUniform, near: number, band: number = TREE_FADE_BAND): void {
  uniform.value.set(near, near + band);
}

/**
 * Hängt das Ausblenden an ein Material mit Instanzen: Der Vertex-Shader bestimmt den Anteil aus dem Abstand der Instanzmitte
 * zur Kamera, der Fragment-Shader verwirft Pixel nach `ditherKeeps` bzw. `treeLodLayer`. Läuft nach einem schon gesetzten `onBeforeCompile`;
 * bei der Bildtafel muss `bbCenter` (Mitte in Weltkoordinaten) im Vertex-Shader schon stehen.
 * `uniform` ist das Band der Rolle: bei `model` das innere Band (Voll → Mittel, oder Voll → Bildtafel ohne Mittelstufe), bei `billboard`
 * das äußere; die Rolle `mid` braucht beides: `uniform` = äußeres Band, `inner` = inneres Band.
 */
export function installTreeFade(material: THREE.Material, uniform: TreeFadeUniform, role: TreeFadeRole, inner?: TreeFadeUniform): void {
  if (role === 'mid' && !inner) throw new Error('Mittelstufe braucht das innere Übergangsband');
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.uTreeFade = uniform;
    if (inner) shader.uniforms.uTreeFadeIn = inner;
    const center = role === 'billboard' ? 'bbCenter' : '( modelMatrix * instanceMatrix[ 3 ] ).xyz';
    const innerDeclarations = role === 'mid' ? '\nuniform vec2 uTreeFadeIn;\nvarying float vTreeFadeIn;' : '';
    const innerAmount =
      role === 'mid'
        ? `
float tfInAmount = clamp( ( distance( cameraPosition, ${center} ) - uTreeFadeIn.x ) / ( uTreeFadeIn.y - uTreeFadeIn.x ), 0.0, 1.0 );
vTreeFadeIn = tfInAmount * tfInAmount * ( 3.0 - 2.0 * tfInAmount );`
        : '';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform vec2 uTreeFade;\nvarying float vTreeFade;${innerDeclarations}`)
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
float tfAmount = clamp( ( distance( cameraPosition, ${center} ) - uTreeFade.x ) / ( uTreeFade.y - uTreeFade.x ), 0.0, 1.0 );
vTreeFade = tfAmount * tfAmount * ( 3.0 - 2.0 * tfAmount );${innerAmount}`,
      );
    const verdict =
      role === 'billboard'
        ? 'if ( vTreeFade <= tfNoise ) discard;'
        : role === 'mid'
          ? 'if ( vTreeFadeIn <= tfNoise || vTreeFade > tfNoise ) discard;'
          : 'if ( vTreeFade > tfNoise ) discard;';
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vTreeFade;${role === 'mid' ? '\nvarying float vTreeFadeIn;' : ''}`)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
float tfNoise = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
${verdict}`,
      );
  };
  material.customProgramCacheKey = () => `${previousKey}|treefade-${role}`;
}
