// Verzeichnisse aus dem Zustand: Neuaufbau, Abgleich nach Änderung des Netzes, Entfernen abgereister Gäste; aus sim.ts herausgelöst.
import type { SimContext } from '../../core/game';
import { closestPointOnPolyline } from '../../core/polyline';
import type { Guest, Vec2 } from '../../core/state';
import type { Network, PisteInfo } from '../network';
import { compareGuestIds } from '../event-queue';
import { progressAt } from '../motion';
import type { SimData, Skiing } from './data';
import { liftAtTarget, rideInfo } from './net-lookup';
import { alongPolyline, materialize, riderProgress } from './paths';
import { partAtProgress } from './timing';
import { queueBefore, queueOf, removeFromQueue, removeRider, riderList } from './registry';
import { setWake, settle, wakeTime } from './schedule';
import { applySkiMood, beginSkiing, decideAfterDescent, rerouteOrLeave } from './actions';

// ---------------------------------------------------------------- Verzeichnisse aus dem Zustand

/**
 * Baut Warteschlange, Schlangen, Fahrenden-Listen und Weckzeiten aus dem Zustand neu auf. Gäste ohne Zeitfelder
 * (von außen eingefügt) bekommen sie hier (`settle`). Das Ergebnis hängt nur vom Zustand ab, so dass es nach dem
 * Laden genauso aussieht wie im fortlaufenden Spiel.
 */
export function rebuildIndex(ctx: SimContext, data: SimData): void {
  data.heap.clear();
  data.queues.clear();
  data.riders.clear();
  data.incoming.clear();
  data.gone.clear();
  data.dirty.clear();
  data.middleAbove.clear();
  data.middleBelow.clear();
  data.middleBelowCount.clear();
  data.eaters.clear();
  for (const info of data.net.boardable) {
    queueOf(data, info.lift.id);
    data.dirty.add(info.lift.id);
  }
  for (const info of data.net.descents) {
    queueOf(data, info.lift.id);
    data.dirty.add(info.lift.id);
  }
  const now = ctx.state.time;
  for (const guest of ctx.state.guests) {
    const a = guest.activity;
    if (a.kind === 'queueing') queueOf(data, a.liftId).push(guest);
    else if (a.kind === 'riding') riderList(data, a.liftId).push(guest);
    else if (a.kind === 'eating') data.eaters.set(a.hutId, (data.eaters.get(a.hutId) ?? 0) + 1);
    if (guest.wake === undefined) {
      settle(ctx, data, guest);
      setWake(data, guest, wakeTime(ctx, data, guest, now));
    } else setWake(data, guest, guest.wake);
  }
  for (const [id, queue] of data.queues) {
    queue.sort((x, y) => (queueBefore(x, y) ? -1 : queueBefore(y, x) ? 1 : 0));
    data.dirty.add(id);
  }
  for (const list of data.riders.values()) {
    list.sort((x, y) => riderProgress(y, now) - riderProgress(x, now) || compareGuestIds(x, y));
  }
}

/**
 * Nach einer Änderung des Netzes: Gäste, deren Lift oder Strecke es nicht mehr gibt, entscheiden neu; die
 * Zahl der Gehenden je Lift wird neu gezählt. Gäste ohne Probleme bleiben unberührt (wiederholbar).
 */
export function reconcile(ctx: SimContext, data: SimData, oldNet: Network | null): void {
  const net = data.net;
  for (const info of net.boardable) queueOf(data, info.lift.id);
  for (const info of net.descents) queueOf(data, info.lift.id);
  data.incoming.clear();
  for (const guest of [...ctx.state.guests]) {
    const a = guest.activity;
    if (a.kind === 'queueing' && !net.liftById.has(a.liftId)) {
      removeFromQueue(data, guest, a.liftId);
      decideAfterDescent(ctx, data, guest, a.liftId);
    } else if (a.kind === 'riding' && !rideInfo(net, a.liftId)) {
      materialize(ctx, oldNet ?? net, guest);
      removeRider(data, a.liftId, guest);
      guest.position.y = ctx.terrain.heightAt(guest.position.x, guest.position.z);
      decideAfterDescent(ctx, data, guest, a.liftId);
    } else if (a.kind === 'skiing' && !net.pisteById.has(a.pisteId)) {
      materialize(ctx, oldNet ?? net, guest);
      rerouteOrLeave(ctx, data, guest);
    } else if (a.kind === 'skiing' && oldNet) {
      const before = oldNet.pisteById.get(a.pisteId);
      const after = net.pisteById.get(a.pisteId);
      if (before && after && before !== after && !samePolyline(before.points, after.points)) replanOnEdited(ctx, data, guest, a, before, after);
    } else if (a.kind === 'eating' && a.resume && oldNet) {
      // Wer einkehrt, setzt die Abfahrt an derselben Stelle der geänderten Strecke fort.
      const before = oldNet.pisteById.get(a.resume.pisteId);
      const after = net.pisteById.get(a.resume.pisteId);
      if (before && after && before !== after && !samePolyline(before.points, after.points)) {
        a.resume.progress = projectProgress(before, after, a.resume.progress);
        if (a.resume.part !== undefined) a.resume.part = partAtProgress(after, a.resume.progress);
      }
    } else if (a.kind === 'walking') {
      const lift = liftAtTarget(net, a.target);
      if (lift) data.incoming.set(lift.lift.id, (data.incoming.get(lift.lift.id) ?? 0) + 1);
    }
  }
}

/** Gleicher Linienzug (gleiche Punkte in gleicher Reihenfolge)? */
function samePolyline(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const p = a[i];
    const q = b[i];
    if (!p || !q || p.x !== q.x || p.z !== q.z) return false;
  }
  return true;
}

/** Fortschritt auf der geänderten Strecke `after` am Punkt, der `progress` auf der alten Strecke `before` am nächsten liegt (Mittellinie). */
function projectProgress(before: PisteInfo, after: PisteInfo, progress: number): number {
  const out = { px: 0, pz: 0, dx: 0, dz: 1 };
  alongPolyline(before, progress * before.length, out);
  const hit = closestPointOnPolyline(after.points, { x: out.px, z: out.pz });
  if (!hit || after.length <= 0) return 0;
  return Math.min(1, Math.max(0, hit.along / after.length));
}

/**
 * Strecke unter einem Abfahrenden geändert (`editPiste`): Stelle mit der alten Geometrie bestimmen, auf den
 * nächsten Punkt der neuen Strecke setzen und die Abfahrt von dort neu planen (Restdauer nach der neuen Länge).
 * Die Stimmung für das schon Gefahrene wird wie bei der Einkehr verbucht.
 */
function replanOnEdited(ctx: SimContext, data: SimData, guest: Guest, a: Skiing, before: PisteInfo, after: PisteInfo): void {
  const now = ctx.state.time;
  const progress = projectProgress(before, after, progressAt(a, now));
  if (a.since !== undefined) applySkiMood(data, guest, before, now - a.since);
  beginSkiing(ctx, data, guest, after, progress, after.pisteIds.length > 1 ? partAtProgress(after, progress) : 0);
}

/** Entfernt abgereiste Gäste aus der Gästeliste; gibt ihre Zahl zurück. */
export function removeGone(ctx: SimContext, data: SimData): number {
  const count = data.gone.size;
  if (count === 0) return 0;
  const guests = ctx.state.guests;
  let write = 0;
  for (const guest of guests) {
    if (data.gone.has(guest)) continue;
    guests[write++] = guest;
  }
  guests.length = write;
  for (const guest of data.gone) ctx.events.emit({ type: 'guestLeft', guestId: guest.id });
  data.gone.clear();
  return count;
}
