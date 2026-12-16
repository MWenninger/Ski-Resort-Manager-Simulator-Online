// Einstellungen des Spiels (Ton und Grafik): im Browser gespeichert (localStorage), nicht im Spielstand.
// Ein kleiner Speicher mit Änderungsmeldung: Ton, Licht, Wald und Renderer hören zu und passen sich sofort an.
// Reine Regeln (`qualityProfile`) sind ohne DOM testbar; nur Laden und Speichern berühren localStorage.

export type Quality = 'low' | 'medium' | 'high';
export const QUALITIES: readonly Quality[] = ['low', 'medium', 'high'];

/** Jackenfarben der Fahrerfigur im Fahrmodus (fünf feste Farben; gespeichert wird die Kennung). */
export type RiderColor = 'red' | 'blue' | 'yellow' | 'green' | 'orange';
export const RIDER_COLORS: readonly { readonly id: RiderColor; readonly label: string; readonly hex: number }[] = [
  { id: 'red', label: 'Rot', hex: 0xd1342b },
  { id: 'blue', label: 'Blau', hex: 0x2f6fd0 },
  { id: 'yellow', label: 'Gelb', hex: 0xf2c230 },
  { id: 'green', label: 'Grün', hex: 0x2f9e5a },
  { id: 'orange', label: 'Orange', hex: 0xf08a24 },
];

/** Farbwert (0xRRGGBB) zur Kennung; Unbekanntes ergibt das Standard-Rot. */
export function riderColorHex(id: RiderColor): number {
  return (RIDER_COLORS.find((color) => color.id === id) ?? RIDER_COLORS[0]!).hex;
}

/** Einzelschalter der Grafik: `auto` = nach Qualitätsstufe (siehe `graphics-profile.ts`), sonst fest gewählt. */
export type ShadowSetting = 'auto' | 'off' | 'single' | 'cascade';
export const SHADOW_SETTINGS: readonly ShadowSetting[] = ['auto', 'off', 'single', 'cascade'];
export type AntiAliasSetting = 'auto' | 'none' | 'fxaa' | 'smaa';
export const ANTI_ALIAS_SETTINGS: readonly AntiAliasSetting[] = ['auto', 'none', 'fxaa', 'smaa'];
export type SnowfallSetting = 'auto' | 'off' | 'thin' | 'dense';
export const SNOWFALL_SETTINGS: readonly SnowfallSetting[] = ['auto', 'off', 'thin', 'dense'];
/** Wetter (nur Darstellung): wechselnd je Tag (fest aus Seed und Tag) oder immer sonnig. */
export type WeatherSetting = 'changing' | 'sunny';
export const WEATHER_SETTINGS: readonly WeatherSetting[] = ['changing', 'sunny'];

export interface Settings {
  /** Lautstärke 0 bis 1. */
  volume: number;
  muted: boolean;
  /** Klick-Ton auf Knöpfen. */
  click: boolean;
  quality: Quality;
  /** Schatten: aus, eine Karte oder zwei Karten (nahe Karte zusätzlich); `auto` richtet sich nach der Stufe. */
  shadowMode: ShadowSetting;
  /** Kantenglättung: keine, FXAA oder SMAA; `auto` richtet sich nach der Stufe. */
  antiAlias: AntiAliasSetting;
  /** Schneefall im Fahrmodus: aus, dünn oder dicht; `auto` richtet sich nach der Stufe. Höchstwert: das Wetter des Tags nimmt einen Anteil davon. */
  snowfall: SnowfallSetting;
  /** Wetter je Tag: wechselnd oder immer sonnig. */
  weather: WeatherSetting;
  /** Umgebungsverdeckung (Kontaktschatten): nur auf Stufe „hoch“, Standard aus (Leistung). */
  ambientOcclusion: boolean;
  /** Glanz auf sonnigem Schnee (Bloom): nur auf Stufe „hoch“. */
  bloom: boolean;
  /** Bewegungsunschärfe am Bildrand bei hohem Tempo im Fahrmodus: nur auf Stufe „hoch“. */
  motionBlur: boolean;
  /** Talnebel am Morgen und ziehende Wolkenschatten (alle Stufen, nur Shader-Rechnung). */
  skyEffects: boolean;
  showFps: boolean;
  /** Jackenfarbe der Fahrerfigur im Fahrmodus. */
  riderColor: RiderColor;
  /** Waagerechtes Sichtfeld der Ich-Sicht im Fahrmodus (Grad, `FIRST_PERSON_FOV_MIN` bis `FIRST_PERSON_FOV_MAX`). */
  firstPersonViewAngle: number;
}

