// Speichern und Laden im Browser (localStorage). Gespeichert wird der GameState
// mit Seed, nicht das Gelände; der Berg wird beim Laden aus dem Seed neu erzeugt.
// Der Speicher wird übergeben (KeyValueStore), damit Tests ohne Browser laufen.
import { currentSeasonDay } from './season';
import { STATE_VERSION, type GameState } from './state';

/** Teilmenge von window.localStorage. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

const KEY_PREFIX = 'ski-sim:save:';

/** Gibt es in diesem Platz einen Spielstand? */
export function hasSave(store: KeyValueStore, slot: string): boolean {
  return store.getItem(KEY_PREFIX + slot) !== null;
}

/** Speicher nur im Arbeitsspeicher (Ersatz, wenn der Browser den lokalen Speicher sperrt; nichts bleibt erhalten). */
export function createMemoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  };
}
const FORMAT = 'ski-sim-save';

/** Platz für das automatische Zwischenspeichern. */
export const AUTOSAVE_SLOT = 'auto';

export interface SaveMeta {
  /** Speicherplatz dieses Eintrags. */
  slot: string;
  /** Platz des Spiels, in den „Speichern“ schreibt (beim Zwischenspeichern ≠ slot). */
  gameSlot: string;
  name: string;
  /** Echte Uhrzeit des Speicherns (ms seit 1970), nur zur Anzeige. */
  savedAt: number;
  seed: number;
  time: number;
  balance: number;
  /** Saison und Saisontag (1 = 1. Januar) für die Spielstandliste; fehlt bei älteren Einträgen. */
  season?: number;
  seasonDay?: number;
}

interface SaveFile {
  format: typeof FORMAT;
  version: number;
  meta: SaveMeta;
  state: GameState;
}

export type LoadResult = { ok: true; state: GameState; meta: SaveMeta } | { ok: false; reason: string };

export function saveGame(
  store: KeyValueStore,
  slot: string,
  gameSlot: string,
  name: string,
  state: GameState,
  savedAt: number,
): { ok: true; meta: SaveMeta } | { ok: false; reason: string } {
  const meta: SaveMeta = {
    slot,
    gameSlot,
    name,
    savedAt,
    seed: state.seed,
    time: state.time,
    balance: state.economy.balance,
    season: state.season.number,
    seasonDay: currentSeasonDay(state),
  };
  const file: SaveFile = { format: FORMAT, version: STATE_VERSION, meta, state };
  try {
    store.setItem(KEY_PREFIX + slot, JSON.stringify(file));
    return { ok: true, meta };
  } catch {
    return { ok: false, reason: 'Speichern fehlgeschlagen (Browser-Speicher voll oder gesperrt)' };
  }
}

export function loadGame(store: KeyValueStore, slot: string): LoadResult {
  const raw = store.getItem(KEY_PREFIX + slot);
  if (raw === null) return { ok: false, reason: 'Spielstand nicht gefunden' };
  return parseSave(raw);
}

export function parseSave(raw: string): LoadResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'Spielstand ist beschädigt' };
  }
  if (!isRecord(data) || data['format'] !== FORMAT) return { ok: false, reason: 'Kein Ski-Sim-Spielstand' };
  const meta = data['meta'];
  const rawState = data['state'];
  const version = data['version'];
  if (!isMeta(meta) || !isRecord(rawState) || typeof version !== 'number') {
    return { ok: false, reason: 'Spielstand ist unvollständig' };
  }
  // Bis Version 1.0 gibt es keine Migrationen: nur der Stand der aktuellen Version ist ladbar.
  if (version > STATE_VERSION) return { ok: false, reason: 'Spielstand stammt aus einer neueren Spielversion' };
  if (version < STATE_VERSION) {
    return { ok: false, reason: `Spielstand der Version ${version} kann nicht geladen werden (aktuell: Version ${STATE_VERSION})` };
  }
  const state = rawState;
  if (!looksLikeState(state)) return { ok: false, reason: 'Spielstand ist unvollständig' };
  // Die Form ist geprüft; der Rest folgt aus dem Format, das saveGame schreibt.
  const loaded = state as unknown as GameState;
  return { ok: true, state: loaded, meta };
}

/** Alle Spielstände, neueste zuerst. Beschädigte Einträge werden übersprungen. */
export function listSaves(store: KeyValueStore): SaveMeta[] {
  const metas: SaveMeta[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key === null || !key.startsWith(KEY_PREFIX)) continue;
    const raw = store.getItem(key);
    if (raw === null) continue;
    try {
      const data: unknown = JSON.parse(raw);
      if (isRecord(data) && isMeta(data['meta'])) metas.push(data['meta']);
    } catch {
      // beschädigt: nicht anzeigen
    }
  }
  return metas.sort((a, b) => b.savedAt - a.savedAt);
}

/**
 * Entfernt Spielstände, die nicht (mehr) ladbar sind: älterer Version oder mit unbrauchbarem Zustand bzw.
 * Inhalt. Spielstände einer neueren Version bleiben (ein neuerer Build kann sie lesen). Fremde Schlüssel werden
 * nie angefasst. Gibt die Zahl der entfernten Einträge zurück.
 */
export function purgeIncompatibleSaves(store: KeyValueStore): number {
  const stale: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key === null || !key.startsWith(KEY_PREFIX)) continue;
    const raw = store.getItem(key);
    if (raw === null) continue;
    const result = parseSave(raw);
    if (result.ok) continue;
    if (isNewerVersion(raw)) continue;
    stale.push(key);
  }
  for (const key of stale) store.removeItem(key);
  return stale.length;
}

