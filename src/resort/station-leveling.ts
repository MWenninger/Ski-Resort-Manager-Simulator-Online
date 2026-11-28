// Ebnen steiler Stationshänge beim Liftbau (Nachbesserung der Stationen): Auf steilen Hängen ragt das Gelände an der
// bergseitigen Hallenstirn durchs Deck, und Stockspitzen bzw. Kabinen tauchen dort ins Gelände. Lifte bleiben überall baubar (`LIFT_MAX_STATION_SLOPE` unverändert); stattdessen legt der Bau das Gelände unter jeder
// betroffenen Station auf eine Ebene durch die Stationsmitte, deren Neigung gerade so flach ist, dass Deck und Fahrzeuge frei
// bleiben, und lässt sie mit einer weichen Böschung ins Gelände auslaufen. Reine Rechnung ohne Three.js und DOM; angewandt wird
// das Ergebnis im Handler `buildLift` (handlers.ts) über die Änderungsschicht (`commitTerrainDeltas`), kostenfrei.
import { LIFT_LINE_SPECS, liftStations } from '../core/geometry';
import { ownsPoint } from '../core/land';
import { accessRoadPoints, parkingBlocks, ROAD_WIDTH } from '../core/parking';
import { closestPointOnPolyline } from '../core/polyline';
import type { GameState, Lift, LiftType, Vec2 } from '../core/state';
import { CABLE_OFFSET, STATION_SPECS } from '../core/station-specs';
import { exitRampLayout, queueZoneBounds, stationFrame, type StationFrame, type StationKind } from '../core/station-layout';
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
import { evaluateLift } from './rules';
import { findDestroyed } from './terraform';

/** Welche Station eines Lifts. */
export type LevelStation = StationKind | 'top';

/**
 * Auslöser (m): Eine Station wird geebnet, wenn das Gelände irgendwo unter der Halle näher als so viel an das Deck heranreicht
 * bzw. unter dem Seil in der Halle näher an die Unterkante der Fahrzeuge. Auf gleichmäßigen Rampen entspricht das den Schwellen
 * 4er 59 %, 6er 54 %, 8er 47 %, Gondel 60 % (`levelTriggerSlope`); flachere Hänge bleiben unberührt. Nicht größer: mit 0,5 m
 * würde schon die Bergstation des 8ers im Test-Resort des Fingerabdrucks (Hang 36 %, Kuppe an der Hallenstirn, 0,39 m Luft) geebnet.
 */
export const LEVEL_TRIGGER_MARGIN = 0.25;
/** Ziel (m): Nach dem Ebnen liegt das Gelände unter der Halle mindestens so weit unter Deck bzw. Fahrzeugen (größer als der Auslöser). */
export const LEVEL_TARGET_MARGIN = 0.75;
/**
 * Stufen der Luft, die `planLiftLeveling` nacheinander versucht, wenn die Böschung sonst zu steil würde: erst das Ziel, dann
 * gerade frei (0 m: Deck und Fahrzeuge berühren das Gelände nicht mehr).
 */
export const LEVEL_TARGET_MARGINS: readonly number[] = [LEVEL_TARGET_MARGIN, 0.25, 0];
/**
 * Um so viel (m) reicht die volle Ebene über Halle, Anstell-Zone bzw. Ausstiegsrampe hinaus: das sichtbare Gelände-Mesh tastet
 * die Höhe nur alle 20 m ab (src/terrain/mesh-grid.ts, `MESH_STEP`); ein Mesh-Punkt neben der Hallenstirn liegt so auf der Ebene
 * oder am flachen Anfang der Böschung. Mehr Rand verbreitert den Einschnitt auf steilen Hängen stark (Abtrag wächst mit dem Weg).
 */
export const LEVEL_FLAT_MARGIN = 10;
/**
 * Breite der Böschung (m), auf der die Ebene kosinusförmig ins Gelände ausläuft: mindestens zwei Mesh-Zellen. Wird das Gelände
 * dort zu steil (Bebaubarkeit, Trassenregel des Lifts), versucht `planLiftLeveling` breitere Böschungen in Schritten von
 * `LEVEL_BERM_STEP` bis `LEVEL_MAX_BERM`.
 */
