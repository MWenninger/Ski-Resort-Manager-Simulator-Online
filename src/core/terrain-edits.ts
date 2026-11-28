// Änderungsschicht des Geländes (Terraforming): Regeln und Hilfen, rein, ohne Three.js und DOM.
// Die Schicht steht im Zustand (`GameState.terrain`); das Gelände übernimmt sie mit `Terrain.setDeltas`.
// Schlüssel `"ix,iz"` sind Indizes im Rechenraster des Geländes (TERRAIN_GRID_STEP Meter, Ursprung am Kartenrand).
import type { EventBus } from './events';
import type { GameState, TerrainLayer } from './state';
import type { Terrain } from './terrain';

/** Breite (x) und Tiefe (z) der Karte in Metern (src/terrain/generate.ts leitet `MAP_WIDTH`/`MAP_DEPTH` hiervon ab). */
export const TERRAIN_MAP_WIDTH = 6000;
export const TERRAIN_MAP_DEPTH = 4000;
/** Halbe Kartenbreite und -tiefe (Rand bei ±). */
export const TERRAIN_HALF_WIDTH = TERRAIN_MAP_WIDTH / 2;
export const TERRAIN_HALF_DEPTH = TERRAIN_MAP_DEPTH / 2;
/** Breite der Grundkarte in der Mitte (Meter); links und rechts davon liegt je (Breite − Grundkarte) / 2 Erweiterung zum Kaufen. */
export const TERRAIN_BASE_WIDTH = 4000;
/** Abstand der Rasterpunkte in Metern (src/terrain/generate.ts leitet `GRID_STEP` hiervon ab). */
export const TERRAIN_GRID_STEP = 10;
/** Rasterpunkte je Achse: x (Breite) und z (Tiefe). Der Index ix zählt vom linken Kartenrand (x = −Breite/2). */
export const TERRAIN_GRID_NX = TERRAIN_MAP_WIDTH / TERRAIN_GRID_STEP + 1;
export const TERRAIN_GRID_NZ = TERRAIN_MAP_DEPTH / TERRAIN_GRID_STEP + 1;
/** Höchstens so viele geänderte Rasterpunkte (rund 2,5 km²). */
export const TERRAIN_MAX_CELLS = 25_000;
/** Höchste Änderung je Rasterpunkt in Metern (kumulativ, nach oben und unten). */
export const TERRAIN_MAX_DELTA = 60;

export type TerrainDeltas = Readonly<Record<string, number>>;

export function cellKey(ix: number, iz: number): string {
  return `${ix},${iz}`;
}

/** Rasterindex aus dem Schlüssel; null bei ungültigem Schlüssel oder außerhalb des Rasters. */
export function parseCellKey(key: string): { ix: number; iz: number } | null {
  const comma = key.indexOf(',');
  if (comma <= 0) return null;
  const ix = Number(key.slice(0, comma));
  const iz = Number(key.slice(comma + 1));
  if (!Number.isInteger(ix) || !Number.isInteger(iz)) return null;
  if (ix < 0 || iz < 0 || ix >= TERRAIN_GRID_NX || iz >= TERRAIN_GRID_NZ) return null;
  // Nur die kanonische Schreibweise zulassen ("03,4" oder " 3,4" wären sonst zweite Schlüssel derselben Zelle).
  if (key !== cellKey(ix, iz)) return null;
  return { ix, iz };
}

/** Auf 0,1 m runden (ohne -0). */
export function roundDelta(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return rounded === 0 ? 0 : rounded;
}

/** Änderung am Rasterpunkt in Metern (0, wenn nicht geändert). */
export function deltaAt(deltas: TerrainDeltas, ix: number, iz: number): number {
  return deltas[cellKey(ix, iz)] ?? 0;
}

export type ApplyDeltasResult = { ok: true; deltas: Record<string, number> } | { ok: false; reason: string };

/**
 * Wendet Änderungen auf die Schicht an: `add` (Standard) addiert, `set` setzt den Wert der Zelle.
 * Rundet auf 0,1 m, entfernt Zellen mit 0 und prüft die Grenzen (|Δ| ≤ TERRAIN_MAX_DELTA, höchstens
 * TERRAIN_MAX_CELLS Zellen). Liefert ein neues Objekt; `current` bleibt unverändert.
 */
