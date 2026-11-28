// Gelände formen (Terraforming): Pinselstrich → Höhenänderungen je Rasterpunkt, Kosten und die Prüfung
// „nichts zerstören“ (Kern). Reine Funktionen ohne Three.js und DOM.
// Die Änderungsschicht und ihre Grenzen stehen in src/core/terrain-edits.ts; das Kommando wendet der Handler in
// handlers.ts mit `commitTerrainDeltas` an, Geld bucht die Wirtschaft über das Ereignis `terrainShaped`.
import type { Quote } from '../core/commands';
import { liftStations } from '../core/geometry';
import { renameForDifficulty } from '../core/names';
import { HOTEL_DEPTH, HOTEL_MAX_SLOPE, HOTEL_WIDTH } from '../core/hotel';
import { parkingBlocks } from '../core/parking';
import { closestPointOnPolyline } from '../core/polyline';
import { LAND_NOT_OWNED, ownsPoint, type LandState } from '../core/land';
import type { GameState, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import {
  TERRAIN_GRID_NX,
  TERRAIN_GRID_NZ,
  TERRAIN_GRID_STEP,
  TERRAIN_MAP_DEPTH,
  TERRAIN_MAP_WIDTH,
  TERRAIN_MAX_DELTA,
  applyDeltas,
  cellKey,
  deltaBounds,
  roundDelta,
  type TerrainBounds,
  type TerrainDeltas,
} from '../core/terrain-edits';
import { GARAGE_MAX_SLOPE } from './garage';
import { HUT_MAX_SLOPE } from './huts';
import { TERRAFORM_DEFAULT_RADIUS, TERRAFORM_MAX_RADIUS, TERRAFORM_MIN_RADIUS } from '../core/tool-defaults';
import { evaluateLift, evaluatePiste, pisteDifficulty } from './rules';
import { NUMBER_FORMAT } from '../core/format';

export type TerraformMode = 'level' | 'raise' | 'lower';

/** Pinselradius in Metern (Grenzen). */
export { TERRAFORM_MIN_RADIUS, TERRAFORM_MAX_RADIUS, TERRAFORM_DEFAULT_RADIUS };
/** Weichkante: Anteil des Radius, auf dem die Wirkung kosinusförmig auf 0 ausläuft. */
export const TERRAFORM_SOFT_EDGE = 0.3;
/** Höhenänderung je Strich bei „Anheben“ und „Absenken“ (m, in der Mitte des Pinsels). */
export const TERRAFORM_STEP = 1.5;
/** Preis je bewegtem Kubikmeter in Euro. */
export const TERRAFORM_COST_PER_M3 = 4;
/** Mindestkosten eines Strichs in Euro. */
export const TERRAFORM_MIN_COST = 500;
/** Höchstens so viele Punkte hat der Linienzug des Strichs. */
export const TERRAFORM_MAX_POINTS = 40;
/** Fläche eines Rasterpunkts in m². */
export const TERRAFORM_CELL_AREA = TERRAIN_GRID_STEP * TERRAIN_GRID_STEP;
/** So tief unter dem tiefsten Punkt des Talbodens darf das Gelände höchstens liegen (m). */
export const TERRAFORM_BELOW_VALLEY = 5;
/** Zusätzlicher Rand (m) um den veränderten Bereich, in dem bestehende Anlagen geprüft werden. */
export const TERRAFORM_CHECK_MARGIN = 100;

export interface TerraformRequest {
  mode: TerraformMode;
  points: readonly Vec2[];
  radius: number;
  targetHeight?: number;
}

/** Ergebnis der Berechnung (ohne Prüfung der Anlagen). */
export type TerraformPlan =
  | {
      ok: true;
      /** Neue Höhenänderungen je Zelle (zu addieren, auf 0,1 m gerundet, ohne 0). */
      changes: Record<string, number>;
      /** Schicht nach dem Anwenden (inklusive bisheriger Änderungen). */
      deltas: Record<string, number>;
      /** Bewegte Erde in m³. */
      volume: number;
      cost: number;
      /** Zellen, die wegen Fels oder Rand ausgelassen wurden. */
      skipped: number;
      bounds: TerrainBounds;
    }
  | { ok: false; reason: string };

/** Gewicht des Pinsels im Abstand `d` von der Strichlinie: 1 im Kern, kosinusförmig bis 0 am Rand. */
export function brushWeight(d: number, radius: number): number {
  if (d >= radius) return 0;
  const core = radius * (1 - TERRAFORM_SOFT_EDGE);
  if (d <= core) return 1;
  const t = (d - core) / (radius - core);
  return 0.5 * (1 + Math.cos(Math.PI * t));
}

/** Kosten für `volume` m³ (mindestens TERRAFORM_MIN_COST). */
export function terraformCost(volume: number): number {
  return Math.max(TERRAFORM_MIN_COST, Math.round(volume * TERRAFORM_COST_PER_M3));
}

function gridCoordX(index: number): number {
  return -TERRAIN_MAP_WIDTH / 2 + index * TERRAIN_GRID_STEP;
}

function gridCoordZ(index: number): number {
  return -TERRAIN_MAP_DEPTH / 2 + index * TERRAIN_GRID_STEP;
}

/** Rasterpunkte (ix, iz), die höchstens `radius` von der Linie entfernt liegen, mit Abstand. */
function cellsNear(points: readonly Vec2[], radius: number): { ix: number; iz: number; d: number }[] {
  const seen = new Set<string>();
  const cells: { ix: number; iz: number; d: number }[] = [];
  const toIndexX = (v: number): number => Math.round((v + TERRAIN_MAP_WIDTH / 2) / TERRAIN_GRID_STEP);
  const toIndexZ = (v: number): number => Math.round((v + TERRAIN_MAP_DEPTH / 2) / TERRAIN_GRID_STEP);
  const visit = (ax: number, az: number, bx: number, bz: number): void => {
    const i0 = Math.max(0, toIndexX(Math.min(ax, bx) - radius) - 1);
    const i1 = Math.min(TERRAIN_GRID_NX - 1, toIndexX(Math.max(ax, bx) + radius) + 1);
    const j0 = Math.max(0, toIndexZ(Math.min(az, bz) - radius) - 1);
    const j1 = Math.min(TERRAIN_GRID_NZ - 1, toIndexZ(Math.max(az, bz) + radius) + 1);
    for (let ix = i0; ix <= i1; ix++) {
      for (let iz = j0; iz <= j1; iz++) {
        const key = cellKey(ix, iz);
        if (seen.has(key)) continue;
        seen.add(key);
        const hit = closestPointOnPolyline(points, { x: gridCoordX(ix), z: gridCoordZ(iz) });
        if (hit && hit.distance <= radius) cells.push({ ix, iz, d: hit.distance });
      }
    }
  };
  if (points.length === 1) {
    const p = points[0]!;
    visit(p.x, p.z, p.x, p.z);
  }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    visit(a.x, a.z, b.x, b.z);
  }
  return cells;
}

