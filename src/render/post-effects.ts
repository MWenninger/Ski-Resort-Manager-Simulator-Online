// Nachbearbeitung der Stufe „hoch“ als ein Durchgang des EffectComposers (G4 Umgebungsverdeckung und Glanz, G7 Bewegungsunschärfe).
// Sitzt im Bildweg direkt nach dem Szenen-Durchgang (`app/render-pipeline.ts`), liest Farbe und Tiefe des Zwischenpuffers und schreibt
// das gemischte Bild in den nächsten Puffer. Shader-Text und Werte: `post-effects-model.ts`. Die Materialien sind Vollbild-Durchgänge
// (keine Szene) und bekommen keinen Dunst (Ausnahme in `atmosphere-coverage.test.ts`).
import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import {
  AO_FRAGMENT_SHADER,
  BLOOM_BLUR_FRAGMENT_SHADER,
  BLOOM_BRIGHT_FRAGMENT_SHADER,
  BLOOM_SPREAD,
  COMBINE_FRAGMENT_SHADER,
  DEFAULT_POST_EFFECTS_PARAMS,
  POST_VERTEX_SHADER,
  type PostEffectsParams,
} from './post-effects-model';

/** Gemeinsame Werte aller Durchgänge (Dev-Regler `__post`). */
const params: PostEffectsParams = { ...DEFAULT_POST_EFFECTS_PARAMS };

export function getPostEffectsParams(): PostEffectsParams {
  return { ...params };
}

export function setPostEffectsParams(change: Partial<PostEffectsParams>): void {
  Object.assign(params, change);
}

function fullscreen(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ uniforms, vertexShader: POST_VERTEX_SHADER, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
}

function target(type: THREE.TextureDataType): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  rt.texture.generateMipmaps = false;
  return rt;
}

/**
 * Ein Durchgang mit bis zu fünf Vollbild-Zeichnungen: Verdeckung (halbe Auflösung), Glanz-Auszug und zwei Weichzeichner (Viertel),
 * Mischen (voll). Was je Bild läuft, setzen `ambientOcclusion`, `bloom` (Stärke, 0 = aus) und `motion` (0 bis 1); ist nichts an,
 * schaltet der Bildweg den Durchgang ab (`enabled`), dann kostet er nichts.
 */
export class PostEffectsPass extends Pass {
  /** Umgebungsverdeckung an (braucht die Tiefentextur des Szenen-Durchgangs). */
  ambientOcclusion = false;
  /** Faktor auf die Glanzstärke (Wetter; 0 = Glanz aus). */
  bloom = 0;
  /** Stärke der Bewegungsunschärfe 0 bis 1. */
  motion = 0;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly quad = new FullScreenQuad();
  private readonly aoTarget = target(THREE.HalfFloatType);
  private readonly bloomA = target(THREE.HalfFloatType);
  private readonly bloomB = target(THREE.HalfFloatType);
  private readonly aoMaterial: THREE.ShaderMaterial;
  private readonly brightMaterial: THREE.ShaderMaterial;
  private readonly blurMaterial: THREE.ShaderMaterial;
  private readonly combineMaterial: THREE.ShaderMaterial;
  private width = 1;
  private height = 1;

