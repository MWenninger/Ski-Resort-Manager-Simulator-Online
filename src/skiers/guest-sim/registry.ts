// Verzeichnisse der Simulation (Schlangen, Fahrende, Gehende je Lift) und Wartezeiten daraus; aus sim.ts herausgelöst.
import type { Guest, Id, Vec2 } from '../../core/state';
import type { LiftInfo, Network } from '../network';
import { compareGuestIds } from '../event-queue';
import { ARRIVE_DISTANCE } from '../motion';
import type { SimData } from './data';
import { liftAtTarget } from './net-lookup';
import { expectedWait, QUEUE_ROW, QUEUE_ROW_SPACING, QUEUE_START } from './tuning';

/** Reihenfolge in der Schlange: früher angestellt zuerst, bei Gleichstand nach laufender Nummer der Id. */
export function queueBefore(a: Guest, b: Guest): boolean {
  const sa = queuedSince(a);
  const sb = queuedSince(b);
  if (sa !== sb) return sa < sb;
  return compareGuestIds(a, b) < 0;
}

export function queuedSince(guest: Guest): number {
  return guest.activity.kind === 'queueing' ? guest.activity.since : Infinity;
}

export function queueOf(data: SimData, id: Id): Guest[] {
  let queue = data.queues.get(id);
  if (!queue) {
    queue = [];
    data.queues.set(id, queue);
  }
  return queue;
}

export function riderList(data: SimData, id: Id): Guest[] {
  let list = data.riders.get(id);
  if (!list) {
    list = [];
    data.riders.set(id, list);
  }
  return list;
}

/** Fügt einen Gast, dessen Aktivität schon „queueing“ ist, an der richtigen Stelle der Schlange ein. */
export function insertQueued(data: SimData, id: Id, guest: Guest): void {
  const queue = queueOf(data, id);
  let i = queue.length;
  while (i > 0) {
    const prev = queue[i - 1];
    if (!prev || !queueBefore(guest, prev)) break;
    i--;
  }
  queue.splice(i, 0, guest);
  data.dirty.add(id);
}

export function removeFromQueue(data: SimData, guest: Guest, liftId: Id): void {
  const queue = data.queues.get(liftId);
  if (!queue) return;
  const index = queue.indexOf(guest);
  if (index >= 0) {
    queue.splice(index, 1);
    data.dirty.add(liftId);
  }
}

export function removeRider(data: SimData, liftId: Id, guest: Guest): void {
  const list = data.riders.get(liftId);
  if (!list) return;
  const index = list.indexOf(guest);
  if (index >= 0) list.splice(index, 1);
}

/** Nimmt den Gast aus den Verzeichnissen, die zu seiner jetzigen Aktivität gehören (vor dem Wechsel der Aktivität). */
export function detach(data: SimData, net: Network, guest: Guest): void {
  const a = guest.activity;
  if (a.kind === 'queueing') removeFromQueue(data, guest, a.liftId);
  else if (a.kind === 'riding') removeRider(data, a.liftId, guest);
  else if (a.kind === 'walking') decrementIncoming(data, net, a.target);
}

/** Ein Gehender auf dem Weg zu `target` kommt dort nicht mehr an: Zähler der Ankommenden am Lift dort herunter. */
export function decrementIncoming(data: SimData, net: Network, target: Vec2): void {
  const lift = liftAtTarget(net, target);
  if (!lift) return;
  decrementIncomingAt(data, lift.lift.id);
}

/** Zähler der zu Lift `liftId` Gehenden um eins herunter (nie unter 0). */
export function decrementIncomingAt(data: SimData, liftId: Id): void {
  data.incoming.set(liftId, Math.max(0, (data.incoming.get(liftId) ?? 0) - 1));
}

/** Bis zu dieser Entfernung von der Talstation gilt ein Gast als am Ende der Schlange angekommen. */
export function queueTailDistance(data: SimData, liftId: Id): number {
  const length = data.queues.get(liftId)?.length ?? 0;
  return QUEUE_START + Math.floor(length / QUEUE_ROW) * QUEUE_ROW_SPACING + ARRIVE_DISTANCE;
}

/** Wartezeit (Spielsekunden) an einem Einstieg für den nächsten, der sich anstellt (Schlange und Ankommende). */
export function waitAt(data: SimData, info: LiftInfo): number {
  const id = info.lift.id;
  return expectedWait((data.queues.get(id)?.length ?? 0) + (data.incoming.get(id) ?? 0), info.lift.capacityPerMinute);
}

/** Längste erwartete Wartezeit (Spielsekunden) aller Schlangen. */
export function longestWait(data: SimData): number {
  let longest = 0;
  for (const info of data.net.boardable) {
    const length = data.queues.get(info.lift.id)?.length ?? 0;
    if (length > 0) longest = Math.max(longest, expectedWait(length - 1, info.lift.capacityPerMinute));
  }
  return longest;
}