/**
 * Berechnet die Höhenänderungen eines Strichs (ohne die Anlagen zu prüfen). `terrain` ist das Gelände mit der
 * aktuellen Schicht, `current` diese Schicht. Ändert nichts.
 */
export function planTerraform(terrain: Terrain, current: TerrainDeltas, request: TerraformRequest, land?: LandState): TerraformPlan {
  const { mode, points, radius } = request;
  const fail = (reason: string): TerraformPlan => ({ ok: false, reason });
  if (mode !== 'level' && mode !== 'raise' && mode !== 'lower') return fail('Unbekannter Modus');
  if (!Number.isFinite(radius) || radius < TERRAFORM_MIN_RADIUS || radius > TERRAFORM_MAX_RADIUS) {
    return fail(`Pinselradius nur zwischen ${TERRAFORM_MIN_RADIUS} m und ${TERRAFORM_MAX_RADIUS} m`);
  }
  if (points.length < 1) return fail('Der Strich braucht mindestens einen Punkt');
  if (points.length > TERRAFORM_MAX_POINTS) return fail(`Höchstens ${TERRAFORM_MAX_POINTS} Punkte je Strich`);
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return fail('Ungültiger Punkt');
  }
  const first = points[0]!;
  if (!terrain.contains(first.x, first.z)) return fail('Außerhalb der Karte');
  let target = 0;
  if (mode === 'level') {
    target = request.targetHeight ?? terrain.heightAt(first.x, first.z);
    if (!Number.isFinite(target)) return fail('Ungültige Zielhöhe');
  }

  const floor = terrain.minHeight - TERRAFORM_BELOW_VALLEY;
  const changes: Record<string, number> = {};
  let skipped = 0;
  let touched = 0;
  for (const { ix, iz, d } of cellsNear(points, radius)) {
    const x = gridCoordX(ix);
    const z = gridCoordZ(iz);
    const weight = brushWeight(d, radius);
    if (weight <= 0) continue;
    // Nur auf eigenem Land: jede Zelle im Pinsel muss dazugehören (sonst lehnt der Strich ab, statt still zu kürzen).
    if (land && terrain.contains(x, z) && !ownsPoint(land, x, z)) return fail(LAND_NOT_OWNED);
    if (!terrain.contains(x, z) || terrain.zoneAt(x, z) === 'highAlpine') {
      skipped++;
      continue;
    }
    touched++;
    const key = cellKey(ix, iz);
    const existing = current[key] ?? 0;
    const height = terrain.heightAt(x, z);
    const base = height - existing;
    const wanted = mode === 'level' ? (target - height) * weight : (mode === 'raise' ? TERRAFORM_STEP : -TERRAFORM_STEP) * weight;
    // Grenzen: Talboden − 5 m, höchstens TERRAIN_MAX_DELTA über/unter der Basis.
    const lowest = Math.max(floor, base - TERRAIN_MAX_DELTA);
    const highest = base + TERRAIN_MAX_DELTA;
    const newHeight = Math.min(highest, Math.max(lowest, height + wanted));
    const newTotal = roundDelta(newHeight - base);
    const change = roundDelta(newTotal - existing);
    if (change !== 0) changes[key] = change;
  }
  if (touched === 0) return fail('Im Fels lässt sich das Gelände nicht formen');
  const keys = Object.keys(changes);
  if (keys.length === 0) return fail(mode === 'level' ? 'Dort ist das Gelände schon so hoch' : 'Hier lässt sich nichts mehr ändern (Höhengrenze erreicht)');
  const applied = applyDeltas(current, changes);
  if (!applied.ok) return fail(applied.reason);
  const bounds = deltaBounds(changes);
  if (!bounds) return fail('Keine Änderung');
  let volume = 0;
  for (const key of keys) volume += Math.abs(changes[key]!) * TERRAFORM_CELL_AREA;
  return { ok: true, changes, deltas: applied.deltas, volume, cost: terraformCost(volume), skipped, bounds };
}