  constructor(camera: THREE.PerspectiveCamera) {
    super();
    this.camera = camera;
    this.needsSwap = true;
    this.aoMaterial = fullscreen(AO_FRAGMENT_SHADER, {
      tDepth: { value: null },
      uProjInv: { value: new THREE.Matrix4() },
      uProjScale: { value: 1 },
      uAspect: { value: 1 },
      uDepthTexel: { value: new THREE.Vector2() },
      uRadius: { value: params.aoRadius },
      uStrength: { value: params.aoStrength },
    });
    this.brightMaterial = fullscreen(BLOOM_BRIGHT_FRAGMENT_SHADER, {
      tDiffuse: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: params.bloomThreshold },
      uKnee: { value: params.bloomKnee },
    });
    this.blurMaterial = fullscreen(BLOOM_BLUR_FRAGMENT_SHADER, { tDiffuse: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.combineMaterial = fullscreen(COMBINE_FRAGMENT_SHADER, {
      tDiffuse: { value: null },
      tAO: { value: this.aoTarget.texture },
      tBloom: { value: this.bloomA.texture },
      uAOTexel: { value: new THREE.Vector2() },
      uAOOn: { value: 0 },
      uBloom: { value: 0 },
      uMotion: { value: 0 },
      uAspect: { value: 1 },
    });
  }

  override setSize(width: number, height: number): void {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    const half = (v: number): number => Math.max(1, Math.round(v / 2));
    const quarter = (v: number): number => Math.max(1, Math.round(v / 4));
    this.aoTarget.setSize(half(this.width), half(this.height));
    this.bloomA.setSize(quarter(this.width), quarter(this.height));
    this.bloomB.setSize(quarter(this.width), quarter(this.height));
  }

  /** Ist in diesem Bild etwas zu tun? */
  active(): boolean {
    return this.ambientOcclusion || this.bloom > 0 || this.motion > 0;
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const aspect = this.width / this.height;
    const depth = readBuffer.depthTexture;
    const ao = this.ambientOcclusion && depth !== null;
    const bloom = this.bloom * params.bloomStrength;
    const combine = this.combineMaterial.uniforms;

    if (ao) {
      const u = this.aoMaterial.uniforms;
      u['tDepth']!.value = depth;
      (u['uProjInv']!.value as THREE.Matrix4).copy(this.camera.projectionMatrixInverse);
      u['uProjScale']!.value = this.camera.projectionMatrix.elements[5]! * 0.5;
      u['uAspect']!.value = aspect;
      (u['uDepthTexel']!.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
      u['uRadius']!.value = params.aoRadius;
      u['uStrength']!.value = params.aoStrength;
      this.draw(renderer, this.aoMaterial, this.aoTarget);
      (combine['uAOTexel']!.value as THREE.Vector2).set(1 / this.aoTarget.width, 1 / this.aoTarget.height);
    }

    if (bloom > 0) {
      const b = this.brightMaterial.uniforms;
      b['tDiffuse']!.value = readBuffer.texture;
      (b['uTexel']!.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
      b['uThreshold']!.value = params.bloomThreshold;
      b['uKnee']!.value = Math.max(1e-3, params.bloomKnee);
      this.draw(renderer, this.brightMaterial, this.bloomA);
      const blur = this.blurMaterial.uniforms;
      blur['tDiffuse']!.value = this.bloomA.texture;
      (blur['uDir']!.value as THREE.Vector2).set(BLOOM_SPREAD / this.bloomA.width, 0);
      this.draw(renderer, this.blurMaterial, this.bloomB);
      blur['tDiffuse']!.value = this.bloomB.texture;
      (blur['uDir']!.value as THREE.Vector2).set(0, BLOOM_SPREAD / this.bloomA.height);
      this.draw(renderer, this.blurMaterial, this.bloomA);
    }

    combine['tDiffuse']!.value = readBuffer.texture;
    combine['uAOOn']!.value = ao ? 1 : 0;
    combine['uBloom']!.value = bloom;
    combine['uMotion']!.value = Math.max(0, this.motion) * params.motionBlurMax;
    combine['uAspect']!.value = aspect;
    this.draw(renderer, this.combineMaterial, this.renderToScreen ? null : writeBuffer);
  }

  private draw(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(to);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.quad.dispose();
    this.aoTarget.dispose();
    this.bloomA.dispose();
    this.bloomB.dispose();
    this.aoMaterial.dispose();
    this.brightMaterial.dispose();
    this.blurMaterial.dispose();
    this.combineMaterial.dispose();
  }
}

/**
 * Nur im Entwicklungsmodus, Konsole:
 *   __post.get()                                   aktuelle Werte
 *   __post.set({ aoStrength: 0.8, bloomThreshold: 0.7 })   Werte ändern, wirkt sofort
 *   __post.reset()                                 Standardwerte (`post-effects-model.ts`)
 * Ein- und ausschalten: Einstellungsfenster (Umgebungsverdeckung, Glanz, Bewegungsunschärfe; nur Stufe „hoch“).
 */
export interface PostEffectsDevApi {
  get(): PostEffectsParams;
  set(change: Partial<PostEffectsParams>): void;
  reset(): void;
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  const api: PostEffectsDevApi = {
    get: getPostEffectsParams,
    set: setPostEffectsParams,
    reset: () => setPostEffectsParams(DEFAULT_POST_EFFECTS_PARAMS),
  };
  (window as unknown as { __post?: PostEffectsDevApi }).__post = api;
}
