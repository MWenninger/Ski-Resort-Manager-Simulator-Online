// Herrichtung des Geländes unter Seilbahnstationen (Vorgänger: Ebnen steiler Stationshänge,
// Rest 3 aus Phase Q): Jede Station eines Sessellifts bzw. einer Gondel steht auf einer waagerechten, ebenen Fläche unter Halle,
// Anstell-Zone (Tal-, Mittelstation) bzw. Ausstiegsrampe (Berg- und Mittelstation), so dass das Deck nur `STATION_DECK_RISE` über
// dem Schnee liegt und Ein- bzw. Ausgang auf Geländehöhe. Im Flachen genügt eine kleine Angleichung; am Hang entsteht bergseitig
// ein Einschnitt und talseitig eine kleine Aufschüttung (höchstens `STATION_MAX_FILL`), beide mit weicher Kosinus-Böschung ins
// Gelände. Reine Rechnung ohne Three.js und DOM; angewandt wird das Ergebnis im Handler `buildLift` (handlers.ts) über die
// Änderungsschicht (`commitTerrainDeltas`), kostenfrei; Rückgängig (undo.ts) nimmt sie wieder zurück.
import { LIFT_LINE_SPECS, liftStations } from '../core/geometry';
import { ownsPoint } from '../core/land';
import { accessRoadPoints, parkingBlocks, ROAD_WIDTH } from '../core/parking';
import { closestPointOnPolyline } from '../core/polyline';
import type { GameState, Lift, LiftType, Vec2 } from '../core/state';
import { CABLE_OFFSET, STATION_SPECS } from '../core/station-specs';
import { exitRampLayout, queueAccessBounds, stationFrame, type StationFrame, type StationKind } from '../core/station-layout';
import type { Terrain } from '../core/terrain';
import {
  TERRAIN_GRID_NX,
  TERRAIN_GRID_NZ,
  TERRAIN_GRID_STEP,
  TERRAIN_MAP_DEPTH,
  TERRAIN_MAP_WIDTH,
  applyDeltas,
  cellKey,
  deltaBounds,
  roundDelta,
  type TerrainBounds,
} from '../core/terrain-edits';
import { STATION_MAX_CUT, STATION_MAX_FILL, evaluateLift } from './rules';
import { findDestroyed } from './terraform';

/** Welche Station eines Lifts. */
export type LevelStation = StationKind | 'top';

/**
 * Um so viel (m) reicht die volle Ebene über die Halle hinaus: das sichtbare Gelände-Mesh tastet die Höhe nur alle 20 m ab
 * (src/terrain/mesh-grid.ts, `MESH_STEP`); die Eckpunkte jeder Mesh-Zelle, die die Halle berührt, liegen so auf der Ebene.
 */
export const LEVEL_FLAT_MARGIN = 20;
/**
 * Rand der vollen Ebene an der Halle der Bergstation (m): kleiner als `LEVEL_FLAT_MARGIN`, damit oben nicht so viel Fläche
 * geebnet wird. Nicht kleiner: Bei 10 m wiche das grobe 20-m-Mesh unter den Hallenecken bis 2,2 m von der
 * Ebene ab, bei 14 m höchstens 0,6 m (am 60-%-Hang; meist unter 0,1 m).
 */
export const LEVEL_TOP_FLAT_MARGIN = 14;
/**
 * Um so viel (m) reicht die volle Ebene über Anstell-Zone und Ausstiegsrampe hinaus: ein Rasterschritt der Änderungsschicht, so
 * dass die (bilinear gelesene) Höhe auf der ganzen Zone eben ist. Kleiner als an der Halle, damit die Aufschüttung klein bleibt.
 */
export const LEVEL_ZONE_MARGIN = TERRAIN_GRID_STEP;
/**
 * Breite der Böschung (m), auf der die Ebene kosinusförmig ins Gelände ausläuft: mindestens zwei Mesh-Zellen. Wird das Gelände
 * dort zu steil (Bebaubarkeit, Trassenregel des Lifts), versucht `planLiftLeveling` breitere Böschungen in Schritten von
 * `LEVEL_BERM_STEP` bis `LEVEL_MAX_BERM`.
 */
export const LEVEL_MIN_BERM = 40;
export const LEVEL_MAX_BERM = 160;
export const LEVEL_BERM_STEP = 20;
/** So viel Neigung (Anteil) fügt die Böschung dem Gelände höchstens hinzu; daraus folgt ihre Breite bei tiefem Schnitt bzw. Auftrag. */
export const LEVEL_BERM_EXTRA_SLOPE = 0.25;
/** Mindestabstand (m) des Herrichtungsbereichs (inklusive Böschung) zu bestehenden Anlagen; sonst wird diese Station nicht hergerichtet. */
export const LEVEL_OBSTACLE_MARGIN = 8;
/** Ab dieser größten Höhenänderung (m) nennt die Bau-Vorschau die Herrichtung (kleinere Angleichungen im Flachen verschweigt sie). */
export const LEVEL_NOTE_MIN_CHANGE = 0.5;
/** Kleinere Änderungen (m) als diese fallen weg (die Schicht rundet ohnehin auf 0,1 m). */
const LEVEL_MIN_CHANGE = 0.05;
/** Abstand der Prüfpunkte unter der Halle (m). */
const SAMPLE_STEP = 1;

