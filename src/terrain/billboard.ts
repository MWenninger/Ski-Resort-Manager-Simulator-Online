// Ferne Bäume als Bildtafeln: ein Viereck je Baum statt rund 25 Dreiecke. Die Tannen-Silhouette entsteht im Code
// als Textur (keine Dateien), der Vertex-Shader dreht jedes Viereck um die Hochachse zur Kamera (und kippt es etwas mit),
// `alphaTest` schneidet die Silhouette aus (keine Sortierung). Licht und Tageslauf kommen weiter vom Lambert-Material, Dunst vom Baustein in atmosphere.ts.
import * as THREE from 'three';
import { installAtmosphere } from '../render/atmosphere';
import { branchSnowMix } from './tree-snow';
import { installTreeFade, type TreeFadeUniform } from './tree-fade';

/** Breite und Höhe der Textur in Pixeln (Seitenverhältnis wie das Viereck: 9,4 m × 13,8 m). */
export const FIR_TEXTURE_WIDTH = 64;
export const FIR_TEXTURE_HEIGHT = 96;

/** Maße des Vierecks in Baum-Einheiten (Faktor 1 = etwa 15 m hoch), identisch zur Tannen-Fernstufe: größter Radius 4,6, von y = 1,8 bis 15,6. */
export const BILLBOARD_HALF_WIDTH = 4.7;
export const BILLBOARD_BOTTOM = 1.8;
export const BILLBOARD_TOP = 15.6;

/** Wie stark sich das Viereck aus der Senkrechten zur Kamera hin kippt (0 = senkrecht, 1 = steht quer zum Blick); gleicht die Aufsicht aus. */
export const BILLBOARD_TILT = 0.6;

/**
 * Beleuchtung der Bildtafel (Angleichung an das 3D-Modell, 1.4.10): Statt einer Normale nach oben (zu hell bei hoher Sonne, zu dunkel
 * gegen die Sonne) nimmt der Shader die mittlere Normale der von der Kamera sichtbaren Kegelflächen: senkrecht `BILLBOARD_NORMAL_UP`
 * (Kegelneigung rund 0,55) plus `BILLBOARD_NORMAL_SIDE` (0,8 Seitenanteil × 0,785 mittlerer Kosinus der sichtbaren Hälfte) zur Kamera hin,
 * die Länge unter 1 bleibt im Fragment-Shader erhalten (Mittel statt Einzelfläche). Damit hängt die Helligkeit wie beim 3D-Baum vom Winkel Kamera–Sonne ab.
 * `BILLBOARD_GAIN` gleicht den verbleibenden Rest aus (rechnerisch: mittleres Verhältnis Bildtafel zu Modell bei Sonnenstand 17–36 Grad,
 * alle vier Kamerarichtungen, etwa 0,94).
 */
export const BILLBOARD_NORMAL_UP = 0.55;
export const BILLBOARD_NORMAL_SIDE = 0.63;
export const BILLBOARD_GAIN = 1.06;
/** Länge der mittleren Normale: three normiert sie im Shader, der Fragment-Shader stellt die Länge wieder her (Mittel statt Einzelfläche). */
export const BILLBOARD_NORMAL_LENGTH = Math.hypot(BILLBOARD_NORMAL_UP, BILLBOARD_NORMAL_SIDE);

interface Tier {
  /** Radius des Kegels, Höhe, Höhe der Mitte (wie `buildFirGeometry`), Anteil Schnee, Farbe. */
  radius: number;
  height: number;
  middle: number;
  snow: number;
  color: readonly [number, number, number];
}