function isNewerVersion(raw: string): boolean {
  try {
    const data: unknown = JSON.parse(raw);
    return isRecord(data) && typeof data['version'] === 'number' && data['version'] > STATE_VERSION;
  } catch {
    return false;
  }
}

export function deleteSave(store: KeyValueStore, slot: string): void {
  store.removeItem(KEY_PREFIX + slot);
}

/** Löscht die Zwischenspeicherung, wenn sie zum Spiel `gameSlot` gehört (die eines anderen Spiels bleibt). */
export function deleteOwnAutosave(store: KeyValueStore, gameSlot: string): void {
  const auto = listSaves(store).find((meta) => meta.slot === AUTOSAVE_SLOT);
  if (auto && auto.gameSlot === gameSlot) deleteSave(store, AUTOSAVE_SLOT);
}

/** Dateiname für den Export: „ski-sim-<Name>.json“ ohne Sonderzeichen. */
export function exportFileName(meta: SaveMeta): string {
  const base = meta.name
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `ski-sim-${base || 'spielstand'}.json`;
}

/** Spielstand als Dateiinhalt (derselbe Text wie im Browser-Speicher), nach Prüfung, dass er ladbar ist. */
export function exportSave(store: KeyValueStore, slot: string): { ok: true; fileName: string; text: string } | { ok: false; reason: string } {
  const raw = store.getItem(KEY_PREFIX + slot);
  if (raw === null) return { ok: false, reason: 'Spielstand nicht gefunden' };
  const parsed = parseSave(raw);
  if (!parsed.ok) return parsed;
  return { ok: true, fileName: exportFileName(parsed.meta), text: raw };
}

/** Plätze eigener Spiele heißen „game-<Seed hex>“; nur solche nimmt der Import an (kein Fremdschlüssel aus einer Datei). */
const IMPORT_SLOT = /^game-[0-9a-f]{1,8}$/;

export type ImportResult =
  | { ok: true; meta: SaveMeta }
  | { ok: false; reason: string }
  /** Der Platz ist belegt; mit `overwrite` erneut aufrufen, um zu ersetzen. */
  | { ok: false; conflict: true; reason: string; name: string };

/**
 * Liest einen Spielstand aus dem Text einer Exportdatei in den Speicher. Der Stand kommt auf den Platz seines Spiels
 * (`gameSlot`, auch aus einer Zwischenspeicherung). Gibt es dort schon einen Stand, wird erst bei `overwrite` ersetzt.
 */
export function importSave(store: KeyValueStore, text: string, overwrite = false): ImportResult {
  const parsed = parseSave(text);
  if (!parsed.ok) return parsed;
  const slot = parsed.meta.gameSlot;
  if (!IMPORT_SLOT.test(slot)) return { ok: false, reason: 'Spielstand hat keinen gültigen Speicherplatz' };
  const existing = store.getItem(KEY_PREFIX + slot);
  if (existing !== null && !overwrite) {
    const old = parseSave(existing);
    return { ok: false, conflict: true, reason: 'Für dieses Spiel gibt es schon einen Spielstand', name: old.ok ? old.meta.name : parsed.meta.name };
  }
  const meta: SaveMeta = { ...parsed.meta, slot };
  const file: SaveFile = { format: FORMAT, version: STATE_VERSION, meta, state: parsed.state };
  try {
    store.setItem(KEY_PREFIX + slot, JSON.stringify(file));
    return { ok: true, meta };
  } catch {
    return { ok: false, reason: 'Speichern fehlgeschlagen (Browser-Speicher voll oder gesperrt)' };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMeta(value: unknown): value is SaveMeta {
  return (
    isRecord(value) &&
    typeof value['slot'] === 'string' &&
    typeof value['gameSlot'] === 'string' &&
    typeof value['name'] === 'string' &&
    typeof value['savedAt'] === 'number' &&
    typeof value['seed'] === 'number' &&
    typeof value['time'] === 'number' &&
    typeof value['balance'] === 'number'
  );
}

function looksLikeState(state: Record<string, unknown>): boolean {
  return (
    typeof state['seed'] === 'number' &&
    typeof state['rngState'] === 'number' &&
    typeof state['time'] === 'number' &&
    typeof state['nextId'] === 'number' &&
    Array.isArray(state['lifts']) &&
    Array.isArray(state['pistes']) &&
    Array.isArray(state['guests']) &&
    // Diese Felder braucht das Spiel beim ersten Schritt; fehlen sie (beschädigte oder von Hand bearbeitete Datei), wird abgelehnt.
    Array.isArray(state['huts']) &&
    Array.isArray(state['garages']) &&
    Array.isArray(state['hotels']) &&
    isRecord(state['season']) &&
    isRecord(state['economy']) &&
    isRecord(state['economy']['today']) &&
    Array.isArray(state['economy']['history']) &&
    ['balance', 'ticketPrice', 'arrivalsPerHour', 'totalIncome', 'totalExpenses', 'loan'].every(
      (key) => typeof (state['economy'] as Record<string, unknown>)[key] === 'number',
    ) &&
    Array.isArray(state['economy']['dayHistory']) &&
    isRecord(state['terrain']) &&
    typeof state['terrain']['revision'] === 'number' &&
    isRecord(state['terrain']['deltas']) &&
    isRecord(state['land']) &&
    Array.isArray(state['land']['blocks'])
  );
}