/**
 * Wie weit das Fahrzeug unter den Sitzpunkt (Sessel: Skispitzen der sitzenden Figur, rund 0,37 m, src/skiers/figure.ts) bzw.
 * unter den Kabinenboden (Gondel) reicht (m); der Messlauf station-rests liest diesen Wert.
 */
export const VEHICLE_DROP: Readonly<Record<LiftType, number>> = { drag: 0, chair4: 0.4, chair6: 0.4, chair8: 0.4, gondola: 0.3 };

/** Prüfpunkt der Station (Stationskoordinaten) mit der Höhe über der Stationsmitte, die das Gelände dort höchstens erreichen darf. */
interface StationSample {
  readonly side: number;
  readonly along: number;
  readonly limit: number;
}

const sampleCache = new Map<LiftType, readonly StationSample[]>();

function steps(half: number): number[] {
  const n = Math.max(1, Math.ceil((2 * half) / SAMPLE_STEP));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) out.push(-half + (2 * half * i) / n);
  return out;
}

/**
 * Prüfpunkte einer Station: der Hallengrundriss gegen das Deck, dazu die beiden Seilstränge in der Halle gegen die Unterkante
 * der Fahrzeuge (das Seil läuft in der Halle waagerecht auf Stationsseilhöhe `stationHeight`, `liftRidePath`).
 */
function stationSamples(type: LiftType): readonly StationSample[] {
  const cached = sampleCache.get(type);
  if (cached) return cached;
  const spec = STATION_SPECS[type];
  const line = LIFT_LINE_SPECS[type];
  const halfW = spec.width / 2;
  const halfL = spec.length / 2;
  const samples: StationSample[] = [];
  for (const side of steps(halfW)) for (const along of steps(halfL)) samples.push({ side, along, limit: spec.deck });
  const vehicle = line.stationHeight - line.riderOffset - VEHICLE_DROP[type];
  for (const side of [-CABLE_OFFSET[type], CABLE_OFFSET[type]]) for (const along of steps(halfL)) samples.push({ side, along, limit: vehicle });
  sampleCache.set(type, samples);
  return samples;
}

/** Hat der Lifttyp eine Halle mit Deck (Seilbahnen)? Der Schlepplift folgt dem Gelände und wird nie hergerichtet. */
export function levelsStations(type: LiftType): boolean {
  return !LIFT_LINE_SPECS[type].followsTerrain && STATION_SPECS[type].deck > 0;
}

function worldAt(frame: StationFrame, side: number, along: number): Vec2 {
  return { x: frame.center.x + frame.right.x * side + frame.dir.x * along, z: frame.center.z + frame.right.z * side + frame.dir.z * along };
}

/**
 * Schlechtester Abstand des Geländes zu Deck bzw. Fahrzeugen (m): größter Wert von Geländehöhe − Stationsmitte − Grenze über
 * alle Prüfpunkte. Positiv = das Gelände ragt durch. Nach der Herrichtung liegt die Halle eben: −min(Deck, Fahrzeug-Unterkante).
 */
export function stationConflict(terrain: Pick<Terrain, 'heightAt'>, lift: Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>, which: LevelStation): number {
  const frame = stationFrame(lift, which);
  const h0 = terrain.heightAt(frame.center.x, frame.center.z);
  let worst = -Infinity;
  for (const s of stationSamples(lift.type)) {
    const p = worldAt(frame, s.side, s.along);
    worst = Math.max(worst, terrain.heightAt(p.x, p.z) - h0 - s.limit);
  }
  return worst;
}

/** Rechteck in Stationskoordinaten mit der Breite der vollen Ebene um es herum. */
interface FrameRect {
  readonly side0: number;
  readonly side1: number;
  readonly along0: number;
  readonly along1: number;
  readonly margin: number;
}

/**
 * Grundfläche der Station: Halle (Rand `LEVEL_FLAT_MARGIN`, an der Bergstation `LEVEL_TOP_FLAT_MARGIN`), dazu Podest und Rampe des Zugangs (Tal, Mitte) bzw. des Ausstiegs
 * (Berg, Mitte; Rand `LEVEL_ZONE_MARGIN`). Maße aus `core/queue-zone.ts` und `core/exit-ramp.ts`.
 */
