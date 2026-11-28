// Garage und Raupen: Bau-Regeln, Kaufregeln und Preise. Reine Funktionen ohne Three.js und DOM.
// Gemeinsame Werte (Preise, Kapazität, Betriebskosten, Leistung) stehen in src/core/garage.ts, die Nachtarbeit
// in src/core/grooming.ts; Geld bucht src/economy/ über die Ereignisse garageBuilt, catBought, catSold.
import type { Quote } from '../core/commands';
import { CAT_COST, GARAGE_CAPACITY, GARAGE_COST, catSellValue } from '../core/garage';
import { BUILDING_CLEARANCE, PISTE_MARGIN, buildingConflict } from '../core/building-rules';
import { LAND_NOT_OWNED, ownsPoint, type LandState } from '../core/land';
import type { GameState, Id, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';

/** Größtes Gefälle am Standort (0.35 = 35 %). */
export const GARAGE_MAX_SLOPE = 0.35;
/** Mindestabstand zu Stationen, Hütten und zum Parkplatzrand (m). */
export const GARAGE_CLEARANCE = BUILDING_CLEARANCE['garage|station'];
/** Mindestabstand zwischen Garagen (m). */
export const GARAGE_MIN_SPACING = BUILDING_CLEARANCE['garage|garage'];
/** Zusätzlicher Rand neben der Piste (m): nicht auf der Piste. */
export const GARAGE_PISTE_MARGIN = PISTE_MARGIN.garage;

/** Welt der Garagenprüfung: `land` ist Pflicht (Landbesitz prüft die Funktion selbst), `hotels` darf fehlen. */
type GarageWorld = Pick<GameState, 'lifts' | 'pistes' | 'huts' | 'garages' | 'parking' | 'hotels'> & { land: LandState };

/** Prüft und bepreist eine Garage an `position`. */
export function evaluateGarage(terrain: Terrain, world: GarageWorld, position: Vec2): Quote {
  const fail = (reason: string): Quote => ({ ok: false, cost: 0, reason });
  if (!Number.isFinite(position.x) || !Number.isFinite(position.z) || !terrain.contains(position.x, position.z)) {
    return fail('Außerhalb der Karte');
  }
  if (!ownsPoint(world.land, position.x, position.z)) return fail(LAND_NOT_OWNED);
  if (!terrain.isBuildable(position.x, position.z)) return fail('Hier kann nicht gebaut werden');
  if (terrain.slopeAt(position.x, position.z) > GARAGE_MAX_SLOPE) return fail('Zu steil für eine Garage');
  const conflict = buildingConflict('garage', position, world);
  if (conflict) return fail(conflict);
  return { ok: true, cost: GARAGE_COST };
}

/** Prüft den Kauf einer Raupe für die Garage `garageId`. */
export function evaluateBuyCat(world: Pick<GameState, 'garages'>, garageId: Id): Quote {
  const garage = world.garages.find((g) => g.id === garageId);
  if (!garage) return { ok: false, cost: 0, reason: 'Garage nicht gefunden' };
  if (garage.cats >= GARAGE_CAPACITY) return { ok: false, cost: 0, reason: `Die Garage hat nur ${GARAGE_CAPACITY} Plätze` };
  return { ok: true, cost: CAT_COST };
}

/** Prüft den Verkauf einer Raupe aus der Garage `garageId` (cost negativ = Erlös). */
export function evaluateSellCat(world: Pick<GameState, 'garages'>, garageId: Id): Quote {
  const garage = world.garages.find((g) => g.id === garageId);
  if (!garage) return { ok: false, cost: 0, reason: 'Garage nicht gefunden' };
  if (garage.cats <= 0) return { ok: false, cost: 0, reason: 'Keine Raupe in dieser Garage' };
  return { ok: true, cost: -catSellValue() };
}