const TIERS: readonly Tier[] = [
  { radius: 4.6, height: 6.2, middle: 4.9, snow: 0.75, color: [0x24, 0x50, 0x3a] },
  { radius: 3.6, height: 5.6, middle: 8.4, snow: 0.7, color: [0x2c, 0x5e, 0x41] },
  { radius: 2.5, height: 4.6, middle: 11.6, snow: 0.65, color: [0x33, 0x6a, 0x48] },
  { radius: 1.3, height: 2.8, middle: 14.2, snow: 1, color: [0xf1, 0xf5, 0xf9] },
];
const SNOW: readonly [number, number, number] = [0xf4, 0xf8, 0xfc];
/** Sichtbare „Flächen“ eines Kegels von der Seite (Streifen mit eigener Helligkeit und Schnee, wie die Facetten der Modelle). */
const FACETS = 4;

/**
 * Pixel (RGBA, 8 Bit, Zeile 0 = unten wie bei WebGL-Texturen) der Tannen-Silhouette: drei übereinander stehende Kegel mit
 * Schneeflecken auf einem Teil der Facetten und schneeweißer Spitze, Farben wie die 3D-Tanne. Außerhalb der Silhouette ist alpha 0,
 * die Farbe dort ein mittleres Grün (damit das Mip-Mapping keinen dunklen Saum zieht).
 */
export function firTexturePixels(width = FIR_TEXTURE_WIDTH, height = FIR_TEXTURE_HEIGHT): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  const span = BILLBOARD_TOP - BILLBOARD_BOTTOM;
  for (let row = 0; row < height; row++) {
    const y = BILLBOARD_BOTTOM + ((row + 0.5) / height) * span;
    for (let col = 0; col < width; col++) {
      const x = ((col + 0.5) / width - 0.5) * 2 * BILLBOARD_HALF_WIDTH;
      const o = (row * width + col) * 4;
      // Der höchste Kegel, der den Punkt deckt, liegt vorn.
      let hit = -1;
      for (let t = TIERS.length - 1; t >= 0; t--) {
        const tier = TIERS[t]!;
        const base = tier.middle - tier.height / 2;
        if (y < base || y > base + tier.height) continue;
        const edge = tier.radius * (1 - (y - base) / tier.height);
        if (Math.abs(x) <= edge) {
          hit = t;
          break;
        }
      }
      if (hit < 0) {
        data[o] = 0x2c;
        data[o + 1] = 0x5e;
        data[o + 2] = 0x41;
        data[o + 3] = 0;
        continue;
      }
      const tier = TIERS[hit]!;
      const base = tier.middle - tier.height / 2;
      const edge = tier.radius * (1 - (y - base) / tier.height);
      // Facette aus der Lage zwischen den Rändern; Helligkeit: links dunkler, rechts heller (Licht von rechts oben).
      const across = Math.min(0.999, Math.max(0, (x / Math.max(edge, 1e-6) + 1) / 2));
      const facet = Math.floor(across * FACETS);
      const shade = 0.9 + 0.2 * (facet / (FACETS - 1));
      const snowy = hit === TIERS.length - 1 || (facet * 7 + hit) % 3 !== 0;
      // Wie die Modelle (`branchSnowMix`): oben in der Etage mehr Schnee, die Spitzen-Etage ist ganz weiß.
      const mix = hit === TIERS.length - 1 ? 1 : branchSnowMix(tier.snow, (y - base) / tier.height, snowy);
      for (let k = 0; k < 3; k++) {
        const green = tier.color[k]! * shade;
        const value = green + (SNOW[k]! - green) * mix;
        data[o + k] = Math.max(0, Math.min(255, Math.round(value)));
      }
      data[o + 3] = 255;
    }
  }
  return data;
}