export const LEVEL_MIN_BERM = 40;
export const LEVEL_MAX_BERM = 120;
export const LEVEL_BERM_STEP = 20;
/** So viel Neigung (Anteil) fügt die Böschung dem Gelände höchstens hinzu; daraus folgt ihre Breite bei tiefem Abtrag. */
export const LEVEL_BERM_EXTRA_SLOPE = 0.25;
/** Mindestabstand (m) des Ebnungsbereichs (inklusive Böschung) zu bestehenden Anlagen; sonst wird diese Station nicht geebnet. */
export const LEVEL_OBSTACLE_MARGIN = 8;
/** Kleinere Änderungen (m) als diese fallen weg (die Schicht rundet ohnehin auf 0,1 m). */
const LEVEL_MIN_CHANGE = 0.05;
/** Abstand der Prüfpunkte unter der Halle (m). */
const SAMPLE_STEP = 2.5;

/**
 * Wie weit das Fahrzeug unter den Sitzpunkt (Sessel: Stockspitzen der sitzenden Figur, src/skiers/figure.ts) bzw. unter den
 * Kabinenboden (Gondel) reicht (m).
 */
export const VEHICLE_DROP: Readonly<Record<LiftType, number>> = { drag: 0, chair4: 0.9, chair6: 0.9, chair8: 0.9, gondola: 0.4 };

/** Prüfpunkt der Station (Stationskoordinaten) mit der Höhe über der Stationsmitte, die das Gelände dort höchstens erreichen darf. */
interface StationSample {
  readonly side: number;
  readonly along: number;
  readonly limit: number;
}

const sampleCache = new Map<LiftType, readonly StationSample[]>();

/**
 * Prüfpunkte einer Station: der Hallengrundriss gegen das Deck, dazu die beiden Seilstränge in der Halle gegen die Unterkante
 * der Fahrzeuge (das Seil läuft in der Halle waagerecht auf Stationsseilhöhe, `liftRidePath`).
 */
function stationSamples(type: LiftType): readonly StationSample[] {
  const cached = sampleCache.get(type);
  if (cached) return cached;
  const spec = STATION_SPECS[type];
  const line = LIFT_LINE_SPECS[type];
  const halfW = spec.width / 2;
  const halfL = spec.length / 2;
  const samples: StationSample[] = [];
  const steps = (half: number): number[] => {
    const n = Math.max(1, Math.ceil((2 * half) / SAMPLE_STEP));
    const out: number[] = [];
    for (let i = 0; i <= n; i++) out.push(-half + (2 * half * i) / n);
    return out;
  };
  for (const side of steps(halfW)) for (const along of steps(halfL)) samples.push({ side, along, limit: spec.deck });
  const vehicle = line.lineHeight - line.riderOffset - VEHICLE_DROP[type];
  for (const side of [-CABLE_OFFSET[type], CABLE_OFFSET[type]]) for (const along of steps(halfL)) samples.push({ side, along, limit: vehicle });
  sampleCache.set(type, samples);
  return samples;
}

/** Hat der Lifttyp eine Halle mit Deck (Seilbahnen)? Der Schlepplift folgt dem Gelände und wird nie geebnet. */
export function levelsStations(type: LiftType): boolean {
  return !LIFT_LINE_SPECS[type].followsTerrain && STATION_SPECS[type].deck > 0;
}

function worldAt(frame: StationFrame, side: number, along: number): Vec2 {
  return { x: frame.center.x + frame.right.x * side + frame.dir.x * along, z: frame.center.z + frame.right.z * side + frame.dir.z * along };
}

/**
 * Schlechtester Abstand des Geländes zu Deck bzw. Fahrzeugen (m): größter Wert von Geländehöhe − Stationsmitte − Grenze über
 * alle Prüfpunkte. Positiv = das Gelände ragt durch; ab −`LEVEL_TRIGGER_MARGIN` wird geebnet.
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

/**
 * Schwelle auf einer gleichmäßigen Rampe in Fahrtrichtung (Anteil): ab diesem Gefälle löst die Ebnung aus. Folgt aus Deck,
 * Fahrzeug-Unterkante und halber Hallenlänge (Messung: Durchstoß 8er ab rund 50 %, 6er 56 %, 4er 63 %, Gondel 62 %).
 */
