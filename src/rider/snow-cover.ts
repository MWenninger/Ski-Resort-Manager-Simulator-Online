// Wo liegt Schnee, in den Spur und Staub gehören (rein, nur `core`; Paket W3d)? Nicht auf Fels und nicht auf Straße/Parkplatz.
// Fels meldet die Physik (`RiderState.rock`); die Anfahrtsstraße und die Parkfläche kennt nur der Spielzustand (`core/parking.ts`).
import { accessRoadPoints, distanceToRect, parkingBlocks, ROAD_WIDTH, type ParkingRect } from '../core/parking';
import { closestPointOnPolyline } from '../core/polyline';
import type { GameState, Vec2 } from '../core/state';
import type { RiderState } from './physics';

/** Zugabe (m) um Straße und Parkfläche, damit die Spur nicht am Asphaltrand anfängt. */
export const ROAD_MARGIN = 0.5;

/** Liegt (x, z) auf Straße oder Parkplatz? */
export type RoadMask = (x: number, z: number) => boolean;

/**
 * Maske aus dem (sich ändernden) Parkplatz des Spielzustands; Straßenlinie und Fläche werden nur bei neuem Parkplatz oder neuer
 * Größe neu berechnet. Ohne Parkplatz ist nichts Straße.
 */
export function createRoadMask(getParking: () => GameState['parking'] | undefined): RoadMask {
  let cachedFor: GameState['parking'] | undefined;
  let cachedCapacity = -1;
  let road: Vec2[] = [];
  let blocks: ParkingRect[] = [];
  const point: Vec2 = { x: 0, z: 0 };
  return (x, z) => {
    const parking = getParking();
    if (!parking) return false;
    if (parking !== cachedFor || parking.capacity !== cachedCapacity) {
      cachedFor = parking;
      cachedCapacity = parking.capacity;
      road = accessRoadPoints(parking);
      blocks = parkingBlocks(parking);
    }
    point.x = x;
    point.z = z;
    for (const block of blocks) if (distanceToRect(block, point) <= ROAD_MARGIN) return true;
    const hit = closestPointOnPolyline(road, point);
    return hit !== null && hit.distance <= ROAD_WIDTH / 2 + ROAD_MARGIN;
  };
}

/** Steht der Fahrer am Boden auf Schnee (Piste oder Tiefschnee), also nicht in der Luft, auf Fels oder Straße? */
export function onSnow(state: RiderState, road: RoadMask | null): boolean {
  return state.grounded && !state.rock && !(road !== null && road(state.x, state.z));
}