// ---- Prüfung „nichts zerstören“ ----

type World = Pick<GameState, 'lifts' | 'pistes' | 'huts' | 'garages' | 'parking' | 'hotels'>;

function boxOf(points: readonly Vec2[], margin: number): TerrainBounds {
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    z0 = Math.min(z0, p.z);
    x1 = Math.max(x1, p.x);
    z1 = Math.max(z1, p.z);
  }
  return { x0: x0 - margin, z0: z0 - margin, x1: x1 + margin, z1: z1 + margin };
}

function overlaps(a: TerrainBounds, b: TerrainBounds): boolean {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.z0 <= b.z1 && a.z1 >= b.z0;
}

/**
 * Prüft, ob nach der Änderung alle bestehenden Anlagen im Bereich `area` noch gültig sind. Eine Anlage zählt nur
 * als „zerstört“, wenn sie vorher gültig war und nachher nicht mehr (eine schon vorher ungültige Anlage blockiert
 * nichts). Gibt den Grund mit Namen der Anlage zurück oder null. `after` wird nur gebraucht, wenn eine Anlage im
 * Bereich liegt, und höchstens einmal erzeugt.
 */
export function findDestroyed(before: Terrain, makeAfter: () => Terrain, world: World, area: TerrainBounds): string | null {
  const zone: TerrainBounds = {
    x0: area.x0 - TERRAFORM_CHECK_MARGIN,
    z0: area.z0 - TERRAFORM_CHECK_MARGIN,
    x1: area.x1 + TERRAFORM_CHECK_MARGIN,
    z1: area.z1 + TERRAFORM_CHECK_MARGIN,
  };
  let after: Terrain | null = null;
  const next = (): Terrain => (after ??= makeAfter());

  for (const lift of world.lifts) {
    const stations = liftStations(lift);
    if (!overlaps(boxOf(stations, 20), zone)) continue;
    const request = { type: lift.type, bottom: lift.bottom, top: lift.top, ...(lift.middle ? { middle: lift.middle } : {}) };
    if (!evaluateLift(before, [], request).ok) continue;
    const quote = evaluateLift(next(), [], request);
    if (!quote.ok) return `Der Lift „${lift.name}“ wäre danach nicht mehr baubar: ${quote.reason ?? 'ungültig'}`;
  }
  for (const piste of world.pistes) {
    if (!overlaps(boxOf(piste.points, piste.width / 2 + 10), zone)) continue;
    // Die gespeicherten Punkte sind schon gerastet: nicht erneut einrasten (sonst wird eine andere Linie geprüft).
    const options = { width: piste.width, pistes: world.pistes.filter((p) => p.id !== piste.id), snap: false };
    if (!evaluatePiste(before, world.lifts, piste.points, options).ok) continue;
    const quote = evaluatePiste(next(), world.lifts, piste.points, options);
    if (!quote.ok) return `Die Piste „${piste.name}“ wäre danach nicht mehr befahrbar: ${quote.reason ?? 'ungültig'}`;
  }
  const spotOk = (t: Terrain, position: Vec2, maxSlope: number): boolean => t.isBuildable(position.x, position.z) && t.slopeAt(position.x, position.z) <= maxSlope;
  for (const hut of world.huts) {
    if (!overlaps(boxOf([hut.position], 20), zone) || !spotOk(before, hut.position, HUT_MAX_SLOPE)) continue;
    if (!spotOk(next(), hut.position, HUT_MAX_SLOPE)) return 'Eine Hütte stünde danach auf zu steilem oder nicht bebaubarem Gelände';
  }
  for (const garage of world.garages) {
    if (!overlaps(boxOf([garage.position], 20), zone) || !spotOk(before, garage.position, GARAGE_MAX_SLOPE)) continue;
    if (!spotOk(next(), garage.position, GARAGE_MAX_SLOPE)) return `Die Garage „${garage.name}“ stünde danach auf zu steilem oder nicht bebaubarem Gelände`;
  }
  // Hotels: Mittelpunkt flach genug (wie beim Bau) und der ganze Grundriss (Mitte und vier Ecken, gedreht) bebaubar.
  for (const hotel of world.hotels ?? []) {
    if (!overlaps(boxOf([hotel.position], 25), zone)) continue;
    const rotation = hotel.rotation ?? 0;
    const spots: Vec2[] = [{ x: 0, z: 0 }, ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ x: (sx * HOTEL_WIDTH) / 2, z: (sz * HOTEL_DEPTH) / 2 })))].map((l) => ({
      x: hotel.position.x + l.x * Math.cos(rotation) + l.z * Math.sin(rotation),
      z: hotel.position.z - l.x * Math.sin(rotation) + l.z * Math.cos(rotation),
    }));
    const hotelOk = (t: Terrain): boolean => spots.every((s) => t.isBuildable(s.x, s.z)) && t.slopeAt(hotel.position.x, hotel.position.z) <= HOTEL_MAX_SLOPE;
    if (!hotelOk(before)) continue;
    if (!hotelOk(next())) return `Das Hotel „${hotel.name}“ stünde danach auf zu steilem oder nicht bebaubarem Gelände`;
  }
  const parking = world.parking;
  if (parking) {
    const spots: Vec2[] = parkingBlocks(parking).flatMap((b) => [
      { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 },
      { x: b.x0, z: b.z0 },
      { x: b.x1, z: b.z0 },
      { x: b.x0, z: b.z1 },
      { x: b.x1, z: b.z1 },
    ]);
    if (overlaps(boxOf(spots, 0), zone)) {
      const okBefore = spots.every((s) => before.isBuildable(s.x, s.z));
      if (okBefore && !spots.every((s) => next().isBuildable(s.x, s.z))) return 'Der Parkplatz stünde danach auf nicht bebaubarem Gelände';
    }
  }
  return null;
}

