// Bildweg der Sitzung: Tone-Mapping (Neutral, am Renderer gesetzt in main.ts) und Kantenglättung je
// Qualitätsstufe. Niedrig zeichnet direkt (`renderer.render`, Tone-Mapping im Material-Shader), mittel und hoch über einen
// EffectComposer: Szene → [Nachbearbeitung, nur „hoch“] → [Linse] → OutputPass (Tone-Mapping, sRGB) → FXAA bzw. SMAA. Welche
// Durchgänge: `render-pipeline-plan.ts`. Nachbearbeitung (`render/post-effects.ts`): Umgebungsverdeckung (Tiefentextur der
// Szene), Glanz und Bewegungsunschärfe im linearen HDR-Puffer, vor der Linse (die Linse verschiebt Punkte nur auf Strahlen aus der
// Mitte, die Unschärfe zur Mitte hin bleibt also radial).
// Nur im Browser angelegt (braucht WebGL); Node-Tests bauen ihn nie (Wächter in `render-pipeline-plan.test.ts`).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { LENS_FRAGMENT_SHADER, LENS_VERTEX_SHADER, lensPixelRatios, lensUniforms, scaleLensRatios } from '../render/lens-model';
import { motionBlurAmount } from '../render/post-effects-model';
import { PostEffectsPass } from '../render/post-effects';
import { chaseCanvasRatio, createGovernor, governorScale, restartGovernor, stepGovernor } from '../render/resolution-governor';
import { currentWeather } from '../render/weather';
import { effectiveGraphics } from './graphics-profile';
import { renderPlanFor, samePasses, type AntiAliasMode, type RenderPlan } from './render-pipeline-plan';
import { getSettings, onSettingsChange, qualityProfile, type Quality, type Settings } from './settings';
import type { DriveLens } from './view';

export interface RenderPipeline {
  /**
   * Zeichnet ein Bild (statt `renderer.render(scene, camera)`). `intervalMs`: Abstand zum vorigen Bild; damit regelt die Ich-Sicht
   * ihre Auflösung (`render/resolution-governor.ts`).
   */
  render(intervalMs?: number): void;
  /** Faktor des Auflösungsreglers der Ich-Sicht (1 = volle Auflösung; für Dev-Haken und Messungen). */
  readonly lensScale: number;
  /** Nach `renderer.setSize`: Zwischenpuffer anpassen (die Größe kommt vom Renderer, Breite/Höhe in CSS-Pixeln). */
  setSize(width: number, height: number): void;
  /** Qualitätsstufe (und optional Kantenglättung) wechseln (die Pipeline hört selbst auf die Einstellungen; für Tests und Dev-Haken offen). */
  setQuality(quality: Quality, antiAlias?: AntiAliasMode): void;
  readonly plan: RenderPlan;
  /**
   * Gezeichnete Bilder seit dem Anlegen (für `__grafik.waitFrames`). `renderer.info.render.frame` steigt mit Composer je
   * Vollbild-Pass mit und darf nicht zurückgedreht werden: three aktualisiert Geometrien nur bei neuer Bildnummer, und die
   * Vollbild-Passes teilen sich eine Geometrie (nach einem Stufenwechsel blieb sonst das Bild einfarbig).
   */
  readonly frame: number;
  dispose(): void;
}

/** Zählerstand von `renderer.info.render` (ohne `frame`). */
interface RenderCounts {
  calls: number;
  triangles: number;
  points: number;
  lines: number;
}

/**
 * Merkt sich die Zähler von `renderer.info.render` direkt nach dem Szenen-Durchgang; zeichnet nichts und tauscht keine Puffer.
 * So liefert `__renderStats` weiter die Zahlen des Szenen-Durchgangs statt die des letzten Vollbild-Passes.
 */
class SceneStatsPass extends Pass {
  readonly counts: RenderCounts = { calls: 0, triangles: 0, points: 0, lines: 0 };

  constructor() {
    super();
    this.needsSwap = false;
  }

  override render(renderer: THREE.WebGLRenderer): void {
    const info = renderer.info.render;
    this.counts.calls = info.calls;
    this.counts.triangles = info.triangles;
    this.counts.points = info.points;
    this.counts.lines = info.lines;
  }
}

interface ComposerChain {
  composer: EffectComposer;
  stats: SceneStatsPass;
  /** Weitwinkel-Linse der Ich-Sicht (Panini); nur aktiv, solange eine Linse gesetzt ist. */
  lens: ShaderPass;
  /** Nachbearbeitung, nur wenn der Plan sie vorsieht; je Bild nur aktiv, wenn sie etwas tut. */
  post: PostEffectsPass | null;
  passes: { dispose(): void }[];
  pixelRatio: number;
  width: number;
  height: number;
}

