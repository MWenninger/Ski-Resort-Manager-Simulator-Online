// Schritt 3 der Gäste-Ansicht: Gäste mit fester Position aus dem Zustand (zu Fuß ohne Strom, Hütte, Abreise,
// Wartende ohne Zone) mit geglätteter Anzeigeposition.
import type { Id } from '../core/state';
import type { EmitContext } from './emit-context';
import type { FlowState, Shown } from './flow-state';
import { guestWalkPoint } from './motion';

/** Größere Sprünge (m) werden nicht geglättet, sondern direkt übernommen. */
const SNAP_DISTANCE = 40;

/** Blickrichtung aus der Bewegung (Wartende werden nicht einzeln gezeichnet, siehe Schritt „Schlangen“). */
function headingFor(previous: Shown | undefined, dx: number, dz: number): number {
  if (dx * dx + dz * dz > 1e-4) return Math.atan2(dx, dz);
  return previous?.heading ?? 0;
}

/**
 * `flowed`: Gäste, die als Strom auf einem Fußweg gezeigt werden; `hasQueueZone`: Einstiegs-Ids mit Anstell-Zone; `follow`: Anteil
 * (0 bis 1), den die Anzeigeposition je Bild auf die Position im Zustand zuläuft.
 */
export function emitGuests(ec: EmitContext, flows: FlowState, flowed: ReadonlySet<Id>, hasQueueZone: (entryId: Id) => boolean, follow: number): void {
  const { put, state, terrain } = ec;
  const { shown, frame } = flows;
  const guests = state.guests;
  for (const guest of guests) {
    const kind = guest.activity.kind;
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
  // Abgereiste Gäste vergessen.
  if (shown.size > guests.length) {
    for (const [id, item] of shown) if (item.seen !== frame) shown.delete(id);
  }
}
