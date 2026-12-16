// Effektives Grafikprofil: mischt die Qualitätsstufe mit den Einzelschaltern (Schatten, Kantenglättung, Schneefall, inzwischen
// Umgebungsverdeckung, Glanz und Bewegungsunschärfe).
// Rein (ohne DOM und three), getestet. `qualityProfile` bleibt die reine Stufentabelle; wer eine Überschreibung beachten
// muss (Lichter, Bildweg, Schneefall), liest dieses Profil statt der Stufe.
import { antiAliasFor, type AntiAliasMode } from './render-pipeline-plan';
import { qualityProfile, snowfallCountFor, SNOWFALL_COUNTS, type AntiAliasSetting, type Quality, type QualityProfile, type Settings, type ShadowSetting, type SnowfallSetting } from './settings';

/** Aufgelöste Schatten: aus, eine Karte (Sonnenkarte um den Blickpunkt) oder zwei Karten (zusätzlich nahe Karte). */
export type ShadowMode = Exclude<ShadowSetting, 'auto'>;

export interface EffectiveGraphics {
  readonly quality: Quality;
  /** Stufenprofil; `snowfallCount` ist durch den Schalter ersetzt. */
  readonly profile: QualityProfile;
  readonly shadows: ShadowMode;
  readonly antiAlias: AntiAliasMode;
  /** Nachbearbeitung: nur auf Stufe „hoch“ und nur mit eingeschaltetem Schalter. */
  readonly ambientOcclusion: boolean;
  readonly bloom: boolean;
  readonly motionBlur: boolean;
}

/** Die Nachbearbeitung (Umgebungsverdeckung, Glanz, Bewegungsunschärfe) gibt es nur auf dieser Stufe. */
export const POST_EFFECTS_QUALITY: Quality = 'high';

/** Schatten der Stufe: niedrig und mittel eine Karte, hoch zwei. */
export function shadowModeFor(quality: Quality): ShadowMode {
  return quality === 'high' ? 'cascade' : 'single';
}

export function effectiveGraphics(
  settings: Pick<Settings, 'quality'> & { shadowMode?: ShadowSetting; antiAlias?: AntiAliasSetting; snowfall?: SnowfallSetting; ambientOcclusion?: boolean; bloom?: boolean; motionBlur?: boolean },
): EffectiveGraphics {
  const { quality } = settings;
  const base = qualityProfile(quality);
  const shadowSetting = settings.shadowMode ?? 'auto';
  const aaSetting = settings.antiAlias ?? 'auto';
  const snowSetting = settings.snowfall ?? 'auto';
  return {
    quality,
    profile: snowSetting === 'auto' ? base : { ...base, snowfallCount: snowfallCountFor(quality, snowSetting) },
    shadows: shadowSetting === 'auto' ? shadowModeFor(quality) : shadowSetting,
    antiAlias: aaSetting === 'auto' ? antiAliasFor(quality) : aaSetting,
    ambientOcclusion: quality === POST_EFFECTS_QUALITY && (settings.ambientOcclusion ?? false),
    bloom: quality === POST_EFFECTS_QUALITY && (settings.bloom ?? true),
    motionBlur: quality === POST_EFFECTS_QUALITY && (settings.motionBlur ?? true),
  };
}

export { SNOWFALL_COUNTS, snowfallCountFor };