/**
 * `lens` liefert je Bild die Linse der Ich-Sicht (null = keine). Mit Linse läuft immer der Composer (auch auf „niedrig“, dann ohne
 * Kantenglättung): Szene → Panini → OutputPass → Glättung. Mit Linse zeichnet die Zeichenfläche in Bildschirmauflösung und der
 * Zwischenpuffer feiner (`lensPixelRatios`); ohne Linse gilt wieder das Pixelverhältnis des Grafikprofils (wie in `main.ts`).
 */
export function createRenderPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  lens: () => DriveLens | null = () => null,
  driving: () => boolean = () => false,
  speed: () => number = () => 0,
): RenderPipeline {
  const planFor = (settings: Readonly<Settings>, quality = settings.quality, antiAlias?: AntiAliasMode): RenderPlan => {
    const graphics = effectiveGraphics({ ...settings, quality });
    return renderPlanFor(quality, antiAlias ?? graphics.antiAlias, graphics);
  };
  let plan = planFor(getSettings());
  let chain: ComposerChain | null = null;
  let frame = 0;
  const size = new THREE.Vector2();

  const disposeChain = (): void => {
    if (!chain) return;
    for (const pass of chain.passes) pass.dispose();
    chain.composer.dispose();
    chain = null;
  };

  const buildChain = (): ComposerChain => {
    renderer.getSize(size);
    // Zwischenpuffer HalfFloat (Standard des EffectComposers): Die Szene liegt dort linear und vor dem Tone-Mapping; 8 Bit
    // würden im Himmelsverlauf Stufen zeigen und helle Werte (Schnee in der Sonne über 1) vor dem Tone-Mapping abschneiden.
    // Mit Umgebungsverdeckung bekommt der Puffer eine Tiefentextur (die Szene schreibt ihre Tiefe hinein; kein zweiter Szenen-Durchgang).
    const pixelRatio = renderer.getPixelRatio();
    const composer = plan.post.ambientOcclusion
      ? new EffectComposer(
          renderer,
          new THREE.WebGLRenderTarget(Math.max(1, size.x * pixelRatio), Math.max(1, size.y * pixelRatio), {
            type: THREE.HalfFloatType,
            depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
          }),
        )
      : new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, camera);
    const stats = new SceneStatsPass();
    const lensPass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uExtent: { value: new THREE.Vector2(1, 1) },
        uTangent: { value: new THREE.Vector2(1, 1) },
        uD: { value: 0 },
      },
      vertexShader: LENS_VERTEX_SHADER,
      fragmentShader: LENS_FRAGMENT_SHADER,
    });
    lensPass.enabled = false;
    const output = new OutputPass();
    const smoothing = plan.antiAlias === 'none' ? null : plan.antiAlias === 'smaa' ? new SMAAPass() : new FXAAPass();
    const postPass = plan.passes.includes('combine') ? new PostEffectsPass(camera) : null;
    if (postPass) postPass.enabled = false;
    composer.addPass(renderPass);
    composer.addPass(stats);
    if (postPass) composer.addPass(postPass);
    composer.addPass(lensPass);
    composer.addPass(output);
    if (smoothing) composer.addPass(smoothing);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(size.x, size.y);
    const passes: { dispose(): void }[] = [renderPass, stats, lensPass, output];
    if (postPass) passes.push(postPass);
    if (smoothing) passes.push(smoothing);
    if (plan.post.ambientOcclusion) passes.push({ dispose: () => composer.renderTarget1.depthTexture?.dispose() }, { dispose: () => composer.renderTarget2.depthTexture?.dispose() });
    return { composer, stats, lens: lensPass, post: postPass, passes, pixelRatio, width: size.x, height: size.y };
  };

  /** Pixelverhältnis des Grafikprofils (dieselbe Regel wie `applyPixelRatio` in `main.ts`). */
  const profileRatio = (): number => Math.min(window.devicePixelRatio || 1, qualityProfile(getSettings().quality).pixelRatio);
  /** Hat die Linse die Zeichenfläche auf Bildschirmauflösung gestellt? Ohne Linse wird zurückgestellt. */
  let canvasRaised = false;
  /** Auflösungsregler der Ich-Sicht (hält mindestens rund 45 Bilder/s). */
  const governor = createGovernor();
  /**
   * Auflösungsregler der Verfolgersicht im Fahrmodus („Third Person knapp 30 Bilder“): eigener Regler, beginnt
   * voll und senkt das Pixelverhältnis des Grafikprofils nur bei Bedarf, nie unter 1 (`chaseCanvasRatio`).
   */
  const chaseGovernor = createGovernor();
  chaseGovernor.level = 0;
  let chaseScaled = false;
  const setCanvasRatio = (ratio: number): void => {
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  };

  /** Linse je Bild: Shader-Werte aus Sichtfeld, Stärke und Seitenverhältnis; gibt das Pixelverhältnis des Zwischenpuffers zurück. */
  const applyLens = (current: ComposerChain, value: DriveLens | null, sceneRatio: number): number => {
    current.lens.enabled = value !== null;
    if (!value) return renderer.getPixelRatio();
    const u = lensUniforms(value.horizontalDeg, value.strength, camera.aspect);
    const uniforms = current.lens.uniforms as Record<string, THREE.IUniform>;
    (uniforms['uExtent']!.value as THREE.Vector2).set(u.extent.x, u.extent.y);
    (uniforms['uTangent']!.value as THREE.Vector2).set(u.tangent.x, u.tangent.y);
    uniforms['uD']!.value = u.d;
    return sceneRatio;
  };

  /** Hält Pixelverhältnis und Größe des Composers gleich denen des Renderers (main.ts ändert das Pixelverhältnis selbst), mit Linse feiner. */
  const syncSize = (current: ComposerChain, ratio?: number): void => {
    renderer.getSize(size);
    const pixelRatio = ratio ?? renderer.getPixelRatio();
    if (pixelRatio === current.pixelRatio && size.x === current.width && size.y === current.height) return;
    current.pixelRatio = pixelRatio;
    current.width = size.x;
    current.height = size.y;
    current.composer.setPixelRatio(pixelRatio);
    current.composer.setSize(size.x, size.y);
  };

  /** Neuer Plan; der Composer wird nur bei anderen Durchgängen neu gebaut (die Schalter je Bild liest `render` aus `plan.post`). */
  const applyPlan = (next: RenderPlan): void => {
    const rebuild = !samePasses(next, plan);
    plan = next;
    if (rebuild) disposeChain();
  };
  const setQuality = (quality: Quality, antiAlias?: AntiAliasMode): void => applyPlan(planFor(getSettings(), quality, antiAlias));

  const offSettings = onSettingsChange((settings) => applyPlan(planFor(settings)));

  /** Nachbearbeitung je Bild: was tut in diesem Bild etwas? Mit Linse auf „niedrig“ ist sie nicht im Plan (dann gibt es keinen Durchgang). */
  const applyPost = (current: ComposerChain): void => {
    const post = current.post;
    if (!post) return;
    post.ambientOcclusion = plan.post.ambientOcclusion;
    post.bloom = plan.post.bloom ? currentWeather().bloom : 0;
    post.motion = plan.post.motionBlur && driving() ? motionBlurAmount(speed()) : 0;
    post.enabled = post.active();
  };

  return {
    get plan() {
      return plan;
    },
    get frame() {
      return frame;
    },
    get lensScale() {
      return governorScale(governor);
    },
    render(intervalMs?: number) {
      frame += 1;
      const lensValue = lens();
      let sceneRatio = 0;
      if (lensValue) {
        if (!canvasRaised) restartGovernor(governor);
        else if (intervalMs !== undefined) stepGovernor(governor, intervalMs);
        const full = lensPixelRatios(lensValue.horizontalDeg, lensValue.strength, profileRatio(), window.devicePixelRatio || 1);
        const ratios = scaleLensRatios(full, governorScale(governor));
        setCanvasRatio(ratios.canvas);
        canvasRaised = true;
        sceneRatio = ratios.scene;
      } else if (driving()) {
        if (!chaseScaled || canvasRaised) restartGovernor(chaseGovernor);
        else if (intervalMs !== undefined) stepGovernor(chaseGovernor, intervalMs);
        setCanvasRatio(chaseCanvasRatio(profileRatio(), governorScale(chaseGovernor)));
        chaseScaled = true;
        canvasRaised = false;
      } else if (canvasRaised || chaseScaled) {
        setCanvasRatio(profileRatio());
        canvasRaised = false;
        chaseScaled = false;
      }
      if (!plan.composer && !lensValue) {
        renderer.render(scene, camera);
        return;
      }
      chain ??= buildChain();
      applyPost(chain);
      syncSize(chain, applyLens(chain, lensValue, sceneRatio));
      chain.composer.render(0);
      // Zähler auf den Stand nach dem Szenen-Durchgang zurück (`autoReset` des Renderers bleibt an; sonst stünden hier die
      // Zahlen des letzten Vollbild-Passes). Die Bildnummer `info.render.frame` bleibt unberührt (siehe `frame`).
      const info = renderer.info.render;
      const counts = chain.stats.counts;
      info.calls = counts.calls;
      info.triangles = counts.triangles;
      info.points = counts.points;
      info.lines = counts.lines;
    },
    setSize() {
      if (chain) syncSize(chain);
    },
    setQuality,
    dispose() {
      offSettings();
      if (canvasRaised || chaseScaled) setCanvasRatio(profileRatio());
      disposeChain();
    },
  };
}