function footprint(type: LiftType, which: LevelStation): FrameRect[] {
  const spec = STATION_SPECS[type];
  const hallMargin = which === 'top' ? LEVEL_TOP_FLAT_MARGIN : LEVEL_FLAT_MARGIN;
  const rects: FrameRect[] = [{ side0: -spec.width / 2, side1: spec.width / 2, along0: -spec.length / 2, along1: spec.length / 2, margin: hallMargin }];
  if (which !== 'bottom') {
    const ramp = exitRampLayout(type);
    if (ramp.hasRamp) rects.push({ side0: ramp.side0, side1: ramp.side1, along0: ramp.opening[0], along1: ramp.opening[1], margin: LEVEL_ZONE_MARGIN });
  }
  if (which !== 'top') {
    // Nur Podest und Rampe (inzwischen): die Reihe der Wartenden steht auf dem Gelände, ohne Gassen keine ebene Zone mehr.
    const access = queueAccessBounds(type, which);
    if (access) rects.push({ ...access, margin: LEVEL_ZONE_MARGIN });
  }
  return rects;
}

function rectDistance(r: FrameRect, side: number, along: number): number {
  const ds = Math.max(r.side0 - side, 0, side - r.side1);
  const da = Math.max(r.along0 - along, 0, along - r.along1);
  return Math.hypot(ds, da);
}

/** Abstand jenseits der vollen Ebene (m, ≤ 0 = auf der Ebene) und das nächste Rechteck. */
function beyondFlat(rects: readonly FrameRect[], side: number, along: number): { e: number; rect: FrameRect | null } {
  let e = Infinity;
  let rect: FrameRect | null = null;
  for (const r of rects) {
    const d = rectDistance(r, side, along) - r.margin;
    if (d < e) {
      e = d;
      rect = r;
    }
  }
  return { e, rect };
}

/** Gewicht im Abstand `d` von einer Fläche: 1 bis `flat`, dann kosinusförmig über `berm` auf 0. */
export function levelWeight(d: number, berm: number, flat = LEVEL_FLAT_MARGIN): number {
  if (d <= flat) return 1;
  const t = (d - flat) / berm;
  if (t >= 1) return 0;
  return 0.5 * (1 + Math.cos(Math.PI * t));
}

const gridX = (ix: number): number => -TERRAIN_MAP_WIDTH / 2 + ix * TERRAIN_GRID_STEP;
const gridZ = (iz: number): number => -TERRAIN_MAP_DEPTH / 2 + iz * TERRAIN_GRID_STEP;

/** Bestehende Anlagen als Hindernisse: Linienzüge bzw. Punkte mit Radius (m). */
interface Obstacle {
  readonly points: readonly Vec2[];
  readonly radius: number;
}

/** Hindernisse aus dem Zustand; der Lift `exceptLiftId` (der gerade gebaute) zählt nicht. */
export function levelObstacles(
  world: Pick<GameState, 'lifts' | 'pistes' | 'huts' | 'garages' | 'hotels' | 'parking'>,
  exceptLiftId?: string,
): Obstacle[] {
  const out: Obstacle[] = [];
  for (const lift of world.lifts) {
    if (lift.id === exceptLiftId) continue;
    const stations = liftStations(lift);
    out.push({ points: stations, radius: CABLE_OFFSET[lift.type] + 4 });
    for (const s of stations) out.push({ points: [s], radius: Math.max(STATION_SPECS[lift.type].width, STATION_SPECS[lift.type].length) / 2 + 12 });
  }
  for (const piste of world.pistes) out.push({ points: piste.points, radius: piste.width / 2 });
  for (const hut of world.huts) out.push({ points: [hut.position], radius: 15 });
  for (const garage of world.garages) out.push({ points: [garage.position], radius: 15 });
  for (const hotel of world.hotels ?? []) out.push({ points: [hotel.position], radius: 25 });
  const parking = world.parking;
  if (parking) {
    for (const b of parkingBlocks(parking)) out.push({ points: [{ x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 }], radius: Math.hypot(b.x1 - b.x0, b.z1 - b.z0) / 2 });
    out.push({ points: accessRoadPoints(parking), radius: ROAD_WIDTH / 2 });
  }
  return out;
}

function boxOfPoints(points: readonly Vec2[], margin: number): TerrainBounds {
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

export interface StationLevelPlan {
  readonly which: LevelStation;
  /** Höhenänderungen je Rasterzelle (zu addieren, auf 0,1 m gerundet, ohne 0), in fester Reihenfolge (ix, dann iz). */
  readonly changes: Record<string, number>;
  /** Höhe der waagerechten Herrichtungsebene (m) und Neigung des Geländes vorher (Ausgleichsebene unter der Halle, Anteil). */
  readonly height: number;
  readonly groundSlope: number;
  /** Schlechtester Abstand zu Deck/Fahrzeugen vorher (m, siehe `stationConflict`). */
  readonly conflict: number;
  /** So weit sinkt die Stationsmitte durch die Herrichtung (m; negativ: sie steigt). */
  readonly centerDrop: number;
  /** Breite der Böschung (m). */
  readonly berm: number;
  /** Tiefster Einschnitt und höchste Aufschüttung (m, ≥ 0). */
  readonly maxCut: number;
  readonly maxFill: number;
  /** Rasterpunkte der vollen Ebene (für `LevelGuard.protect`). */
  readonly flatKeys: readonly string[];
  /** Abtrag und Auftrag (m³, je ≥ 0), bewegte Erde gesamt (m³) und geänderte Fläche (m²). */
  readonly cutVolume: number;
  readonly fillVolume: number;
  readonly volume: number;
  readonly area: number;
}

export type StationLevelResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'skip'; readonly which: LevelStation; readonly reason: string }
  | ({ readonly kind: 'plan' } & StationLevelPlan);

