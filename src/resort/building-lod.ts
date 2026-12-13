// Detailstufe der Gebäude (reine Entscheidung): nah = volles Modell, fern = Kasten mit Dach. Reichweite je Grafikstufe
// `buildingNearRange` (src/app/settings.ts). Der Abstand wird von der Hüllkugel des Gebäudes gerechnet (Mittelpunkt minus
// Radius), damit lange Hotels nicht zu früh vereinfacht werden. Kein Three.js, kein DOM.

export type BuildingDetail = 'near' | 'far';

/** Ein nahes Gebäude bleibt bis `nearRange · BUILDING_DETAIL_HYSTERESIS` nah (kein Flackern an der Grenze). */
export const BUILDING_DETAIL_HYSTERESIS = 1.1;

/** Hüllkugel-Radius eines Gebäudes mit Grundriss `width` × `depth` und Höhe `height` (m): halbe Raumdiagonale. */
export function buildingRadius(width: number, depth: number, height: number): number {
  return Math.hypot(width, depth, height) / 2;
}

/** Abstand von `point` zur Hüllkugel um `center` mit `radius` (0 im Inneren). */
export function distanceToSphere(point: { x: number; y: number; z: number }, center: { x: number; y: number; z: number }, radius: number): number {
  return Math.max(0, Math.hypot(point.x - center.x, point.y - center.y, point.z - center.z) - radius);
}

/** Stufe nach Abstand; mit Hysterese gegenüber der vorigen Stufe. */
export function buildingDetailFor(distance: number, nearRange: number, previous: BuildingDetail): BuildingDetail {
  const limit = previous === 'near' ? nearRange * BUILDING_DETAIL_HYSTERESIS : nearRange;
  return distance < limit ? 'near' : 'far';
}
