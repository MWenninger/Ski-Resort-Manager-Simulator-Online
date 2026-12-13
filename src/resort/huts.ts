// Hütten: Bau-Regeln und Preise. Reine Funktionen ohne Three.js und DOM.
// Eine Hütte steht frei neben Pisten oder Stationen (nicht auf der Piste). Gäste kehren ein
// (Verhalten in src/skiers/sim.ts); Betriebskosten und Einnahmen bucht src/economy/. Werte, die auch Gäste, Wirtschaft
// und Oberfläche brauchen (Betriebskosten, Reichweite, Ausgaben, Aufenthalt), stehen in src/core/huts.ts.
import type { Quote } from '../core/commands';
import { distance, liftStations } from '../core/geometry';
import { BUILDING_CLEARANCE, PISTE_MARGIN, buildingConflict } from '../core/building-rules';
import { DEFAULT_HUT_TYPE, HUT_TYPE_SPECS, hutCost, hutMaxLevel, hutSpec, hutTypeRule, hutUpgradeCost } from '../core/huts';
import { LAND_NOT_OWNED, ownsPoint, type LandState } from '../core/land';
import { closestPointOnPolyline } from '../core/polyline';
import type { GameState, HutType, Id, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { NUMBER_FORMAT } from '../core/format';

/** Baupreis der Berghütte (Standardtyp) in Euro; die Preise der anderen Typen stehen in `HUT_TYPE_SPECS` (src/core/huts.ts). */
export const HUT_COST = hutCost(DEFAULT_HUT_TYPE);
/** Eine Hütte steht höchstens so weit (m) von einer Pistenmittellinie oder einer Station entfernt. */
export const HUT_MAX_DISTANCE = 60;
/** Mindestabstand zum Pistenrand (m): nicht auf der Piste. */
export const HUT_PISTE_MARGIN = PISTE_MARGIN.hut;
/** Mindestabstand zu Stationen (m). */
export const HUT_STATION_CLEARANCE = BUILDING_CLEARANCE['hut|station'];
/** Mindestabstand zwischen Hütten (m). */
export const HUT_MIN_SPACING = BUILDING_CLEARANCE['hut|hut'];
/** Größtes Gefälle am Standort (0.4 = 40 %). */
export const HUT_MAX_SLOPE = 0.4;

/** Welt der Hüttenprüfung: `land` ist Pflicht (Landbesitz prüft die Funktion selbst), die übrigen Gebäudelisten dürfen fehlen. */
type HutWorld = Pick<GameState, 'lifts' | 'pistes' | 'huts' | 'garages' | 'parking' | 'hotels'> & { land: LandState };

/** Mindestabstand einer Hütte zur Garage (m): die Garage (22 × 9 m) und die Hütte (10 bis 18 m breit) sollen sich nicht berühren. */
export const HUT_GARAGE_CLEARANCE = BUILDING_CLEARANCE['garage|hut'];

/** Prüft und bepreist eine Hütte des Typs `type` (Standard: Berghütte) an `position`. */
export function evaluateHut(terrain: Terrain, world: HutWorld, position: Vec2, type: HutType = DEFAULT_HUT_TYPE): Quote {
  const fail = (reason: string): Quote => ({ ok: false, cost: 0, reason });
  if (!Number.isFinite(position.x) || !Number.isFinite(position.z) || !terrain.contains(position.x, position.z)) {
    return fail('Außerhalb der Karte');
  }
  if (!ownsPoint(world.land, position.x, position.z)) return fail(LAND_NOT_OWNED);
  if (!HUT_TYPE_SPECS[type]) return fail('Unbekannter Hüttentyp');
  // Ortsregel des Typs zuerst: „nur über der Baumgrenze“ ist die hilfreichere Antwort als „zu weit von der Piste“.
  const typeReason = hutTypeRule(type, {
    height: terrain.heightAt(position.x, position.z),
    treeLine: terrain.treeLine,
  });
  if (typeReason) return fail(typeReason);
  if (!terrain.isBuildable(position.x, position.z)) return fail('Hier kann nicht gebaut werden');
  if (terrain.slopeAt(position.x, position.z) > HUT_MAX_SLOPE) return fail('Zu steil für eine Hütte');
  const conflict = buildingConflict('hut', position, world);
  if (conflict) return fail(conflict);
  const nearest = nearestAnchorDistance(world, position);
  if (nearest > HUT_MAX_DISTANCE) return fail(hutDistanceReason(nearest));
  return { ok: true, cost: hutSpec(type).cost };
}

/** Kleinster Abstand zu einer Pistenmittellinie oder Station (m); `Infinity`, wenn es weder Piste noch Station gibt. */
function nearestAnchorDistance(world: Pick<HutWorld, 'lifts' | 'pistes'>, position: Vec2): number {
  let nearest = Infinity;
  for (const piste of world.pistes) {
    const hit = closestPointOnPolyline(piste.points, position);
    if (hit) nearest = Math.min(nearest, hit.distance);
  }
  for (const lift of world.lifts) {
    for (const station of liftStations(lift)) nearest = Math.min(nearest, distance(station, position));
  }
  return nearest;
}

/** Prüfung für den Ausbau einer Berghütte um eine Stufe (+40 Plätze, Preis aus `hutUpgradeCost`); das Gipfelrestaurant ist nicht ausbaubar. */
export function evaluateHutUpgrade(state: Pick<GameState, 'huts'>, hutId: Id): Quote {
  const hut = state.huts.find((h) => h.id === hutId);
  if (!hut) return { ok: false, cost: 0, reason: 'Hütte nicht gefunden' };
  if (hutUpgradeCost(hut.type) <= 0) return { ok: false, cost: 0, reason: `${hutSpec(hut.type).name} lässt sich nicht ausbauen` };
  if (hut.level >= hutMaxLevel(hut.type)) return { ok: false, cost: 0, reason: 'Die Hütte ist voll ausgebaut' };
  return { ok: true, cost: hutUpgradeCost(hut.type) };
}

/**
 * Ablehnungsgrund „zu weit weg“. Gemessen wird von der Mittellinie der Piste (nicht vom Rand) bzw. von der Station
 * bis zum Punkt unter dem Mauszeiger; das steht im Text, damit breite Pisten nicht verwirren.
 */
export function hutDistanceReason(nearest: number): string {
  const rule = `Hütten stehen neben Pisten oder Stationen: höchstens ${HUT_MAX_DISTANCE} m von der Mittellinie einer Piste oder von einer Station entfernt`;
  if (!Number.isFinite(nearest)) return `${rule} – baue zuerst eine Piste oder einen Lift`;
  return `${rule}; Abstand jetzt: ${NUMBER_FORMAT.format(Math.round(nearest))} m`;
}