export function levelTriggerSlope(type: LiftType): number {
  if (!levelsStations(type)) return Infinity;
  let limit = Infinity;
  for (const s of stationSamples(type)) if (s.along > 0) limit = Math.min(limit, (s.limit - LEVEL_TRIGGER_MARGIN) / s.along);
  return limit;
}

/** Rechteck in Stationskoordinaten. */
interface FrameRect {
  readonly side0: number;
  readonly side1: number;
  readonly along0: number;
  readonly along1: number;
}

/** Grundfläche der Station: Halle, dazu die Anstell-Zone (Tal, Mitte) bzw. Podest und Rampe des Ausstiegs (Berg). */
function footprint(type: LiftType, which: LevelStation): FrameRect[] {
  const spec = STATION_SPECS[type];
  const rects: FrameRect[] = [{ side0: -spec.width / 2, side1: spec.width / 2, along0: -spec.length / 2, along1: spec.length / 2 }];
  if (which === 'top') {
    const ramp = exitRampLayout(type);
    if (ramp.hasRamp) rects.push({ side0: ramp.side0, side1: ramp.side1, along0: ramp.opening[0], along1: ramp.rampEndAlong });
  } else {
    rects.push(queueZoneBounds(type, which));
  }
  return rects;
}

function rectDistance(r: FrameRect, side: number, along: number): number {
  const ds = Math.max(r.side0 - side, 0, side - r.side1);
  const da = Math.max(r.along0 - along, 0, along - r.along1);
  return Math.hypot(ds, da);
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
  /** Neigung der Ebene (Betrag, Anteil) und Neigung des Geländes vorher (Ausgleichsebene unter der Halle). */
  readonly planeSlope: number;
  readonly groundSlope: number;
  /** Schlechtester Abstand zu Deck/Fahrzeugen vorher (m, siehe `stationConflict`). */
  readonly conflict: number;
  /** So weit sinkt die Stationsmitte durch den Abtrag (m, ≥ 0). */
  readonly centerDrop: number;
  /** Breite der Böschung (m). */
  readonly berm: number;
  /** Bewegte Erde (m³, Abtrag plus Auftrag) und geänderte Fläche (m²). */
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
  /** Landbesitz: jede Zelle des Bereichs muss dazugehören (sonst wird nicht geebnet). Ohne Angabe keine Prüfung. */
  readonly land?: GameState['land'];
  /** Bestehende Anlagen (`levelObstacles`): berührt der Bereich eine davon, wird nicht geebnet. */
  readonly obstacles?: readonly Obstacle[];
  /** Mindestbreite der Böschung (m); sonst aus der Tiefe am Rand der Ebene. */
  readonly minBerm?: number;
  /** Luft unter Deck und Fahrzeugen nach dem Ebnen (m), Standard `LEVEL_TARGET_MARGIN`; kleiner = flacherer Einschnitt. */
  readonly targetMargin?: number;
}

/**
 * Plant die Ebnung einer Station (ohne etwas zu ändern). Kein Konflikt → `none`. Sonst Ausgleichsebene des Geländes unter der
 * Halle durch die Stationsmitte, in der Neigung so weit verkleinert, dass alle Prüfpunkte `LEVEL_TARGET_MARGIN` Luft haben.
 * Abgetragen wird bis auf die Ebene auf Grundfläche plus `LEVEL_FLAT_MARGIN`, Böschung kosinusförmig; nie aufgefüllt (die
 * Stationsmitte sinkt dadurch um `centerDrop`, meist unter 1 m). Fremdes Land, Fels, Kartenrand oder eine bestehende Anlage im Bereich → `skip`
 * (ganz oder gar nicht: ein abgeschnittener Bereich hinterließe eine Stufe).
 */