/** Gelände, das die Planung braucht (`Terrain` passt; eine leichte Variante genügt). */
export type LevelTerrain = Pick<Terrain, 'heightAt' | 'contains' | 'zoneAt'>;

export interface LevelGuard {
  /** Landbesitz: jede Zelle des Bereichs muss dazugehören (sonst wird nicht hergerichtet). Ohne Angabe keine Prüfung. */
  readonly land?: GameState['land'];
  /** Bestehende Anlagen (`levelObstacles`): berührt der Bereich eine davon, wird nicht hergerichtet. */
  readonly obstacles?: readonly Obstacle[];
  /** Mindestbreite der Böschung (m); sonst aus der größten Änderung am Rand der Ebene. */
  readonly minBerm?: number;
  /** Rasterpunkte, die unverändert bleiben (volle Ebene einer schon hergerichteten Station desselben Lifts). */
  readonly protect?: ReadonlySet<string>;
}

/** Grund beim Auslassen: der Hang verlangt einen tieferen Einschnitt als `STATION_MAX_CUT`. */
export const LEVEL_TOO_STEEP_REASON = 'Einschnitt zu tief';

/**
 * Plant die Herrichtung einer Station (ohne etwas zu ändern). Waagerechte Ebene in der mittleren Geländehöhe über die Grundfläche
 * (Halle plus Anstell-Zone bzw. Rampe; Ausgleich zwischen Abtrag und Auftrag, die Halle bleibt etwa auf ihrer Höhe). Verlangt die
 * Ebene mehr Aufschüttung als `STATION_MAX_FILL`, rückt sie tiefer (mehr Einschnitt); verlangt sie dann mehr Einschnitt als
 * `STATION_MAX_CUT` → `skip`. Auf der vollen Ebene (Halle + `LEVEL_FLAT_MARGIN`, Zonen + `LEVEL_ZONE_MARGIN`) wird jeder
 * Rasterpunkt auf die Ebene gesetzt, in der Böschung läuft die Änderung am nächsten Rand der Ebene kosinusförmig aus (Schnitt
 * und Auftrag getrennt, nie über die Ebene hinaus). Fremdes Land, Fels, Kartenrand oder eine bestehende Anlage im Bereich →
 * `skip` (ganz oder gar nicht: ein abgeschnittener Bereich hinterließe eine Stufe). Ganz ebenes Gelände → `none`.
 */