/**
 * Grenzen und Standard des waagerechten Sichtfelds der Ich-Sicht (Grad; weiter Winkel, einstellbar,
 * höchstens bis 105° hineinzoomen). Gespeichert als `firstPersonViewAngle` (vorher `firstPersonFov`
 * mit 70–130°, Standard 100°; der alte Wert wird bewusst nicht übernommen, damit der neue Standard gilt).
 */
export const FIRST_PERSON_FOV_MIN = 105;
export const FIRST_PERSON_FOV_MAX = 150;
export const FIRST_PERSON_FOV_DEFAULT = 125;

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  volume: 0.6,
  muted: false,
  click: true,
  quality: 'high',
  shadowMode: 'auto',
  antiAlias: 'auto',
  snowfall: 'auto',
  weather: 'changing',
  ambientOcclusion: false,
  bloom: true,
  motionBlur: true,
  skyEffects: true,
  showFps: false,
  riderColor: 'red',
  firstPersonViewAngle: FIRST_PERSON_FOV_DEFAULT,
};

/** Was eine Qualitätsstufe bedeutet. */
export interface QualityProfile {
  /** Höchstens so viele Bildpunkte pro CSS-Pixel. */
  pixelRatio: number;
  /** Auflösung der Schattenkarte. */
  shadowMapSize: number;
  /** Halbe Kantenlänge des beschatteten Bereichs um den Blickpunkt (m). */
  shadowRange: number;
  /** Maßstab der Baum-Stufen (W1L-e, `terrain/tree-lod.ts`): Vollmodell bis 0,28 ×, Mittelmodell bis 0,55 × dieses Werts (m), dahinter Bildtafeln. */
  treeNearRange: number;
  /** Gäste näher als so viele Meter an der Kamera werden als volle Figur gezeichnet. */
  guestFigureRange: number;
  /** Gäste bis so viele Meter an der Kamera werden (jenseits der Figuren) als Punkt gezeichnet, weiter weg gar nicht. */
  guestDotRange: number;
  /** Lifte (Fahrzeuge, Stützen, Rollen) näher als so viele Meter: volles Modell (W1L-b). */
  liftNearRange: number;
  /** Bis so viele Meter vereinfachtes Modell, dahinter fern (Fahrzeuge als Quader bzw. weggelassen, W1L-b). */
  liftMidRange: number;
  /** Parkplatz-Autos näher als so viele Meter: volles Modell, dahinter einfacher Quader (W1L-c). */
  carNearRange: number;
  /** Gebäude (Hütten, Hotels, Garagen) näher als so viele Meter: volles Modell, dahinter Kasten mit Dach ohne Schatten. */
  buildingNearRange: number;
  /** Fahrmodus: Zahl der Ringplätze der Skispur (Segmente; hoch 600), die Geometrie hat einen festen Puffer dafür. */
  trailMax: number;
  /** Fahrmodus: höchste Zahl gleichzeitiger Staubpartikel (niedrig stark reduziert, aber nicht aus). */
  sprayMax: number;
  /** Fahrmodus: Zahl der Schneeflocken um die Kamera; 0 = Schneefall aus. */
  snowfallCount: number;
}

const PROFILES: Record<Quality, QualityProfile> = {
  low: { pixelRatio: 1, shadowMapSize: 1024, shadowRange: 250, treeNearRange: 700, guestFigureRange: 300, guestDotRange: 1500, liftNearRange: 150, liftMidRange: 600, carNearRange: 120, buildingNearRange: 150, trailMax: 150, sprayMax: 60, snowfallCount: 0 },
  medium: { pixelRatio: 1.25, shadowMapSize: 1024, shadowRange: 380, treeNearRange: 1000, guestFigureRange: 450, guestDotRange: 2000, liftNearRange: 200, liftMidRange: 900, carNearRange: 180, buildingNearRange: 220, trailMax: 300, sprayMax: 150, snowfallCount: 600 },
  high: { pixelRatio: 1.5, shadowMapSize: 2048, shadowRange: 380, treeNearRange: 1300, guestFigureRange: 600, guestDotRange: 2500, liftNearRange: 250, liftMidRange: 1200, carNearRange: 250, buildingNearRange: 300, trailMax: 600, sprayMax: 400, snowfallCount: 1500 },
};

