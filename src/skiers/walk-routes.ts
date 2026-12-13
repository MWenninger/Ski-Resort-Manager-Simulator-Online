// Wege der Gäste zu Fuß für die Darstellung (reine Funktionen ohne Three.js): Wie bei Pisten und Liften zeigt die
// Ansicht Fußgänger als ruhigen Strom auf der Anzeigeuhr. Hier wird bestimmt, auf welchem Weg ein Gast geht:
// von der nächsten Anlage (Parkplatz, Pistenende, Bergstation, Hütte) geradeaus zu seinem Ziel.
import { hutFloorRise } from '../core/building-dims';
import { hotelDoor } from '../core/hotel';
import { hutDoor } from '../core/huts';
import { queueEntry, stationFrame, toWorld } from '../core/station-layout';
import type { GameState, Hut, Lift, Vec2 } from '../core/state';

/** Weiter als so weit (m) entfernte Anlagen gelten nicht als Ausgangspunkt des Weges. */
export const WALK_ANCHOR_RADIUS = 400;
/** Ziele näher als so viel (m) an einer Anlage zählen nicht als deren Ausgangspunkt. */
const TARGET_CLEARANCE = 3;

export interface WalkRoute {
  /** Gleicher Schlüssel für alle Gäste auf demselben Weg. */
  key: string;
  /** Linienzug vom Ausgangspunkt zum Ziel. */
  points: Vec2[];
  /** Endet der Weg an einer Hüttentür: Mitte der Hütte und Höhe des Bodens vor der Tür (m); die Figuren steigen am Ende auf die Veranda. */
  floor?: { at: Vec2; rise: number };
}

/** Anlagen näher als so weit (m) an einer Hüttentür (Hüttenmitte, Gelände davor) gelten nicht als Ausgangspunkt des Weges zur Tür. */
export const HUT_DOOR_CLEARANCE = 12;

type WalkWorld = Pick<GameState, 'parking' | 'pistes' | 'lifts' | 'huts'> & Partial<Pick<GameState, 'hotels'>>;

/** Quadrierter Abstand (W1L-f: ohne `Math.hypot`, das bei Hunderten Gehenden je Bild messbar kostet). */
const dist2 = (a: Vec2, b: Vec2): number => {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
};
const round = (p: Vec2): string => `${Math.round(p.x)},${Math.round(p.z)}`;

/** Mögliche Ausgangspunkte der Wege: Parkplatz, Hoteleingänge, Pistenenden, Bergstationen (Umstieg), Hütten. */
export function walkAnchors(world: WalkWorld): Vec2[] {
  const anchors: Vec2[] = [];
  if (world.parking) anchors.push(world.parking.position);
  for (const hotel of world.hotels ?? []) anchors.push(hotelDoor(hotel));
  for (const piste of world.pistes) {
    const end = piste.points[piste.points.length - 1];
    if (end) anchors.push(end);
  }
  for (const lift of world.lifts) anchors.push(lift.top);
  for (const hut of world.huts) anchors.push(hut.position);
  return anchors;
}

/**
 * Weg eines Fußgängers von `position` zu `target`: Ausgangspunkt ist die nächste Anlage (ohne das Ziel selbst) im
 * Umkreis WALK_ANCHOR_RADIUS; der Weg führt geradeaus zum Ziel.
 * Gibt null zurück, wenn keine Anlage in der Nähe ist (dann zeigt die Ansicht den Gast an seiner Position).
 */
export function walkRouteFor(anchors: readonly Vec2[], position: Vec2, target: Vec2, clearance: number = TARGET_CLEARANCE): WalkRoute | null {
  let start: Vec2 | null = null;
  let best = WALK_ANCHOR_RADIUS * WALK_ANCHOR_RADIUS;
  for (const anchor of anchors) {
    if (dist2(anchor, target) < clearance * clearance) continue;
    const d = dist2(anchor, position);
    if (d < best) {
      best = d;
      start = anchor;
    }
  }
  if (!start) return null;
  return { key: `${round(start)}>${round(target)}`, points: [{ x: start.x, z: start.z }, { x: target.x, z: target.z }] };
}

/**
 * Weg eines Einkehrenden zur Tür der Hütte (statt zum Ring um sie, Plan Zugang H): Ausgangspunkt ist die nächste Anlage außerhalb
 * der Hütte (`HUT_DOOR_CLEARANCE`), Ziel die Tür; am Ende steigen die Figuren auf den Boden der Veranda (`floor`).
 */
export function hutDoorRoute(anchors: readonly Vec2[], position: Vec2, hut: Pick<Hut, 'position' | 'rotation' | 'type'>): WalkRoute | null {
  const route = walkRouteFor(anchors, position, hutDoor(hut), HUT_DOOR_CLEARANCE);
  if (!route) return null;
  return { ...route, floor: { at: hut.position, rise: hutFloorRise(hut.type) } };
}

/** Die Station einer Anlage reicht für die Zuordnung eines Wegziels (Lage und Typ des Lifts). */
type QueueLift = Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>;

const stationKey = (p: Vec2): string => `${p.x},${p.z}`;

/**
 * Zoneneingänge der Anstell-Zonen für die Wege der Gehenden: Die Simulation schickt Gehende zur Talstation
 * (`lift.bottom`, bei einem Lift mit Mittelstation auch zur Mittelstation); die Darstellung lässt sie stattdessen am Eingang der
 * Zone ankommen, wo die Schlange hinten beginnt. Schlüssel ist die Lage der Station (`x,z`), Wert der Eingang in der Welt.
 */
export function queueEntryTargets(lifts: readonly QueueLift[]): Map<string, Vec2> {
  const entries = new Map<string, Vec2>();
  for (const lift of lifts) {
    const bottom = queueEntry(lift.type, 'bottom');
    entries.set(stationKey(lift.bottom), toWorld(stationFrame(lift, 'bottom'), bottom.side, bottom.along));
    if (lift.middle) {
      const middle = queueEntry(lift.type, 'middle');
      entries.set(stationKey(lift.middle), toWorld(stationFrame(lift, 'middle'), middle.side, middle.along));
    }
  }
  return entries;
}

/** Ziel eines Weges für die Darstellung: der Zoneneingang, wenn `target` eine Tal- oder Mittelstation ist, sonst `target` selbst. */
export function walkTargetFor(entries: ReadonlyMap<string, Vec2>, target: Vec2): Vec2 {
  return entries.get(stationKey(target)) ?? target;
}