/** Letztes „Gelände danach“ je Gelände-Objekt: gleiche Revision und gleiche Schicht ergeben dasselbe Ergebnis (`withDeltas` kostet rund 2 MB). */
const afterCache = new WeakMap<Terrain, { revision: number; hash: string; after: Terrain }>();

/** Deterministische Kennung einer Schicht (Anzahl, FNV-1a über Schlüssel und Werte in Einfügereihenfolge). */
function deltasHash(deltas: Readonly<Record<string, number>>): string {
  let h = 0x811c9dc5;
  let count = 0;
  for (const key of Object.keys(deltas)) {
    count++;
    const text = `${key}=${deltas[key]};`;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  return `${count}:${h.toString(16)}`;
}

/** Gelände nach dem Anwenden der Schicht; für dieselbe Revision und Schicht wird das letzte Ergebnis wiederverwendet. */
function terrainAfter(terrain: Terrain, deltas: Readonly<Record<string, number>>, revision: number): Terrain {
  const hash = deltasHash(deltas);
  const hit = afterCache.get(terrain);
  if (hit && hit.revision === revision && hit.hash === hash) return hit.after;
  const after = terrain.withDeltas(deltas, revision);
  afterCache.set(terrain, { revision, hash, after });
  return after;
}

/** Prüft einen Strich vollständig (Berechnung, Anlagen, Kosten) und liefert die Quote für Vorschau und Handler. */
export function evaluateTerraform(terrain: Terrain, state: GameState, request: TerraformRequest): Quote {
  const plan = planTerraform(terrain, state.terrain.deltas, request, state.land);
  if (!plan.ok) return { ok: false, cost: 0, reason: plan.reason };
  const destroyed = findDestroyed(terrain, () => terrainAfter(terrain, plan.deltas, state.terrain.revision + 1), state, plan.bounds);
  if (destroyed !== null) return { ok: false, cost: 0, reason: destroyed };
  const quote: Quote = { ok: true, cost: plan.cost, volume: plan.volume };
  if (plan.skipped > 0) quote.costNote = `${NUMBER_FORMAT.format(plan.skipped)} Zellen im Fels ausgelassen`;
  return quote;
}

/** Schwierigkeit aller Pisten im Bereich nach einer Änderung neu aus dem Gelände berechnen; Anzahl geänderter Pisten. */
export function refreshPisteDifficulties(terrain: Terrain, state: Pick<GameState, 'pistes' | 'nameCounters'>, bounds: TerrainBounds): number {
  let changed = 0;
  for (const piste of state.pistes) {
    if (!overlaps(boxOf(piste.points, piste.width / 2 + 10), bounds)) continue;
    const difficulty = pisteDifficulty(terrain, piste.points);
    if (difficulty !== piste.difficulty) {
      const old = piste.difficulty;
      piste.difficulty = difficulty;
      renameForDifficulty(state, piste, old);
      changed++;
    }
  }
  return changed;
}