export function planStationLeveling(
  terrain: LevelTerrain,
  lift: Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>,
  which: LevelStation,
  guard: LevelGuard = {},
): StationLevelResult {
  if (!levelsStations(lift.type)) return { kind: 'none' };
  const conflict = stationConflict(terrain, lift, which);
  if (conflict <= -LEVEL_TRIGGER_MARGIN) return { kind: 'none' };
  const skip = (reason: string): StationLevelResult => ({ kind: 'skip', which, reason });
  const frame = stationFrame(lift, which);
  const c = frame.center;
  const h0 = terrain.heightAt(c.x, c.z);
  const samples = stationSamples(lift.type);

  // Ausgleichsebene (kleinste Quadrate) über die Hallenpunkte, Gefälle in Stationskoordinaten (je Meter side bzw. along).
  let sss = 0;
  let saa = 0;
  let ssa = 0;
  let ssh = 0;
  let sah = 0;
  let ss = 0;
  let sa = 0;
  let sh = 0;
  let n = 0;
  for (const s of samples) {
    const p = worldAt(frame, s.side, s.along);
    const h = terrain.heightAt(p.x, p.z) - h0;
    sss += s.side * s.side;
    saa += s.along * s.along;
    ssa += s.side * s.along;
    ssh += s.side * h;
    sah += s.along * h;
    ss += s.side;
    sa += s.along;
    sh += h;
    n++;
  }
  // Zentrierte Normalgleichungen (die Punkte liegen symmetrisch, der Achsenabschnitt fällt praktisch weg).
  const cSS = sss - (ss * ss) / n;
  const cAA = saa - (sa * sa) / n;
  const cSA = ssa - (ss * sa) / n;
  const cSH = ssh - (ss * sh) / n;
  const cAH = sah - (sa * sh) / n;
  const det = cSS * cAA - cSA * cSA;
  let gSide = det !== 0 ? (cSH * cAA - cAH * cSA) / det : 0;
  let gAlong = det !== 0 ? (cAH * cSS - cSH * cSA) / det : 0;
  const groundSlope = Math.hypot(gSide, gAlong);
  // Neigung verkleinern, bis jeder Prüfpunkt `LEVEL_TARGET_MARGIN` Luft hat (Richtung bleibt).
  let k = 1;
  for (const s of samples) {
    const rise = gSide * s.side + gAlong * s.along;
    const allowed = s.limit - (guard.targetMargin ?? LEVEL_TARGET_MARGIN);
    if (rise > allowed && rise > 0) k = Math.min(k, Math.max(0, allowed) / rise);
  }
  gSide *= k;
  gAlong *= k;

  const rects = footprint(lift.type, which);
  const toFrame = (x: number, z: number): { side: number; along: number } => {
    const dx = x - c.x;
    const dz = z - c.z;
    return { side: dx * frame.right.x + dz * frame.right.z, along: dx * frame.dir.x + dz * frame.dir.z };
  };
  // Nur Abtrag (talseitig liegt das Gelände ohnehin unter der Ebene; Auffüllen würde auf steilen Hängen hohe Dämme schütten).
  // Dabei sinkt die Stationsmitte, deren Höhe bilinear aus den vier Rasterpunkten um sie folgt, um `drop`; die Ebene geht durch
  // die neue Mitte (Fixpunkt, wenige Schritte), damit Deck und Fahrzeuge zur Ebene passen.
  let drop = 0;
  {
    const fx = (c.x + TERRAIN_MAP_WIDTH / 2) / TERRAIN_GRID_STEP;
    const fz = (c.z + TERRAIN_MAP_DEPTH / 2) / TERRAIN_GRID_STEP;
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const nodes = [
      { ix: i, iz: j, w: (1 - tx) * (1 - tz) },
      { ix: i + 1, iz: j, w: tx * (1 - tz) },
      { ix: i, iz: j + 1, w: (1 - tx) * tz },
      { ix: i + 1, iz: j + 1, w: tx * tz },
    ].map((node) => {
      const f = toFrame(gridX(node.ix), gridZ(node.iz));
      return { w: node.w, h: terrain.heightAt(gridX(node.ix), gridZ(node.iz)), rise: gSide * f.side + gAlong * f.along };
    });
    for (let step = 0; step < 8; step++) {
      let centre = 0;
      for (const node of nodes) centre += node.w * Math.min(node.h, h0 - drop + node.rise);
      drop = h0 - centre;
    }
  }
  const plane = (side: number, along: number): number => h0 - drop + gSide * side + gAlong * along;
  const distance = (side: number, along: number): number => {
    let d = Infinity;
    for (const r of rects) d = Math.min(d, rectDistance(r, side, along));
    return d;
  };
  /** Abtrag am Rand der Ebene in Richtung des Punktes (side, along) im Abstand `d` (> `LEVEL_FLAT_MARGIN`) von der Grundfläche. */
  const edgeDepthAt = (side: number, along: number, d: number): number => {
    let best: FrameRect | null = null;
    let bestD = Infinity;
    for (const r of rects) {
      const rd = rectDistance(r, side, along);
      if (rd < bestD) {
        bestD = rd;
        best = r;
      }
    }
    if (!best) return 0;
    const ns = Math.min(Math.max(side, best.side0), best.side1);
    const na = Math.min(Math.max(along, best.along0), best.along1);
    const t = LEVEL_FLAT_MARGIN / d;
    const qs = ns + (side - ns) * t;
    const qa = na + (along - na) * t;
    const q = worldAt(frame, qs, qa);
    return Math.max(0, terrain.heightAt(q.x, q.z) - plane(qs, qa));
  };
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

  // Böschungsbreite aus der tiefsten Änderung am Rand der vollen Ebene: die Kosinus-Flanke fügt höchstens
  // `LEVEL_BERM_EXTRA_SLOPE` Neigung hinzu (größte Steigung der Flanke = Tiefe · π / (2 · Breite)).
  let edgeDepth = 0;
  {
    const r = cellRange(LEVEL_FLAT_MARGIN);
    for (let ix = r.i0; ix <= r.i1; ix++) {
      for (let iz = r.j0; iz <= r.j1; iz++) {
        const x = gridX(ix);
        const z = gridZ(iz);
        const f = toFrame(x, z);
        if (distance(f.side, f.along) > LEVEL_FLAT_MARGIN) continue;
        edgeDepth = Math.max(edgeDepth, terrain.heightAt(x, z) - plane(f.side, f.along));
      }
    }
  }
  const wanted = (edgeDepth * Math.PI) / (2 * LEVEL_BERM_EXTRA_SLOPE);
  const berm = Math.min(LEVEL_MAX_BERM, Math.max(guard.minBerm ?? 0, LEVEL_MIN_BERM, Math.ceil(wanted / TERRAIN_GRID_STEP) * TERRAIN_GRID_STEP));

  const reach = LEVEL_FLAT_MARGIN + berm;
  const r = cellRange(reach);
  const obstacles = (guard.obstacles ?? []).filter((o) => {
    const b = boxOfPoints(o.points, o.radius + LEVEL_OBSTACLE_MARGIN);
    return b.x0 <= gridX(r.i1) && b.x1 >= gridX(r.i0) && b.z0 <= gridZ(r.j1) && b.z1 >= gridZ(r.j0);
  });
  const changes: Record<string, number> = {};
  let volume = 0;
  let area = 0;
  for (let ix = r.i0; ix <= r.i1; ix++) {
    for (let iz = r.j0; iz <= r.j1; iz++) {
      const x = gridX(ix);
      const z = gridZ(iz);
      const f = toFrame(x, z);
      const d = distance(f.side, f.along);
      if (d >= reach) continue;
      // Bereich (auch Zellen ohne Änderung) prüfen: Karte, Fels, Land, bestehende Anlagen.
      if (!terrain.contains(x, z)) return skip('Kartenrand');
      if (terrain.zoneAt(x, z) === 'highAlpine') return skip('Fels');
      if (guard.land && !ownsPoint(guard.land, x, z)) return skip('fremdes Land');
      for (const o of obstacles) {
        const hit = o.points.length === 1 ? { distance: Math.hypot((o.points[0] as Vec2).x - x, (o.points[0] as Vec2).z - z) } : closestPointOnPolyline(o.points, { x, z });
        if (hit && hit.distance < o.radius + LEVEL_OBSTACLE_MARGIN) return skip('Anlage im Bereich');
      }
      // Nur über der Ebene abtragen: auf der Ebene bis auf sie, in der Böschung die Tiefe am nächsten Rand der Ebene, kosinusförmig
      // auslaufend (nicht die mit dem Weg wachsende Tiefe unter der verlängerten Ebene: auf steiler werdenden Hängen würde der
      // Einschnitt sonst immer tiefer).
      const below = terrain.heightAt(x, z) - plane(f.side, f.along);
      if (below <= 0) continue;
      let cut = below;
      if (d > LEVEL_FLAT_MARGIN) cut = Math.min(below, levelWeight(d, berm) * edgeDepthAt(f.side, f.along, d));
      const change = -cut;
      if (Math.abs(change) < LEVEL_MIN_CHANGE) continue;
      const rounded = roundDelta(change);
      if (rounded === 0) continue;
      changes[cellKey(ix, iz)] = rounded;
      volume += Math.abs(rounded) * TERRAIN_GRID_STEP * TERRAIN_GRID_STEP;
      area += TERRAIN_GRID_STEP * TERRAIN_GRID_STEP;
    }
  }
  if (area === 0) return { kind: 'none' };
  return { kind: 'plan', which, changes, planeSlope: Math.hypot(gSide, gAlong), groundSlope, conflict, centerDrop: drop, berm, volume, area };
}