export function planStationLeveling(
  terrain: LevelTerrain,
  lift: Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>,
  which: LevelStation,
  guard: LevelGuard = {},
): StationLevelResult {
  if (!levelsStations(lift.type)) return { kind: 'none' };
  const skip = (reason: string): StationLevelResult => ({ kind: 'skip', which, reason });
  const frame = stationFrame(lift, which);
  const c = frame.center;
  const h0 = terrain.heightAt(c.x, c.z);
  const conflict = stationConflict(terrain, lift, which);
  const rects = footprint(lift.type, which);
  const toFrame = (x: number, z: number): { side: number; along: number } => {
    const dx = x - c.x;
    const dz = z - c.z;
    return { side: dx * frame.right.x + dz * frame.right.z, along: dx * frame.dir.x + dz * frame.dir.z };
  };

  // Neigung des Geländes unter der Halle (nur Bericht): Ausgleichsebene über die Hallenpunkte.
  const groundSlope = hallSlope(terrain, frame, lift.type, h0);

  // Mittlere Geländehöhe über die Grundfläche (Vereinigung der Rechtecke, Raster `SAMPLE_STEP`).
  let sum = 0;
  let count = 0;
  {
    let s0 = Infinity;
    let s1 = -Infinity;
    let a0 = Infinity;
    let a1 = -Infinity;
    for (const r of rects) {
      s0 = Math.min(s0, r.side0);
      s1 = Math.max(s1, r.side1);
      a0 = Math.min(a0, r.along0);
      a1 = Math.max(a1, r.along1);
    }
    for (let side = s0; side <= s1 + 1e-9; side += SAMPLE_STEP) {
      for (let along = a0; along <= a1 + 1e-9; along += SAMPLE_STEP) {
        if (!rects.some((r) => rectDistance(r, side, along) === 0)) continue;
        const p = worldAt(frame, side, along);
        sum += terrain.heightAt(p.x, p.z);
        count++;
      }
    }
  }
  const mean = count > 0 ? sum / count : h0;

  // Reichweite der Grundfläche in Weltkoordinaten (Ecken der Rechtecke).
  const corners: Vec2[] = [];
  for (const r of rects) for (const side of [r.side0, r.side1]) for (const along of [r.along0, r.along1]) corners.push(worldAt(frame, side, along));
  const cellRange = (margin: number): { i0: number; i1: number; j0: number; j1: number } => {
    const box = boxOfPoints(corners, margin);
    return {
      i0: Math.max(0, Math.floor((box.x0 + TERRAIN_MAP_WIDTH / 2) / TERRAIN_GRID_STEP)),
      i1: Math.min(TERRAIN_GRID_NX - 1, Math.ceil((box.x1 + TERRAIN_MAP_WIDTH / 2) / TERRAIN_GRID_STEP)),
      j0: Math.max(0, Math.floor((box.z0 + TERRAIN_MAP_DEPTH / 2) / TERRAIN_GRID_STEP)),
      j1: Math.min(TERRAIN_GRID_NZ - 1, Math.ceil((box.z1 + TERRAIN_MAP_DEPTH / 2) / TERRAIN_GRID_STEP)),
    };
  };

  // Höchster und tiefster Rasterpunkt der vollen Ebene: daraus Höhe der Ebene (Auftrag begrenzt) und Böschungsbreite.
  let lowest = Infinity;
  let highest = -Infinity;
  {
    const r = cellRange(LEVEL_FLAT_MARGIN);
    for (let ix = r.i0; ix <= r.i1; ix++) {
      for (let iz = r.j0; iz <= r.j1; iz++) {
        const x = gridX(ix);
        const z = gridZ(iz);
        const f = toFrame(x, z);
        if (beyondFlat(rects, f.side, f.along).e > 0) continue;
        const h = terrain.heightAt(x, z);
        lowest = Math.min(lowest, h);
        highest = Math.max(highest, h);
      }
    }
  }
  if (lowest === Infinity) return { kind: 'none' };
  const height = Math.min(mean, lowest + STATION_MAX_FILL);
  const flatCut = Math.max(0, highest - height);
  const flatFill = Math.max(0, height - lowest);
  if (flatCut > STATION_MAX_CUT) return skip(LEVEL_TOO_STEEP_REASON);

  // Böschungsbreite aus der größten Änderung am Rand der vollen Ebene: die Kosinus-Flanke fügt höchstens
  // `LEVEL_BERM_EXTRA_SLOPE` Neigung hinzu (größte Steigung der Flanke = Tiefe · π / (2 · Breite)).
  const wanted = (Math.max(flatCut, flatFill) * Math.PI) / (2 * LEVEL_BERM_EXTRA_SLOPE);
  const berm = Math.min(LEVEL_MAX_BERM, Math.max(guard.minBerm ?? 0, LEVEL_MIN_BERM, Math.ceil(wanted / TERRAIN_GRID_STEP) * TERRAIN_GRID_STEP));

  /** Höhe über der Ebene (m, positiv = Schnitt) am Rand der vollen Ebene in Richtung des Punktes (side, along) jenseits davon. */
  const edgeOffset = (rect: FrameRect, side: number, along: number): number => {
    const ns = Math.min(Math.max(side, rect.side0), rect.side1);
    const na = Math.min(Math.max(along, rect.along0), rect.along1);
    const d = Math.hypot(side - ns, along - na);
    if (d <= 0) return 0;
    const t = rect.margin / d;
    const q = worldAt(frame, ns + (side - ns) * t, na + (along - na) * t);
    return terrain.heightAt(q.x, q.z) - height;
  };

  const r = cellRange(LEVEL_FLAT_MARGIN + berm);
  const obstacles = (guard.obstacles ?? []).filter((o) => {
    const b = boxOfPoints(o.points, o.radius + LEVEL_OBSTACLE_MARGIN);
    return b.x0 <= gridX(r.i1) && b.x1 >= gridX(r.i0) && b.z0 <= gridZ(r.j1) && b.z1 >= gridZ(r.j0);
  });
  const changes: Record<string, number> = {};
  const flatKeys: string[] = [];
  let cutVolume = 0;
  let fillVolume = 0;
  let maxCut = 0;
  let maxFill = 0;
  let area = 0;
  const cell = TERRAIN_GRID_STEP * TERRAIN_GRID_STEP;
  for (let ix = r.i0; ix <= r.i1; ix++) {
    for (let iz = r.j0; iz <= r.j1; iz++) {
      const x = gridX(ix);
      const z = gridZ(iz);
      const f = toFrame(x, z);
      const { e, rect } = beyondFlat(rects, f.side, f.along);
      if (e >= berm || !rect) continue;
      // Bereich (auch Zellen ohne Änderung) prüfen: Karte, Fels, Land, bestehende Anlagen.
      if (!terrain.contains(x, z)) return skip('Kartenrand');
      if (terrain.zoneAt(x, z) === 'highAlpine') return skip('Fels');
      if (guard.land && !ownsPoint(guard.land, x, z)) return skip('fremdes Land');
      for (const o of obstacles) {
        const hit = o.points.length === 1 ? { distance: Math.hypot((o.points[0] as Vec2).x - x, (o.points[0] as Vec2).z - z) } : closestPointOnPolyline(o.points, { x, z });
        if (hit && hit.distance < o.radius + LEVEL_OBSTACLE_MARGIN) return skip('Anlage im Bereich');
      }
      // Auf der Ebene bis auf sie; in der Böschung höchstens die Änderung am nächsten Rand der Ebene gleicher Art (Schnitt oder
      // Auftrag), kosinusförmig auslaufend und nie über die Ebene hinaus (auf steiler werdenden Hängen würde der Einschnitt sonst
      // immer tiefer, und talseitig entstünde ein Damm).
      const key = cellKey(ix, iz);
      if (e <= 0) flatKeys.push(key);
      if (guard.protect?.has(key)) continue;
      const above = terrain.heightAt(x, z) - height;
      let change = -above;
      if (e > 0) {
        const w = levelWeight(e, berm, 0);
        const edge = edgeOffset(rect, f.side, f.along);
        // Der Rand liegt zwischen den Rasterpunkten: höchstens so viel wie auf der Ebene selbst (Auftrag bleibt ≤ `STATION_MAX_FILL`).
        change = above > 0 ? -Math.min(above, w * Math.min(flatCut, Math.max(0, edge))) : Math.min(-above, w * Math.min(flatFill, Math.max(0, -edge)));
      }
      if (Math.abs(change) < LEVEL_MIN_CHANGE) continue;
      const rounded = roundDelta(change);
      if (rounded === 0) continue;
      changes[key] = rounded;
      if (rounded < 0) {
        cutVolume -= rounded * cell;
        maxCut = Math.max(maxCut, -rounded);
      } else {
        fillVolume += rounded * cell;
        maxFill = Math.max(maxFill, rounded);
      }
      area += cell;
    }
  }
  if (area === 0) return { kind: 'none' };
  return {
    kind: 'plan',
    which,
    changes,
    height,
    groundSlope,
    conflict,
    centerDrop: h0 - height,
    berm,
    maxCut,
    maxFill,
    flatKeys,
    cutVolume,
    fillVolume,
    volume: cutVolume + fillVolume,
    area,
  };
}

