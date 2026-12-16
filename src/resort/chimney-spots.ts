// Lage der Kamine von Berghütte und Hotel (reine Zahlen, kein Three.js): Modelle (`hut-render.ts`, `hotel-render.ts`) und Rauch
// (`chimney-smoke-render.ts`) lesen dieselben Werte, damit der Rauch genau aus dem Schornstein steigt. Hütten-Koordinaten: Ursprung
// auf dem Gelände in der Mitte des Hauses, Front +z, Höhe über dem Ursprung; Weltpunkt über `chimneyWorld`.
import { HOTEL_DEPTH, HOTEL_FLOOR_HEIGHT, HOTEL_ROOF_RISE, HOTEL_WIDTH } from '../core/hotel';
import { lodgeWidth } from '../core/building-dims';

/** Höhe des Steinerdgeschosses und des Holzobergeschosses der Berghütte (m). */
export const LODGE_STONE_HEIGHT = 2.9;
export const LODGE_LOG_HEIGHT = 2.7;
/** Oberkante der Wände der Berghütte (m). */
export const LODGE_WALL_TOP = LODGE_STONE_HEIGHT + LODGE_LOG_HEIGHT;
/** Lage der Kamine auf der Rückseite des Daches (z, m). */
export const LODGE_CHIMNEY_Z = -1.2;
/** Fuß des Kamins über dem Ursprung (m); der Schaft ist 3,4 m hoch, mit Kappe und Schneehaube bis `fuß + 3,59`. */
export const LODGE_CHIMNEY_BASE = LODGE_WALL_TOP + 1.0;
/** Der Rauch steigt knapp über der Schneehaube aus dem Kamin (m über dem Fuß). */
const LODGE_CHIMNEY_OUTLET = 3.7;

/** Gleichmäßig verteilte Werte von `from` bis `to` (n ≥ 1). */
export function spread(from: number, to: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => (n === 1 ? from : from + ((to - from) * i) / (n - 1)));
}

/** x-Lagen der Kamine einer Berghütte der Stufe `level` (je Stufe einer mehr, ab zwei). */
export function lodgeChimneyXs(width: number, level: number): number[] {
  return spread(-width * 0.32, width * 0.35, level + 1);
}

/** Punkt in Hütten- bzw. Hotel-Koordinaten (m). */
export interface LocalSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Öffnungen der Kamine einer Berghütte der Stufe `level`, aus denen Rauch steigt: jeder zweite Kamin (1, 2, 2 Stück), nicht alle,
 * damit das Dach nicht qualmt wie eine Fabrik.
 */
export function lodgeSmokeSpots(level: number): LocalSpot[] {
  return lodgeChimneyXs(lodgeWidth(level), level)
    .filter((_, i) => i % 2 === 0)
    .map((x) => ({ x, y: LODGE_CHIMNEY_BASE + LODGE_CHIMNEY_OUTLET, z: LODGE_CHIMNEY_Z }));
}

/** Oberkante des Kaminschafts des Hotels mit `floors` Stockwerken (m über dem Ursprung); das Modell baut Kappe und Schnee darüber. */
export function hotelChimneyTop(floors: number): number {
  return floors * HOTEL_FLOOR_HEIGHT + HOTEL_ROOF_RISE * 0.7 + 1.0;
}

/** Lage des Hotel-Kamins (x, z) in Hotel-Koordinaten. */
export const HOTEL_CHIMNEY_X = HOTEL_WIDTH * 0.25;
export const HOTEL_CHIMNEY_Z = -(HOTEL_DEPTH / 2) * 0.3;

/** Öffnung des Hotel-Kamins: knapp über Kappe und Schneehaube (m über dem Ursprung). */
export function hotelSmokeSpot(floors: number): LocalSpot {
  return { x: HOTEL_CHIMNEY_X, y: hotelChimneyTop(floors) + 0.45, z: HOTEL_CHIMNEY_Z };
}

/**
 * Weltpunkt eines Punktes in Gebäude-Koordinaten: Gebäude bei (`origin.x`, `origin.z`), Gelände `groundY` unter dem Ursprung,
 * Drehung `rotation` um die Höhenachse (wie `group.rotation.y` der Darstellung).
 */
export function chimneyWorld(spot: LocalSpot, origin: { readonly x: number; readonly z: number }, groundY: number, rotation: number): LocalSpot {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return { x: origin.x + spot.x * cos + spot.z * sin, y: groundY + spot.y, z: origin.z - spot.x * sin + spot.z * cos };
}