/** Die Textur der Tannen-Silhouette (Mip-Maps, lineare Filter, Farbraum sRGB wie die Vertexfarben der Modelle). */
export function createFirTexture(): THREE.DataTexture {
  const texture = new THREE.DataTexture(firTexturePixels(), FIR_TEXTURE_WIDTH, FIR_TEXTURE_HEIGHT, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Ein senkrechtes Viereck (nach +z gerichtet, Fuß bei y = `BILLBOARD_BOTTOM`) in Baum-Einheiten; der Shader dreht und skaliert es je Instanz. */
export function createBillboardGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const w = BILLBOARD_HALF_WIDTH;
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-w, BILLBOARD_BOTTOM, 0, w, BILLBOARD_BOTTOM, 0, w, BILLBOARD_TOP, 0, -w, BILLBOARD_TOP, 0]), 3),
  );
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  // Der Shader verschiebt die Ecken weit aus dem Modellraum heraus; Sichtkegel-Prüfung ist beim Mesh ohnehin aus.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 8, 0), 20);
  return geometry;
}

/**
 * Material der Bildtafeln: Lambert (Licht, Tageslauf, Nebel wie der Boden) mit Textur und `alphaTest`. Der Vertex-Shader setzt die Ecken
 * aus Instanzmitte (Spalte 4 der Instanzmatrix) und -größe (Spaltenlängen) selbst: um die Hochachse zur Kamera gedreht, um `BILLBOARD_TILT`
 * zur Kamera gekippt. Die Beleuchtung nimmt die mittlere Normale der sichtbaren Kegelflächen (siehe `BILLBOARD_NORMAL_UP`).
 * Instanzfarbe (Helligkeit je Baum) wirkt wie bei den Modellen. Das Mesh muss die Einheitsmatrix tragen (nicht verschieben).
 * Mit `fade` werden die Bildtafeln im Übergangsband zur Nahzone eingeblendet (`tree-fade.ts`); ohne (Kulisse) sind sie überall voll da.
 */
export function createBillboardMaterial(texture: THREE.Texture, fade?: TreeFadeUniform): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ map: texture, alphaTest: 0.4 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <defaultnormal_vertex>',
        `vec3 bbCenter = vec3( instanceMatrix[ 3 ] );
vec3 bbToCamera = cameraPosition - bbCenter;
vec2 bbToCameraFlat = normalize( bbToCamera.xz + vec2( 1.0e-4, 0.0 ) );
vec3 bbNormal = vec3( bbToCameraFlat.x * ${BILLBOARD_NORMAL_SIDE.toFixed(3)}, ${BILLBOARD_NORMAL_UP.toFixed(3)}, bbToCameraFlat.y * ${BILLBOARD_NORMAL_SIDE.toFixed(3)} );
vec3 transformedNormal = mat3( viewMatrix ) * bbNormal;`,
      )
      .replace(
        '#include <project_vertex>',
        `float bbWidth = length( vec3( instanceMatrix[ 0 ] ) );
float bbHeight = length( vec3( instanceMatrix[ 1 ] ) );
vec3 bbRight = normalize( vec3( bbToCamera.z, 0.0, -bbToCamera.x ) + vec3( 1.0e-4, 0.0, 0.0 ) );
vec3 bbView = normalize( bbToCamera );
vec3 bbUp = normalize( mix( vec3( 0.0, 1.0, 0.0 ), normalize( cross( bbView, bbRight ) ), ${BILLBOARD_TILT.toFixed(2)} ) );
vec3 bbWorld = bbCenter + bbRight * ( position.x * bbWidth ) + bbUp * ( position.y * bbHeight );
vec4 mvPosition = viewMatrix * vec4( bbWorld, 1.0 );
gl_Position = projectionMatrix * mvPosition;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>\ndiffuseColor.rgb *= ${BILLBOARD_GAIN.toFixed(3)};`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>\nnormal *= ${BILLBOARD_NORMAL_LENGTH.toFixed(4)};`);
  };
  // Eigener Schlüssel, damit der Programm-Cache dieses Material nicht mit einem anderen Lambert-Material mischt.
  material.customProgramCacheKey = () => 'tree-billboard';
  if (fade) installTreeFade(material, fade, 'billboard');
  // Dunst und Randfaktor, zuletzt: `mvPosition` setzt der eigene Vertex-Code oben aus `bbWorld`.
  installAtmosphere(material, 'surface');
  return material;
}
