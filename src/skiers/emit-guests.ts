// Schritt 3 der Gäste-Ansicht: Gäste mit fester Position aus dem Zustand (zu Fuß ohne Strom, Hütte, Abreise,
// Wartende ohne Zone) mit geglätteter Anzeigeposition.
import { hutFloorRise } from '../core/building-dims';
import { hutDoor } from '../core/huts';
import type { Hut, Id } from '../core/state';
import type { EmitContext } from './emit-context';
import type { FlowState, Shown } from './flow-state';
import { hutGuestShow } from './hut-visibility';
import { guestWalkPoint } from './motion';
import { seatInWorld, seatsOf, wantsTerrace, type TerraceSeating } from './terrace-seating';

/** Größere Sprünge (m) werden nicht geglättet, sondern direkt übernommen. */
const SNAP_DISTANCE = 40;

/** Länge (m) des Wegs von der Tür, auf dem die Figur vom Boden der Veranda zum Gelände absteigt. */
const DOOR_DESCENT = 3;

/** Blickrichtung aus der Bewegung (Wartende werden nicht einzeln gezeichnet, siehe Schritt „Schlangen“). */
function headingFor(previous: Shown | undefined, dx: number, dz: number): number {
  if (dx * dx + dz * dz > 1e-4) return Math.atan2(dx, dz);
  return previous?.heading ?? 0;
}

/**
 * `flowed`: Gäste, die als Strom auf einem Fußweg gezeigt werden; `hasQueueZone`: Einstiegs-Ids mit Anstell-Zone; `follow`: Anteil
 * (0 bis 1), den die Anzeigeposition je Bild auf die Position im Zustand zuläuft.
 */
export function emitGuests(
  ec: EmitContext,
  flows: FlowState,
  flowed: ReadonlySet<Id>,
  hasQueueZone: (entryId: Id) => boolean,
  follow: number,
  terrace: TerraceSeating,
): void {
  const { put, state, terrain, near } = ec;
  const { shown, frame } = flows;
  const guests = state.guests;
  let hutsById: Map<Id, Hut> | null = null;
  terrace.begin();
  for (const guest of guests) {
    const kind = guest.activity.kind;
    // Einkehrende (Ankunft am Ring, `until` gesetzt) sind im Haus; ein Teil sitzt auf der Terrasse, am Ende kommt der Gast aus der Tür.
    if (guest.activity.kind === 'eating' && guest.activity.until !== null) {
      hutsById ??= new Map(state.huts.map((h) => [h.id, h]));
      const hut = hutsById.get(guest.activity.hutId);
      if (hut) {
        shown.delete(guest.id);
        const base = terrain.heightAt(hut.position.x, hut.position.z);
        const seats = seatsOf(hut);
        const slot = wantsTerrace(guest.id) ? terrace.claim(hut.id, guest.id, seats.length) : -1;
        const seat = slot >= 0 ? seats[slot] : undefined;
        if (seat) {
          const world = seatInWorld(hut, seat);
          if (near(world.x, world.z)) put(world.x, base + world.rise, world.z, world.heading, guest.skill, true);
          continue;
        }
        const door = hutDoor(hut);
        const ring = guest.activity.target;
        const show = hutGuestShow({ time: state.time, until: guest.activity.until, door, ring });
        if (show.kind === 'hidden' || !near(show.x, show.z)) continue;
        const ground = terrain.heightAt(show.x, show.z);
        if (show.kind === 'walking') {
          const t = Math.min(1, show.fromDoor / DOOR_DESCENT);
          const floor = base + hutFloorRise(hut.type);
          put(show.x, floor + (ground - floor) * t * t * (3 - 2 * t), show.z, show.heading, guest.skill);
        } else put(show.x, ground, show.z, show.heading, guest.skill);
        continue;
      }
    }
    if (kind === 'riding' || kind === 'skiing' || flowed.has(guest.id) || (guest.activity.kind === 'queueing' && hasQueueZone(guest.activity.liftId))) {
      // Im Strom gezeigt; beim Wiederauftauchen ohne Gleiten von der alten Stelle.
      shown.delete(guest.id);
      continue;
    }
    const walkAt = guestWalkPoint(guest, state.time);
    const target = walkAt ? { x: walkAt.x, y: terrain.heightAt(walkAt.x, walkAt.z), z: walkAt.z } : guest.position;
    let item = shown.get(guest.id);
    let dx = 0;
    let dz = 0;
    if (!item) {
      item = { x: target.x, y: target.y, z: target.z, heading: 0, seen: frame };
      shown.set(guest.id, item);
    } else {
      dx = target.x - item.x;
      dz = target.z - item.z;
      const jump = Math.hypot(dx, dz, target.y - item.y) > SNAP_DISTANCE;
      const f = jump ? 1 : follow;
      item.x += dx * f;
      item.y += (target.y - item.y) * f;
      item.z += dz * f;
    }
    item.heading = headingFor(item, dx, dz);
    item.seen = frame;
    put(item.x, item.y, item.z, item.heading, guest.skill);
  }
  terrace.end();
  // Abgereiste Gäste vergessen.
  if (shown.size > guests.length) {
    for (const [id, item] of shown) if (item.seen !== frame) shown.delete(id);
  }
}