/** Stationen eines Lifts in fester Reihenfolge. */
export function levelStationsOf(lift: Pick<Lift, 'middle'>): LevelStation[] {
  return lift.middle ? ['bottom', 'middle', 'top'] : ['bottom', 'top'];
}

/** Zustandsteile, die die Ebnungsplanung liest (`GameState` passt; die Bau-Vorschau übergibt nur diese Felder). */
export type LevelWorld = Pick<GameState, 'lifts' | 'pistes' | 'huts' | 'garages' | 'hotels' | 'parking' | 'land' | 'terrain'>;
/** Lift für die Planung: ein gebauter Lift oder die geplante Trasse der Vorschau (die Id zählt nur zum Ausschließen). */
export type LevelLift = Pick<Lift, 'id' | 'type' | 'bottom' | 'top' | 'middle'>;

export interface LiftLevelResult {
  /** Höhenänderungen aller angenommenen Stationen (zu addieren); leer, wenn nichts geebnet wird. */
  readonly changes: Record<string, number>;
  readonly volume: number;
  readonly area: number;
  /** Je Station das Ergebnis (geebnet, übersprungen mit Grund, nicht nötig). */
  readonly stations: readonly StationLevelOutcome[];
}

export interface StationLevelOutcome {
  readonly which: LevelStation;
  /** `leveled`, `none` (nicht nötig) oder der Grund, warum nicht geebnet wird. */
  readonly result: string;
  /** Angenommener Plan und die dafür verwendete Luft (nur bei `leveled`). */
  readonly plan?: StationLevelPlan;
  readonly targetMargin?: number;
}

