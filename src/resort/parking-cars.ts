// Parkplatz-Autos, reine Teile (kein three.js): Stellplätze, Zellen (ein Parkblock je Zelle) und die Wahl der Detailstufe je
// Zelle nach Kameraabstand. Die Zeichnung steht in `parking-render.ts`.
import {
  PARKING_BLOCK_DEPTH,
  PARKING_BLOCK_WIDTH,
  PARKING_SLOT_DEPTH,
  PARKING_SLOT_WIDTH,
  parkingBlocks,
  type ParkingRect,
} from '../core/parking';
import type { ParkingLot } from '../core/state';

/**
 * Außenmaße eines geparkten Autos (m, Rad bis Rad, Stoßfänger bis Stoßfänger, Dach): Front +z, Breite in x. Das Modell in
 * `parking-render.ts` (`buildCarGeometry`) und der Quader des Fahrmodus (`rider/obstacle-source-render.ts`) lesen diese Maße;
 * der Wächtertest `parking-cars.test.ts` vergleicht sie mit den Grenzen der gebauten Geometrie.
 */
export const CAR_WIDTH = 2.22;
export const CAR_LENGTH = 4.34;
export const CAR_HEIGHT = 1.8;

/** Stellplatz (Mittelpunkt). */
export interface CarSlot {
  readonly x: number;
  readonly z: number;
}

/** Zelle der Autos: ein Parkblock. Die Stellplätze `first … first + count − 1` (Belegungsreihenfolge) gehören dazu. */
export interface CarCell {
  readonly rect: ParkingRect;
  /** Laufende Nummer des ersten Stellplatzes der Zelle. */
  readonly first: number;
  readonly count: number;
  readonly slots: readonly CarSlot[];
}

/** Detailstufe der Autos einer Zelle: volles Modell oder einfacher Quader. */
export type CarDetail = 'near' | 'far';

/** Ab dieser Überschreitung der Reichweite (Faktor) wechselt eine nahe Zelle zurück auf fern: kein Flackern an der Grenze. */
export const CAR_DETAIL_HYSTERESIS = 1.1;

/** Achsenparalleler Quader (Weltmaße in m). */
export interface Box3Like {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly z0: number;
  readonly z1: number;
}

/**
 * Zellen der Parkfläche in der Reihenfolge der Belegung: Block für Block (siehe `parkingBlocks`), je Block Reihe für Reihe,
 * insgesamt `capacity` Stellplätze. Zellen ohne Stellplatz entfallen.
 */
export function carCells(parking: Pick<ParkingLot, 'position' | 'capacity'>): CarCell[] {
  const columns = Math.round(PARKING_BLOCK_WIDTH / PARKING_SLOT_WIDTH);
  const rows = Math.round(PARKING_BLOCK_DEPTH / PARKING_SLOT_DEPTH);
  const cells: CarCell[] = [];
  let first = 0;
  for (const block of parkingBlocks(parking)) {
    const slots: CarSlot[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        if (first + slots.length >= parking.capacity) break;
        slots.push({ x: block.x0 + (c + 0.5) * PARKING_SLOT_WIDTH, z: block.z0 + (r + 0.5) * PARKING_SLOT_DEPTH });
      }
    }
    if (slots.length === 0) break;
    cells.push({ rect: block, first, count: slots.length, slots });
    first += slots.length;
  }
  return cells;
}

/** Alle Stellplätze in der Reihenfolge der Belegung. */
export function parkingSlots(parking: Pick<ParkingLot, 'position' | 'capacity'>): CarSlot[] {
  return carCells(parking).flatMap((cell) => cell.slots);
}

/** Wie viele Autos einer Zelle stehen, wenn insgesamt `shown` Autos parken (die ersten `shown` Stellplätze sind belegt). */
export function visibleInCell(cell: Pick<CarCell, 'first' | 'count'>, shown: number): number {
  return Math.max(0, Math.min(cell.count, shown - cell.first));
}

/** Kürzester Abstand eines Punkts zum Quader (0 im Inneren). */
export function distanceToBox(point: { x: number; y: number; z: number }, box: Box3Like): number {
  const dx = Math.max(box.x0 - point.x, 0, point.x - box.x1);
  const dy = Math.max(box.y0 - point.y, 0, point.y - box.y1);
  const dz = Math.max(box.z0 - point.z, 0, point.z - box.z1);
  return Math.hypot(dx, dy, dz);
}

/** Detailstufe nach Abstand: nah bis `nearRange`; eine nahe Zelle bleibt nah bis `nearRange · CAR_DETAIL_HYSTERESIS`. */
export function carDetailFor(distance: number, nearRange: number, previous: CarDetail): CarDetail {
  const limit = previous === 'near' ? nearRange * CAR_DETAIL_HYSTERESIS : nearRange;
  return distance < limit ? 'near' : 'far';
}