export function applyDeltas(current: TerrainDeltas, changes: TerrainDeltas, mode: 'add' | 'set' = 'add'): ApplyDeltasResult {
  const next: Record<string, number> = { ...current };
  for (const [key, change] of Object.entries(changes)) {
    if (parseCellKey(key) === null) return { ok: false, reason: `Ungültige Rasterzelle „${key}“` };
    if (!Number.isFinite(change)) return { ok: false, reason: 'Ungültige Höhenänderung' };
    const value = roundDelta(mode === 'set' ? change : (next[key] ?? 0) + change);
    if (Math.abs(value) > TERRAIN_MAX_DELTA) {
      return { ok: false, reason: `Höchstens ${TERRAIN_MAX_DELTA} m Höhenänderung je Stelle` };
    }
    if (value === 0) delete next[key];
    else next[key] = value;
  }
  if (Object.keys(next).length > TERRAIN_MAX_CELLS) {
    return { ok: false, reason: 'Zu viel Gelände verändert (höchstens rund 2,5 km²)' };
  }
  return { ok: true, deltas: next };
}

export interface TerrainBounds {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/**
 * Rechteck in Metern, in dem sich durch diese Zellen etwas ändern kann: Höhe (bilinear, eine Zelle Rand) und
 * Gefälle (zentrale Differenzen, eine weitere Zelle). Daher zwei Rasterschritte Rand, auf die Karte begrenzt.
 * null, wenn keine gültige Zelle dabei ist.
 */
export function deltaBounds(changes: TerrainDeltas): TerrainBounds | null {
  let i0 = Infinity;
  let j0 = Infinity;
  let i1 = -Infinity;
  let j1 = -Infinity;
  for (const key of Object.keys(changes)) {
    const cell = parseCellKey(key);
    if (!cell) continue;
    if (cell.ix < i0) i0 = cell.ix;
    if (cell.ix > i1) i1 = cell.ix;
    if (cell.iz < j0) j0 = cell.iz;
    if (cell.iz > j1) j1 = cell.iz;
  }
  if (i0 === Infinity) return null;
  const atX = (index: number): number => -TERRAIN_MAP_WIDTH / 2 + Math.min(Math.max(index, 0), TERRAIN_GRID_NX - 1) * TERRAIN_GRID_STEP;
  const atZ = (index: number): number => -TERRAIN_MAP_DEPTH / 2 + Math.min(Math.max(index, 0), TERRAIN_GRID_NZ - 1) * TERRAIN_GRID_STEP;
  return { x0: atX(i0 - 2), z0: atZ(j0 - 2), x1: atX(i1 + 2), z1: atZ(j1 + 2) };
}

/** Übernimmt die Schicht des Zustands ins Gelände (nach dem Laden, beim Aufbau einer Sitzung, in Tests). */
export function syncTerrain(terrain: Terrain, state: Pick<GameState, 'terrain'>): void {
  const layer: TerrainLayer | undefined = state.terrain;
  const revision = layer?.revision ?? 0;
  if (terrain.revision === revision && revision === 0) return;
  terrain.setDeltas(layer?.deltas ?? {}, revision);
}

/** Neues Gelände mit derselben Basis und anderen Änderungen (für Prüfungen ohne Zustandsänderung). */
export function withDeltas(terrain: Terrain, deltas: TerrainDeltas, revision?: number): Terrain {
  return terrain.withDeltas(deltas, revision);
}

/** Was `commitTerrainDeltas` braucht (ein `SimContext` passt); entkoppelt `terrain-edits` von `game`. */
export interface TerrainCommitContext {
  readonly state: { terrain: TerrainLayer };
  readonly terrain: Terrain;
  readonly events: EventBus;
}

/**
 * Wendet Änderungen auf Zustand und Gelände an: Schicht aktualisieren, Revision erhöhen, Gelände
 * synchronisieren und `terrainChanged` melden. Für den Handler des Kommandos `terraform`.
 * Ohne Wirkung (keine Revision, kein Ereignis), wenn sich nichts ändert.
 */
export function commitTerrainDeltas(ctx: TerrainCommitContext, changes: TerrainDeltas, mode: 'add' | 'set' = 'add'): ApplyDeltasResult {
  const layer = ctx.state.terrain;
  const result = applyDeltas(layer.deltas, changes, mode);
  if (!result.ok) return result;
  const changed: Record<string, number> = {};
  for (const key of Object.keys(changes)) {
    if ((layer.deltas[key] ?? 0) !== (result.deltas[key] ?? 0)) changed[key] = 1;
  }
  const bounds = deltaBounds(changed);
  if (!bounds) return result;
  const revision = layer.revision + 1;
  ctx.state.terrain = { revision, deltas: result.deltas };
  ctx.terrain.setDeltas(result.deltas, revision);
  ctx.events.emit({ type: 'terrainChanged', bounds, revision });
  return result;
}