/**
 * Ebnung aller Stationen eines gerade gebauten Lifts (er steht schon in `state.lifts`). Je Station: planen, dann mit dem
 * Gelände danach prüfen, dass der Lift selbst baubar bleibt, keine bestehende Anlage ungültig wird (`findDestroyed`) und keine
 * vorher bebaubare Stelle unbebaubar wird; sonst diese Station auslassen. Ändert nichts; anwenden mit `commitTerrainDeltas`.
 */
export function planLiftLeveling(terrain: Terrain, state: LevelWorld, lift: LevelLift): LiftLevelResult {
  const empty: LiftLevelResult = { changes: {}, volume: 0, area: 0, stations: [] };
  if (!levelsStations(lift.type)) return empty;
  const obstacles = levelObstacles(state, lift.id);
  const others = { ...state, lifts: state.lifts.filter((l) => l.id !== lift.id) };
  const request = { type: lift.type, bottom: lift.bottom, top: lift.top, ...(lift.middle ? { middle: lift.middle } : {}) };
  let accepted: Record<string, number> = {};
  let volume = 0;
  let area = 0;
  const stations: StationLevelOutcome[] = [];
  for (const which of levelStationsOf(lift)) {
    let minBerm = 0;
    let margin = 0;
    let outcome = 'none';
    let taken: { plan: StationLevelPlan; targetMargin: number } | null = null;
    // Erst die schmalste Böschung, dann breitere, solange nur die Steilheit scheitert; danach mit weniger Luft (flacherer Einschnitt).
    for (;;) {
      const targetMargin = LEVEL_TARGET_MARGINS[margin] ?? LEVEL_TARGET_MARGIN;
      const plan = planStationLeveling(terrain, lift, which, { land: state.land, obstacles, minBerm, targetMargin });
      if (plan.kind === 'none') {
        outcome = 'none';
        break;
      }
      if (plan.kind === 'skip') {
        outcome = plan.reason;
        break;
      }
      // Überschneidet sich der Bereich mit einer schon angenommenen Station desselben Lifts (kurzer Lift), auslassen.
      if (Object.keys(plan.changes).some((key) => key in accepted)) {
        outcome = 'Überschneidung mit der anderen Station';
        break;
      }
      const merged = { ...accepted, ...plan.changes };
      const total = applyDeltas(state.terrain.deltas, merged);
      if (!total.ok) {
        outcome = total.reason;
        break;
      }
      const after = terrain.withDeltas(total.deltas, state.terrain.revision + 1);
      const failure = validate(terrain, after, others, request, plan.changes, deltaBounds(plan.changes));
      if (failure === null) {
        accepted = merged;
        volume += plan.volume;
        area += plan.area;
        outcome = 'leveled';
        taken = { plan, targetMargin };
        break;
      }
      outcome = failure.reason;
      if (!failure.steep) break;
      if (plan.berm < LEVEL_MAX_BERM) {
        minBerm = plan.berm + LEVEL_BERM_STEP;
        continue;
      }
      if (margin + 1 >= LEVEL_TARGET_MARGINS.length) break;
      margin++;
      minBerm = 0;
    }
    stations.push(taken ? { which, result: outcome, plan: taken.plan, targetMargin: taken.targetMargin } : { which, result: outcome });
  }
  return { changes: accepted, volume, area, stations };
}

