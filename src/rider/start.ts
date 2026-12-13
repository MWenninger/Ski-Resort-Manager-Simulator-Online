// Startpunkt des Fahrmodus (rein): nächste Talstation eines Zubringers (außerhalb der Anstell-Zone, auf einer Piste oder talwärts
// hinter der Zone), sonst der Parkplatz bzw. Ankunftsort.
import { CONNECTION_RADIUS } from '../core/connect';
import { pointAlongPolyline, polylineLength } from '../core/polyline';
import { queueZoneBounds } from '../core/queue-zone';
import { stationFrame, type StationFrame } from '../core/station-frame';
import { STATION_SPECS, techRoomRect } from '../core/station-specs';
import type { GameState, Lift, LiftType, Piste, Vec2 } from '../core/state';

/** Abstand (m) vom Hallenende nach vorn (talwärts) für die Einstiegszone (`lift-ride.ts`: sie reicht `STATION_FRONT_CLEARANCE + 7` m vor die Hallenstirn). */
export const STATION_FRONT_CLEARANCE = 5;

/** Abstand (m) des Startpunkts zur Anstell-Zone, zur Halle und zum Technikraum der Talstation (W2b: der Start lag in der Zone). */
export const START_ZONE_MARGIN = 3;
/** Schrittweite (m) und größte Strecke (m) der Suche entlang der Piste bergauf vom Pistenende. */
const START_SEARCH_STEP = 2;
const START_SEARCH_MAX = 120;

/**
 * Abstand vor der Talstation (Hallenmitte) talwärts auf der Liftachse (m), bei dem man hinter Halle und Anstell-Zone steht: Ende
 * des Sperrbereichs plus `START_ZONE_MARGIN`, mindestens halbe Hallenlänge plus `STATION_FRONT_CLEARANCE` plus `START_ZONE_MARGIN` (inzwischen liegt
 * die Zone als Reihe neben der Halle, nicht mehr dahinter). Start ohne Piste und Absetzpunkt der Sprungziele (`stations.ts`) nehmen ihn.
 */
export function startOffset(type: LiftType): number {
  return Math.max(-stationKeepOut(type, START_ZONE_MARGIN).along0, STATION_SPECS[type].length / 2 + STATION_FRONT_CLEARANCE + START_ZONE_MARGIN);
}

export interface StartPoint {
  readonly x: number;
  readonly z: number;
  /** Blickrichtung als Winkel in der x-z-Ebene (0 = +x, π/2 = +z); Talrichtung. */
  readonly heading: number;
}

/**
 * Umriss (Stationskoordinaten) um die Talstation, den der Start meiden muss: Halle, Anstell-Zone (Gassen, Treppe, Podeste) und
 * Technikraum, um `margin` erweitert. Ein Rechteck, also etwas großzügiger als die Teile selbst.
 */
function stationKeepOut(type: LiftType, margin: number): { side0: number; side1: number; along0: number; along1: number } {
  const spec = STATION_SPECS[type];
  const zone = queueZoneBounds(type, 'bottom');
  const room = techRoomRect(type);
  return {
    side0: Math.min(-spec.width / 2, zone.side0) - margin,
    side1: Math.max(spec.width / 2, zone.side1, room?.side1 ?? 0) + margin,
    along0: Math.min(-spec.length / 2, zone.along0) - margin,
    along1: Math.max(spec.length / 2, zone.along1, room?.along1 ?? 0) + margin,
  };
}

/** Liegt der Punkt im Sperrbereich um die Talstation (siehe `stationKeepOut`)? */
function inKeepOut(frame: StationFrame, type: LiftType, point: Vec2, margin: number): boolean {
  const dx = point.x - frame.center.x;
  const dz = point.z - frame.center.z;
  const side = dx * frame.right.x + dz * frame.right.z;
  const along = dx * frame.dir.x + dz * frame.dir.z;
  const b = stationKeepOut(type, margin);
  return side >= b.side0 && side <= b.side1 && along >= b.along0 && along <= b.along1;
}

function idNumber(id: string): number {
  const match = /(\d+)$/.exec(id);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

/**
 * Startpunkt an der Talstation `lift`: Endet eine Piste höchstens `CONNECTION_RADIUS` von ihr (die dem Lift nächste, bei Gleichstand
 * die mit der kleineren Nummer), steht der Fahrer auf dieser Piste, so weit bergauf vom Ende, bis er `START_ZONE_MARGIN` Meter außerhalb
 * von Anstell-Zone, Halle und Technikraum steht; Blick in Richtung der Piste. Sonst steht er talwärts hinter der Zone auf der Liftachse
 * (ebenfalls mit dem Abstand), Blick bergab (von der Bergstation zur Talstation).
 */
function stationStart(lift: Lift, pistes: readonly Piste[]): StartPoint {
  const frame = stationFrame(lift, 'bottom');
  let best: { piste: Piste; gap: number } | null = null;
  for (const piste of pistes) {
    const end = piste.points[piste.points.length - 1];
    if (!end || piste.points.length < 2) continue;
    const gap = Math.hypot(end.x - lift.bottom.x, end.z - lift.bottom.z);
    if (gap > CONNECTION_RADIUS) continue;
    if (!best || gap < best.gap || (gap === best.gap && idNumber(piste.id) < idNumber(best.piste.id))) best = { piste, gap };
  }
  if (best) {
    const length = polylineLength(best.piste.points);
    for (let back = 0; back <= Math.min(length, START_SEARCH_MAX); back += START_SEARCH_STEP) {
      const { point, direction } = pointAlongPolyline(best.piste.points, length - back);
      if (!inKeepOut(frame, lift.type, point, START_ZONE_MARGIN)) return { x: point.x, z: point.z, heading: Math.atan2(direction.z, direction.x) };
    }
  }
  // Ohne passende Piste: talwärts hinter der Zone auf der Liftachse (die Zone liegt hinter der Halle, `along` negativ).
  const behind = startOffset(lift.type);
  return { x: frame.center.x - frame.dir.x * behind, z: frame.center.z - frame.dir.z * behind, heading: Math.atan2(-frame.dir.z, -frame.dir.x) };
}

/**
 * Startpunkt: die Talstation des Zubringers, der dem Ankunftsort am nächsten liegt, mit Blick bergab, außerhalb der Anstell-Zone und
 * auf einer Fahrfläche (`stationStart`); ohne Zubringer der Ankunftsort mit Blick in Talrichtung +z.
 */
export function pickStart(state: GameState, arrival: Vec2): StartPoint {
  const origin = state.parking?.position ?? arrival;
  let best: { lift: Lift; dist: number } | null = null;
  for (const lift of state.lifts) {
    if (!lift.feeder) continue;
    const length = Math.hypot(lift.bottom.x - lift.top.x, lift.bottom.z - lift.top.z);
    if (length < 1e-6) continue;
    const dist = Math.hypot(lift.bottom.x - origin.x, lift.bottom.z - origin.z);
    if (best && dist >= best.dist) continue;
    best = { lift, dist };
  }
  if (best) return stationStart(best.lift, state.pistes);
  return { x: origin.x, z: origin.z, heading: Math.PI / 2 };
}
