// Bildweg: reine Entscheidung, welche Durchgänge eine Qualitätsstufe zeichnet. Ohne three und DOM, getestet.
// Umgesetzt in `render-pipeline.ts` (nur in der Sitzung im Browser angelegt).
import type { Quality } from './settings';

/** Kantenglättung nach dem Szenen-Durchgang. */
export type AntiAliasMode = 'none' | 'fxaa' | 'smaa';

/**
 * Ein Durchgang des Bildwegs in Zeichenreihenfolge. G4/G7 (nur „hoch“, `render/post-effects.ts`): `ao` Umgebungsverdeckung (halbe
 * Auflösung), `bloom` Glanz (3 Zeichnungen in Viertelauflösung), `combine` Mischen in voller Auflösung (auch Bewegungsunschärfe).
 */
export type RenderPassKind = 'scene' | 'ao' | 'bloom' | 'combine' | 'output' | 'fxaa' | 'smaa';

/** Nachbearbeitung je Bild (aus `effectiveGraphics`; dort nur auf „hoch“ und mit eingeschaltetem Schalter). */
export interface PostEffectFlags {
  readonly ambientOcclusion: boolean;
  readonly bloom: boolean;
  readonly motionBlur: boolean;
}

export const NO_POST_EFFECTS: PostEffectFlags = { ambientOcclusion: false, bloom: false, motionBlur: false };

export interface RenderPlan {
  readonly antiAlias: AntiAliasMode;
  /**
   * `false`: direkt `renderer.render` auf den Bildschirm, Tone-Mapping und sRGB im Material-Shader (kein Zwischenpuffer).
   * `true`: EffectComposer; die Szene geht in einen HalfFloat-Zwischenpuffer (linear, unbegrenzt hell), der OutputPass macht
   * Tone-Mapping und sRGB, danach glättet FXAA bzw. SMAA im Ausgabefarbraum (wie in den Beispielen von three).
   */
  readonly composer: boolean;
  readonly passes: readonly RenderPassKind[];
  /**
   * Zusätzliche Vollbild-Zeichnungen je Bild gegenüber dem direkten Zeichnen (OutputPass 1, FXAA 1, SMAA 3; Verdeckung 1, Glanz 3, Mischen 1).
   * Höchstwert: Glanz und Unschärfe laufen nur, wenn sie im Bild etwas tun (Sonne bzw. Tempo).
   */
  readonly fullscreenDraws: number;
  /** Nachbearbeitung; die Szene braucht für die Verdeckung eine Tiefentextur. */
  readonly post: PostEffectFlags;
}

const DRAWS: Record<RenderPassKind, number> = { scene: 0, ao: 1, bloom: 3, combine: 1, output: 1, fxaa: 1, smaa: 3 };

const ANTI_ALIAS: Record<Quality, AntiAliasMode> = { low: 'none', medium: 'fxaa', high: 'smaa' };

/** Kantenglättung der Stufe (ohne Überschreibung). */
export function antiAliasFor(quality: Quality): AntiAliasMode {
  return ANTI_ALIAS[quality];
}

/**
 * Durchgänge je Stufe: niedrig ohne Composer, mittel FXAA, hoch SMAA; `override` (Einzelschalter) ersetzt die Stufe. `post`
 *: Nachbearbeitung zwischen Szene und OutputPass; mit ihr läuft immer der Composer (auch ohne Kantenglättung).
 */
export function renderPlanFor(quality: Quality, override?: AntiAliasMode, post: PostEffectFlags = NO_POST_EFFECTS): RenderPlan {
  const antiAlias = override ?? ANTI_ALIAS[quality];
  const anyPost = post.ambientOcclusion || post.bloom || post.motionBlur;
  const passes: RenderPassKind[] = ['scene'];
  if (post.ambientOcclusion) passes.push('ao');
  if (post.bloom) passes.push('bloom');
  if (anyPost) passes.push('combine');
  const composer = antiAlias !== 'none' || anyPost;
  if (composer) passes.push('output');
  if (antiAlias !== 'none') passes.push(antiAlias);
  return {
    antiAlias,
    composer,
    passes,
    fullscreenDraws: passes.reduce((sum, pass) => sum + DRAWS[pass], 0),
    post: { ambientOcclusion: post.ambientOcclusion, bloom: post.bloom, motionBlur: post.motionBlur },
  };
}

/** Muss der Bildweg neu gebaut werden (andere Durchgänge)? */
export function samePasses(a: RenderPlan, b: RenderPlan): boolean {
  return a.passes.length === b.passes.length && a.passes.every((pass, i) => pass === b.passes[i]);
}

/**
 * Belichtung für `THREE.NeutralToneMapping` (Khronos PBR Neutral). Neutral zieht alle Farben um bis zu 0,04 (linear) ab und
 * staucht Spitzen über 0,76; die Belichtung gleicht die Mitteltöne aus, damit das Bild etwa so hell bleibt wie ohne Tone-Mapping.
 */
export const TONE_MAPPING_EXPOSURE = 1.1;