/** Neigung (Anteil) der Ausgleichsebene (kleinste Quadrate) über die Hallenpunkte. */
function hallSlope(terrain: Pick<Terrain, 'heightAt'>, frame: StationFrame, type: LiftType, h0: number): number {
  const spec = STATION_SPECS[type];
  let sss = 0;
  let saa = 0;
  let ssh = 0;
  let sah = 0;
  for (const side of steps(spec.width / 2)) {
    for (const along of steps(spec.length / 2)) {
      const p = worldAt(frame, side, along);
      const h = terrain.heightAt(p.x, p.z) - h0;
      sss += side * side;
      saa += along * along;
      ssh += side * h;
      sah += along * h;
    }
  }
  // Die Punkte liegen symmetrisch um die Mitte: die Normalgleichungen zerfallen.
  return Math.hypot(sss > 0 ? ssh / sss : 0, saa > 0 ? sah / saa : 0);
}

/** Stationen eines Lifts in fester Reihenfolge. */
export function levelStationsOf(lift: Pick<Lift, 'middle'>): LevelStation[] {
  return lift.middle ? ['bottom', 'middle', 'top'] : ['bottom', 'top'];
}

/** Zustandsteile, die die Herrichtungsplanung liest (`GameState` passt; die Bau-Vorschau übergibt nur diese Felder). */
export type LevelWorld = Pick<GameState, 'lifts' | 'pistes' | 'huts' | 'garages' | 'hotels' | 'parking' | 'land' | 'terrain'>;
/** Lift für die Planung: ein gebauter Lift oder die geplante Trasse der Vorschau (die Id zählt nur zum Ausschließen). */
export type LevelLift = Pick<Lift, 'id' | 'type' | 'bottom' | 'top' | 'middle'>;

export interface LiftLevelResult {
  /** Höhenänderungen aller angenommenen Stationen (zu addieren); leer, wenn nichts hergerichtet wird. */
  readonly changes: Record<string, number>;
  readonly volume: number;
  readonly area: number;
  /** Je Station das Ergebnis (hergerichtet, übersprungen mit Grund, nicht nötig). */
  readonly stations: readonly StationLevelOutcome[];
}

export interface StationLevelOutcome {
  readonly which: LevelStation;
  /** `leveled`, `none` (Gelände schon eben) oder der Grund, warum nicht hergerichtet wird. */
  readonly result: string;
  /** Angenommener Plan (nur bei `leveled`). */
  readonly plan?: StationLevelPlan;
}

