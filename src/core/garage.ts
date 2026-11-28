// Garage und Raupen: gemeinsame Werte für Regeln (src/resort/garage.ts), Wirtschaft und Oberfläche.
// Reine Konstanten und Funktionen, kein Three.js, kein DOM. Startwerte fürs Balancing.
import { closestPointOnPolyline } from './polyline';
import type { Garage, Piste } from './state';

/** Baupreis einer Garage in Euro. */
export const GARAGE_COST = 150_000;
/** Kaufpreis einer Raupe in Euro. */
export const CAT_COST = 120_000;
/** Beim Verkauf (und beim Abriss der Garage) gibt es diesen Anteil des Kaufpreises zurück. */
export const CAT_SELL_RATE = 0.5;
/** Plätze für Raupen je Garage. */
export const GARAGE_CAPACITY = 4;
/** Betriebskosten einer Garage je Skitag in Euro (gebucht beim Tagesabschluss). */
export const GARAGE_COST_PER_DAY = 1_500;
/** Betriebskosten einer Raupe je Skitag/Nacht in Euro. */
export const CAT_COST_PER_DAY = 3_000;
/** Leistung je Raupe und Nacht in Pistenmetern (Länge × Breite / Referenzbreite, siehe src/core/grooming.ts). */
export const CAT_METERS_PER_NIGHT = 4_500;

/** Erlös beim Verkauf einer Raupe. */
export function catSellValue(): number {
  return Math.round(CAT_COST * CAT_SELL_RATE);
}

/** Alle Raupen aller Garagen. */
export function totalCats(garages: readonly Pick<Garage, 'cats'>[]): number {
  return garages.reduce((sum, garage) => sum + garage.cats, 0);
}

/** Betriebskosten für einen Tag (Garagen und Raupen); ohne Garage 0. */
export function garageDailyCost(garages: readonly Pick<Garage, 'cats'>[]): number {
  return garages.length * GARAGE_COST_PER_DAY + totalCats(garages) * CAT_COST_PER_DAY;
}

// ---- Arbeitsradius ----
/** Radius einer Garage mit voller Besetzung (4 Raupen) in Metern: 500 m, bei 6 km Kartenbreite (Grundkarte 4 km). */
export const GARAGE_RADIUS_FULL = 500;
/** Anteil des vollen Radius mit einer Raupe. */
export const GARAGE_RADIUS_FIRST_SHARE = 0.55;
/** Zuwachs des Radius (Anteil des vollen Radius) mit jeder weiteren Raupe. */
export const GARAGE_RADIUS_STEP_SHARE = 0.15;

/** Anteil des vollen Radius: 0 ohne Raupe, mit einer 55 %, je weiterer Raupe +15 %, höchstens 100 %. */
export function garageRadiusShare(cats: number): number {
  if (cats <= 0) return 0;
  return Math.min(1, GARAGE_RADIUS_FIRST_SHARE + GARAGE_RADIUS_STEP_SHARE * (cats - 1));
}

/** Arbeitsradius einer Garage mit `cats` Raupen in Metern. */
export function garageRadius(cats: number): number {
  return GARAGE_RADIUS_FULL * garageRadiusShare(cats);
}

/**
 * Liegt die Piste im Arbeitsbereich der Garage? Es genügt, wenn irgendein Teil der Piste im Radius liegt; sie wird dann
 * vollständig bearbeitet, auch wenn ein Ende außerhalb liegt.
 */
export function pisteInGarageRange(piste: Pick<Piste, 'points'>, garage: Pick<Garage, 'position' | 'cats'>): boolean {
  const radius = garageRadius(garage.cats);
  if (radius <= 0) return false;
  const hit = closestPointOnPolyline(piste.points, garage.position);
  return hit !== null && hit.distance <= radius;
}

/** Liegt die Piste im Arbeitsbereich irgendeiner Garage (mit mindestens einer Raupe)? */
export function pisteInAnyGarageRange(piste: Pick<Piste, 'points'>, garages: readonly Pick<Garage, 'position' | 'cats'>[]): boolean {
  return garages.some((garage) => pisteInGarageRange(piste, garage));
}
