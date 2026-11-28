// Einstellungen des Spiels (Ton und Grafik): im Browser gespeichert (localStorage), nicht im Spielstand.
// Ein kleiner Speicher mit Änderungsmeldung: Ton, Licht, Wald und Renderer hören zu und passen sich sofort an.
// Reine Regeln (`qualityProfile`) sind ohne DOM testbar; nur Laden und Speichern berühren localStorage.

export type Quality = 'low' | 'medium' | 'high';
export const QUALITIES: readonly Quality[] = ['low', 'medium', 'high'];

export interface Settings {
  /** Lautstärke 0 bis 1. */
  volume: number;
  muted: boolean;
  /** Klick-Ton auf Knöpfen. */
  click: boolean;
  quality: Quality;
  shadows: boolean;
  showFps: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  volume: 0.6,
  muted: false,
  click: true,
  quality: 'high',
  shadows: true,
  showFps: false,
};

/** Was eine Qualitätsstufe bedeutet. */
export interface QualityProfile {
  /** Höchstens so viele Bildpunkte pro CSS-Pixel. */
  pixelRatio: number;
  /** Auflösung der Schattenkarte. */
  shadowMapSize: number;
  /** Halbe Kantenlänge des beschatteten Bereichs um den Blickpunkt (m). */
  shadowRange: number;
  /** Bäume näher als so viele Meter an der Kamera haben die volle Form (dahinter folgt das Übergangsband `TREE_FADE_BAND`, danach Bildtafeln). */
  treeNearRange: number;
  /** Gäste näher als so viele Meter an der Kamera werden als volle Figur gezeichnet. */
  guestFigureRange: number;
  /** Gäste bis so viele Meter an der Kamera werden (jenseits der Figuren) als Punkt gezeichnet, weiter weg gar nicht. */
  guestDotRange: number;
}

const PROFILES: Record<Quality, QualityProfile> = {
  low: { pixelRatio: 1, shadowMapSize: 1024, shadowRange: 250, treeNearRange: 700, guestFigureRange: 300, guestDotRange: 1500 },
  medium: { pixelRatio: 1.25, shadowMapSize: 1024, shadowRange: 380, treeNearRange: 1000, guestFigureRange: 450, guestDotRange: 2000 },
  high: { pixelRatio: 1.5, shadowMapSize: 2048, shadowRange: 380, treeNearRange: 1300, guestFigureRange: 600, guestDotRange: 2500 },
};

export function qualityProfile(quality: Quality): QualityProfile {
  return PROFILES[quality];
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
  if (typeof r.shadows === 'boolean') out.shadows = r.shadows;
  if (typeof r.showFps === 'boolean') out.showFps = r.showFps;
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