/**
 * Herrichtung aller Stationen eines gerade gebauten Lifts (er steht schon in `state.lifts`). Je Station: planen, dann mit dem
 * Gelände danach prüfen, dass der Lift selbst baubar bleibt (Trasse, Seil und Bodenfreiheit der Fahrzeuge über
 * `evaluateLift`), keine bestehende Anlage ungültig wird (`findDestroyed`) und keine vorher bebaubare Stelle unbebaubar wird;
 * scheitert nur die Steilheit, mit breiterer Böschung erneut, sonst diese Station auslassen. Überschneiden sich die Bereiche
 * zweier Stationen desselben Lifts (kurzer Lift), plant die spätere auf dem Gelände nach der früheren und lässt deren volle
 * Ebene unberührt. Ändert nichts; anwenden mit `commitTerrainDeltas` (die Änderungen sind zu addieren).
 */
export function planLiftLeveling(terrain: Terrain, state: LevelWorld, lift: LevelLift): LiftLevelResult {
  const empty: LiftLevelResult = { changes: {}, volume: 0, area: 0, stations: [] };
  if (!levelsStations(lift.type)) return empty;
  const obstacles = levelObstacles(state, lift.id);
  const others = { ...state, lifts: state.lifts.filter((l) => l.id !== lift.id) };
  const request = { type: lift.type, bottom: lift.bottom, top: lift.top, ...(lift.middle ? { middle: lift.middle } : {}) };
  let accepted: Record<string, number> = {};
  const protect = new Set<string>();
  let volume = 0;
  let area = 0;
  const stations: StationLevelOutcome[] = [];
  for (const which of levelStationsOf(lift)) {
    // Jede weitere Station wird auf dem Gelände nach den schon angenommenen geplant: ihre Böschung läuft in deren Böschung aus
    // (kurze Lifte, überschneidende Bereiche), deren volle Ebene bleibt unberührt.
    const base = applyDeltas(state.terrain.deltas, accepted);
    if (!base.ok) break;
    const current = Object.keys(accepted).length === 0 ? terrain : terrain.withDeltas(base.deltas, state.terrain.revision + 1);
    let minBerm = 0;
    let outcome = 'none';
    let taken: StationLevelPlan | null = null;
    // Erst die schmalste Böschung, dann breitere, solange nur die Steilheit scheitert.
    for (;;) {
      const plan = planStationLeveling(current, lift, which, { land: state.land, obstacles, minBerm, protect });
      if (plan.kind === 'none') {
        outcome = 'none';
        break;
      }
      if (plan.kind === 'skip') {
        outcome = plan.reason;
        break;
      }
      const merged = applyDeltas(accepted, plan.changes);
      const total = merged.ok ? applyDeltas(state.terrain.deltas, merged.deltas) : merged;
      if (!merged.ok || !total.ok) {
        outcome = total.ok ? 'ungültig' : total.reason;
        break;
      }
      const after = terrain.withDeltas(total.deltas, state.terrain.revision + 1);
      const failure = validate(current, after, others, request, plan.changes, deltaBounds(plan.changes));
      if (failure === null) {
        accepted = merged.deltas;
        for (const key of plan.flatKeys) protect.add(key);
        volume += plan.volume;
        area += plan.area;
        outcome = 'leveled';
        taken = plan;
        break;
      }
      outcome = failure.reason;
      if (!failure.steep || plan.berm >= LEVEL_MAX_BERM) break;
      minBerm = plan.berm + LEVEL_BERM_STEP;
    }
    stations.push(taken ? { which, result: outcome, plan: taken } : { which, result: outcome });
  }
  return { changes: accepted, volume, area, stations };
}

/** Grund, warum die Herrichtung nicht angenommen wird; `steep`: nur zu steil (eine breitere Böschung kann helfen). */
interface Failure {
  readonly reason: string;
  readonly steep: boolean;
}

function validate(
  before: Terrain,
  after: Terrain,
  others: LevelWorld,
  request: Parameters<typeof evaluateLift>[2],
  changes: Readonly<Record<string, number>>,
  bounds: TerrainBounds | null,
): Failure | null {
  if (!bounds) return { reason: 'keine Änderung', steep: false };
  // Der Lift selbst bleibt baubar (u. a. Trassensteigung über die Böschung, Stationsgefälle, Seil und Bodenfreiheit).
  const self = evaluateLift(after, [], request);
  if (!self.ok) return { reason: `Lift wäre danach nicht baubar: ${self.reason ?? 'ungültig'}`, steep: true };
  const destroyed = findDestroyed(before, () => after, others, bounds);
  if (destroyed !== null) return { reason: destroyed, steep: true };
  // Keine vorher bebaubare Stelle darf durch eine steilere Böschung unbebaubar werden: Rasterpunkte und Zellecken-Mitten prüfen.
  const half = TERRAIN_GRID_STEP / 2;
  for (const key of Object.keys(changes)) {
    const comma = key.indexOf(',');
    const x = gridX(Number(key.slice(0, comma)));
    const z = gridZ(Number(key.slice(comma + 1)));
    for (const [px, pz] of [
      [x, z],
      [x + half, z + half],
      [x - half, z - half],
      [x + half, z - half],
      [x - half, z + half],
    ] as const) {
      if (!before.contains(px, pz)) continue;
      if (before.isBuildable(px, pz) && !after.isBuildable(px, pz) && after.slopeAt(px, pz) > before.slopeAt(px, pz)) {
        return { reason: 'Böschung zu steil', steep: true };
      }
    }
  }
  return null;
}

