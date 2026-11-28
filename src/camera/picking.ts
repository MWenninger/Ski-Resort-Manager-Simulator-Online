// Auswahl von Anlagen unter dem Mauszeiger (für das Abreißen). Reine Logik, kein three, kein DOM.
import { liftStations } from '../core/geometry';
import { hutName, liftName, pisteName } from '../core/names';
import { distanceToParking } from '../core/parking';
import type { GameState, Id, LiftType, Vec2 } from '../core/state';

/** So nah (waagerecht, in Metern) muss der Mauspunkt an Lift-Linie oder Pisten-Mittellinie liegen. */
export const PICK_RADIUS = 30;

export interface DemolishTarget {
  id: Id;
  kind: 'lift' | 'piste' | 'hut' | 'garage' | 'hotel' | 'parking';
  /** Anzeigename, z. B. „Sessellift 1“ oder „Rot 2“. */
  name: string;
  /** Waagerechter Abstand des Mauspunkts zur Anlage in Metern. */
  distance: number;
  /** Linienzug der Anlage (Lift: Stationen Tal → ggf. Mitte → Berg, Piste: Mittellinie), für die Hervorhebung. */
  path: Vec2[];
  /** Nur bei Liften: der Typ (für die Hervorhebung entlang der Fahrlinie). */
  liftType?: LiftType;
}

/** Waagerechter Abstand eines Punktes zur Strecke a–b. */
export function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const lengthSquared = abx * abx + abz * abz;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * abx + (point.z - a.z) * abz) / lengthSquared));
  return Math.hypot(point.x - (a.x + abx * t), point.z - (a.z + abz * t));
}

/** Waagerechter Abstand eines Punktes zu einem Linienzug. */
export function distanceToPolyline(point: Vec2, points: readonly Vec2[]): number {
  const first = points[0];
  if (!first) return Infinity;
  if (points.length === 1) return Math.hypot(point.x - first.x, point.z - first.z);
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) best = Math.min(best, distanceToSegment(point, a, b));
  }
  return best;
}

/** Hotel-Auswahl: so viele Meter vom Mittelpunkt zählen noch zum Gebäude (grobe Hälfte der Breite 36 m minus Rand). */
const HOTEL_PICK_MARGIN = 12;

/** Nächste Anlage innerhalb von `radius` Metern (waagerecht), sonst null. */
export function findDemolishTarget(
  state: Pick<GameState, 'lifts' | 'pistes'> & {
    huts?: GameState['huts'];
    garages?: GameState['garages'];
    hotels?: GameState['hotels'];
    parking?: GameState['parking'];
  },
  point: Vec2,
  radius: number = PICK_RADIUS,
  /** Info-Werkzeug: auch den Parkplatz und die Start-Hotels (nicht abreißbar) wählbar machen. */
  forInfo = false,
): DemolishTarget | null {
  let best: DemolishTarget | null = null;
  for (const lift of state.lifts) {
    const path = liftStations(lift);
    const distance = distanceToPolyline(point, path);
    if (distance <= radius && (!best || distance < best.distance)) {
      best = { id: lift.id, kind: 'lift', name: liftName(lift), distance, path, liftType: lift.type };
    }
  }
  for (const piste of state.pistes) {
    const distance = distanceToPolyline(point, piste.points);
    if (distance <= radius && (!best || distance < best.distance)) {
      best = {
        id: piste.id,
        kind: 'piste',
        name: pisteName(piste),
        distance,
        path: piste.points,
      };
    }
  }
  for (const hut of state.huts ?? []) {
    const distance = Math.hypot(point.x - hut.position.x, point.z - hut.position.z);
    if (distance <= radius && (!best || distance < best.distance)) {
      best = { id: hut.id, kind: 'hut', name: hutName(hut), distance, path: [hut.position] };
    }
  }
  for (const garage of state.garages ?? []) {
    const distance = Math.hypot(point.x - garage.position.x, point.z - garage.position.z);
    if (distance <= radius && (!best || distance < best.distance)) {
      best = { id: garage.id, kind: 'garage', name: garage.name, distance, path: [garage.position] };
    }
  }
  for (const hotel of state.hotels ?? []) {
    if (hotel.starter && !forInfo) continue;
    // Das Hotel ist groß (`HOTEL_WIDTH` × `HOTEL_DEPTH`): gewählt wird auch am Rand des Grundrisses.
    const distance = Math.max(0, Math.hypot(point.x - hotel.position.x, point.z - hotel.position.z) - HOTEL_PICK_MARGIN);
    if (distance <= radius && (!best || distance < best.distance)) {
      best = { id: hotel.id, kind: 'hotel', name: hotel.name, distance, path: [hotel.position] };
    }
  }
  const parking = state.parking;
  if (forInfo && parking) {
    const distance = distanceToParking(parking, point);
    if (distance <= radius && (!best || distance <= best.distance)) {
      best = { id: 'parking', kind: 'parking', name: 'Parkplatz', distance, path: [parking.position] };
    }
  }
  return best;
}