/** Grund, warum die Ebnung nicht angenommen wird; `steep`: nur zu steil (eine breitere Böschung kann helfen). */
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
  // Der Lift selbst bleibt baubar (u. a. Trassensteigung über die Böschung, Stationsgefälle).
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

/**
 * Umriss der vollen Ebene einer Station (Weltkoordinaten, geschlossener Linienzug): Hallen- und Zonenrechteck in
 * Stationskoordinaten, um `LEVEL_FLAT_MARGIN` erweitert. Die Böschung dahinter ist nicht eingezeichnet. Nur Anzeige.
 */
export function levelOutline(lift: Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>, which: LevelStation): Vec2[] {
  const frame = stationFrame(lift, which);
  let side0 = Infinity;
  let side1 = -Infinity;
  let along0 = Infinity;
  let along1 = -Infinity;
  for (const r of footprint(lift.type, which)) {
    side0 = Math.min(side0, r.side0);
    side1 = Math.max(side1, r.side1);
    along0 = Math.min(along0, r.along0);
    along1 = Math.max(along1, r.along1);
  }
  const m = LEVEL_FLAT_MARGIN;
  const corner = (side: number, along: number): Vec2 => worldAt(frame, side, along);
  const first = corner(side0 - m, along0 - m);
  return [first, corner(side1 + m, along0 - m), corner(side1 + m, along1 + m), corner(side0 - m, along1 + m), first];
}

/** Ergebnis der Bau-Vorschau: welche Stationen der geplanten Trasse geebnet würden, mit Umriss. */
export interface LevelPreview {
  readonly stations: readonly LevelStation[];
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
 * Bau-Vorschau: welche Stationen würde `buildLift` für diese Trasse ebnen (dieselbe Planung wie `planLiftLeveling`, ändert
 * nichts). Billige Vorprüfung zuerst (`stationConflict`, nur Höhenabfragen): ohne Auslöser keine Planung. Ein Eintrag
 * Zwischenspeicher; der Schlüssel enthält Trasse, Geländerevision und die Zahl der Anlagen.
 */
export function previewLiftLeveling(terrain: Terrain, world: LevelWorld, lift: LevelLift): LevelPreview {
  const none: LevelPreview = { stations: [], outlines: [] };
  if (!levelsStations(lift.type)) return none;
  if (levelStationsOf(lift).every((which) => stationConflict(terrain, lift, which) <= -LEVEL_TRIGGER_MARGIN)) return none;
  const key = previewKey(world, lift);
  if (previewCache && previewCache.key === key && previewCache.terrain === terrain) return previewCache.result;
  const plan = planLiftLeveling(terrain, world, lift);
  const leveled = plan.stations.filter((s) => s.result === 'leveled').map((s) => s.which);
  const result: LevelPreview = leveled.length === 0 ? none : { stations: leveled, outlines: leveled.map((which) => levelOutline(lift, which)) };
  previewCache = { key, terrain, result };
  return result;
}
