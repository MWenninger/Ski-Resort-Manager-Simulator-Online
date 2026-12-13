// Bildweg: reine Entscheidung, welche Durchgänge eine Qualitätsstufe zeichnet. Ohne three und DOM, getestet.
// Umgesetzt in `render-pipeline.ts` (nur in der Sitzung im Browser angelegt).
import type { Quality } from './settings';

/** Kantenglättung nach dem Szenen-Durchgang. */
export type AntiAliasMode = 'none' | 'fxaa' | 'smaa';

/** Ein Durchgang des Bildwegs in Zeichenreihenfolge. */
export type RenderPassKind = 'scene' | 'output' | 'fxaa' | 'smaa';

export interface RenderPlan {
  readonly antiAlias: AntiAliasMode;
  /**
   * `false`: direkt `renderer.render` auf den Bildschirm, Tone-Mapping und sRGB im Material-Shader (kein Zwischenpuffer).
   * `true`: EffectComposer; die Szene geht in einen HalfFloat-Zwischenpuffer (linear, unbegrenzt hell), der OutputPass macht
   * Tone-Mapping und sRGB, danach glättet FXAA bzw. SMAA im Ausgabefarbraum (wie in den Beispielen von three).
   */
  readonly composer: boolean;
  readonly passes: readonly RenderPassKind[];
  /** Zusätzliche Vollbild-Zeichnungen je Bild gegenüber dem direkten Zeichnen (OutputPass 1, FXAA 1, SMAA 3). */
  readonly fullscreenDraws: number;
}

const DRAWS: Record<RenderPassKind, number> = { scene: 0, output: 1, fxaa: 1, smaa: 3 };

const ANTI_ALIAS: Record<Quality, AntiAliasMode> = { low: 'none', medium: 'fxaa', high: 'smaa' };

/** Kantenglättung der Stufe (ohne Überschreibung). */
export function antiAliasFor(quality: Quality): AntiAliasMode {
  return ANTI_ALIAS[quality];
}

/** Durchgänge je Stufe: niedrig ohne Composer, mittel FXAA, hoch SMAA; `override` (Einzelschalter) ersetzt die Stufe. */
export function renderPlanFor(quality: Quality, override?: AntiAliasMode): RenderPlan {
  const antiAlias = override ?? ANTI_ALIAS[quality];
  const passes: RenderPassKind[] = antiAlias === 'none' ? ['scene'] : ['scene', 'output', antiAlias];
  return {
    antiAlias,
    composer: antiAlias !== 'none',
    passes,
    fullscreenDraws: passes.reduce((sum, pass) => sum + DRAWS[pass], 0),
  };
}

/**
 * Belichtung für `THREE.NeutralToneMapping` (Khronos PBR Neutral). Neutral zieht alle Farben um bis zu 0,04 (linear) ab und
 * staucht Spitzen über 0,76; die Belichtung gleicht die Mitteltöne aus, damit das Bild etwa so hell bleibt wie ohne Tone-Mapping.
 */
export const TONE_MAPPING_EXPOSURE = 1.1;