/** Rechteck der vollen Ebene einer Station in Stationskoordinaten (Hülle der Rechtecke samt ihrem Rand). */
function flatHull(type: LiftType, which: LevelStation): { side0: number; side1: number; along0: number; along1: number } {
  let side0 = Infinity;
  let side1 = -Infinity;
  let along0 = Infinity;
  let along1 = -Infinity;
  for (const r of footprint(type, which)) {
    side0 = Math.min(side0, r.side0 - r.margin);
    side1 = Math.max(side1, r.side1 + r.margin);
    along0 = Math.min(along0, r.along0 - r.margin);
    along1 = Math.max(along1, r.along1 + r.margin);
  }
  return { side0, side1, along0, along1 };
}

/**
 * Umriss der Herrichtung einer Station (Weltkoordinaten, geschlossene Linienzüge): die volle Ebene (Hülle von Halle, Anstell-Zone
 * bzw. Rampe samt Rand) und, wenn `berm` angegeben ist, der äußere Rand der Böschung. Nur Anzeige.
 */
export function levelOutline(lift: Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>, which: LevelStation, berm?: number): Vec2[][] {
  const frame = stationFrame(lift, which);
  const hull = flatHull(lift.type, which);
  const rect = (m: number): Vec2[] => {
    const corner = (side: number, along: number): Vec2 => worldAt(frame, side, along);
    const first = corner(hull.side0 - m, hull.along0 - m);
    return [first, corner(hull.side1 + m, hull.along0 - m), corner(hull.side1 + m, hull.along1 + m), corner(hull.side0 - m, hull.along1 + m), first];
  };
  return berm === undefined ? [rect(0)] : [rect(0), rect(berm)];
}

/** Herrichtung einer Station in der Bau-Vorschau: tiefster Einschnitt und höchste Aufschüttung (m). */
export interface LevelPreviewStation {
  readonly which: LevelStation;
  readonly maxCut: number;
  readonly maxFill: number;
}

/** Ergebnis der Bau-Vorschau: welche Stationen der geplanten Trasse spürbar hergerichtet würden, mit Umrissen. */
export interface LevelPreview {
  readonly stations: readonly LevelStation[];
  readonly details: readonly LevelPreviewStation[];
  readonly outlines: readonly (readonly Vec2[])[];
}

interface PreviewCacheEntry {
  readonly key: string;
  readonly terrain: Terrain;
  readonly result: LevelPreview;
}
let previewCache: PreviewCacheEntry | null = null;

function previewKey(world: LevelWorld, lift: LevelLift): string {
  const p = (v: Vec2): string => `${v.x},${v.z}`;
  return [
    lift.type,
    p(lift.bottom),
    p(lift.top),
    lift.middle ? p(lift.middle) : '-',
    world.terrain.revision,
    world.lifts.length,
    world.pistes.length,
    world.huts.length,
    world.garages.length,
    world.hotels?.length ?? 0,
    world.land.blocks.length,
    world.parking ? `${world.parking.capacity}` : '-',
  ].join('|');
}

/**
 * Bau-Vorschau: wie würde `buildLift` die Stationen dieser Trasse herrichten (dieselbe Planung wie `planLiftLeveling`, ändert
 * nichts). Genannt werden nur Stationen mit einer Änderung ab `LEVEL_NOTE_MIN_CHANGE` (im Flachen schweigt die Vorschau). Ein
 * Eintrag Zwischenspeicher; der Schlüssel enthält Trasse, Geländerevision und die Zahl der Anlagen.
 */
export function previewLiftLeveling(terrain: Terrain, world: LevelWorld, lift: LevelLift): LevelPreview {
  const none: LevelPreview = { stations: [], details: [], outlines: [] };
  if (!levelsStations(lift.type)) return none;
  const key = previewKey(world, lift);
  if (previewCache && previewCache.key === key && previewCache.terrain === terrain) return previewCache.result;
  const plan = planLiftLeveling(terrain, world, lift);
  const shown = plan.stations.filter(
    (s): s is StationLevelOutcome & { plan: StationLevelPlan } => s.result === 'leveled' && !!s.plan && Math.max(s.plan.maxCut, s.plan.maxFill) >= LEVEL_NOTE_MIN_CHANGE,
  );
  const result: LevelPreview =
    shown.length === 0
      ? none
      : {
          stations: shown.map((s) => s.which),
          details: shown.map((s) => ({ which: s.which, maxCut: s.plan.maxCut, maxFill: s.plan.maxFill })),
          outlines: shown.flatMap((s) => levelOutline(lift, s.which, s.plan.berm)),
        };
  previewCache = { key, terrain, result };
  return result;
}