export function qualityProfile(quality: Quality): QualityProfile {
  return PROFILES[quality];
}

/** Schneeflocken je Schalterstellung (dünn = Wert der Stufe „mittel“, dicht = Wert der Stufe „hoch“). */
export const SNOWFALL_COUNTS: Readonly<Record<Exclude<SnowfallSetting, 'auto'>, number>> = { off: 0, thin: 600, dense: 1500 };

/** Zahl der Schneeflocken für Stufe und Schalter (Vertrag: auch die Darstellung des Fahrmodus liest sie). */
export function snowfallCountFor(quality: Quality, setting: SnowfallSetting): number {
  return setting === 'auto' ? qualityProfile(quality).snowfallCount : SNOWFALL_COUNTS[setting];
}

const STORAGE_KEY = 'ski-sim:settings';

/** Prüft ein gelesenes Objekt Feld für Feld; Ungültiges fällt auf den Standard zurück. */
export function parseSettings(raw: unknown): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  if (typeof raw !== 'object' || raw === null) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.volume === 'number' && r.volume >= 0 && r.volume <= 1) out.volume = r.volume;
  if (typeof r.muted === 'boolean') out.muted = r.muted;
  if (typeof r.click === 'boolean') out.click = r.click;
  if (typeof r.quality === 'string' && (QUALITIES as readonly string[]).includes(r.quality)) out.quality = r.quality as Quality;
  // Älterer Stand: nur der Schalter `shadows`; ausgeschaltet heißt weiter „aus“, eingeschaltet „automatisch“.
  if (r.shadows === false) out.shadowMode = 'off';
  if (typeof r.shadowMode === 'string' && (SHADOW_SETTINGS as readonly string[]).includes(r.shadowMode)) out.shadowMode = r.shadowMode as ShadowSetting;
  if (typeof r.antiAlias === 'string' && (ANTI_ALIAS_SETTINGS as readonly string[]).includes(r.antiAlias)) out.antiAlias = r.antiAlias as AntiAliasSetting;
  if (typeof r.snowfall === 'string' && (SNOWFALL_SETTINGS as readonly string[]).includes(r.snowfall)) out.snowfall = r.snowfall as SnowfallSetting;
  if (typeof r.weather === 'string' && (WEATHER_SETTINGS as readonly string[]).includes(r.weather)) out.weather = r.weather as WeatherSetting;
  if (typeof r.ambientOcclusion === 'boolean') out.ambientOcclusion = r.ambientOcclusion;
  if (typeof r.bloom === 'boolean') out.bloom = r.bloom;
  if (typeof r.motionBlur === 'boolean') out.motionBlur = r.motionBlur;
  if (typeof r.skyEffects === 'boolean') out.skyEffects = r.skyEffects;
  if (typeof r.showFps === 'boolean') out.showFps = r.showFps;
  if (typeof r.riderColor === 'string' && RIDER_COLORS.some((color) => color.id === r.riderColor)) out.riderColor = r.riderColor as RiderColor;
  if (typeof r.firstPersonViewAngle === 'number' && Number.isFinite(r.firstPersonViewAngle)) {
    out.firstPersonViewAngle = Math.round(Math.min(FIRST_PERSON_FOV_MAX, Math.max(FIRST_PERSON_FOV_MIN, r.firstPersonViewAngle)));
  }
  return out;
}

function load(): Settings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) return parseSettings(JSON.parse(raw));
  } catch {
    // Speicher gesperrt oder kaputt: Standardwerte.
  }
  return { ...DEFAULT_SETTINGS };
}

/** Hat der Browser schon gespeicherte Einstellungen? (Sonst darf der Start einen gerätegerechten Standard setzen.) */
export function hasStoredSettings(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

let current: Settings | null = null;
const listeners = new Set<(settings: Settings) => void>();

/** Aktuelle Einstellungen (nicht verändern; dafür `updateSettings`). */
export function getSettings(): Readonly<Settings> {
  if (!current) current = load();
  return current;
}

/** Ändert Einstellungen, speichert sie und meldet die Änderung. */
export function updateSettings(patch: Partial<Settings>): void {
  current = parseSettings({ ...getSettings(), ...patch });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Nicht schlimm: die Einstellung gilt dann nur bis zum Neuladen.
  }
  for (const listener of listeners) listener(current);
}

/** Meldet jede Änderung; gibt die Abmeldung zurück. */
export function onSettingsChange(listener: (settings: Settings) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
