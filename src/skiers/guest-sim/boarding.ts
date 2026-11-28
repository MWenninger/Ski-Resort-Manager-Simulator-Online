// Einstieg in die Lifte und Aufstellung der Wartenden; aus sim.ts herausgelöst.
import type { SimContext } from '../../core/game';
import { distance } from '../../core/geometry';
import type { Guest } from '../../core/state';
import { isMiddleSectionId } from '../../core/lift-ids';
import type { LiftInfo } from '../network';
import { boardingSpacing, EPS, QUEUE_ROW, QUEUE_ROW_SPACING, QUEUE_SIDE_SPACING, QUEUE_START } from './tuning';
import type { SimData } from './data';
import { riderProgress, setSeatPosition } from './paths';
import { rideSeconds } from './timing';
import { queuedSince, riderList } from './registry';
import { scheduleNext } from './schedule';

// ---------------------------------------------------------------- Lift und Schlange

/**
 * Einstieg: Der Takt folgt aus dem Zustand. Ein neuer Gast steigt erst ein, wenn der zuletzt
 * eingestiegene (kleinster progress) mindestens einen Sitzabstand weit gefahren ist. So kommen
 * höchstens capacityPerMinute Gäste pro Minute aufs Seil, auch nach Speichern und Laden.
 * Mittelstation: Der Abschnitt Mitte → Berg teilt sich die Plätze mit den Fahrenden aus dem Tal. Wer an der
 * Mitte einsteigt, braucht einen Sitzabstand zu allen Fahrenden davor und dahinter; Plätze werden frei, wenn Gäste
 * an der Mitte aussteigen. Oben kommen so höchstens capacityPerMinute Gäste pro Minute an (vorher bis zum Doppelten).
 * Damit die Mitte bei voller Talschlange nicht leer ausgeht, lässt das Tal einen Platz frei (doppelter Sitzabstand),
 * solange der Erste an der Mitte länger wartet als der Erste im Tal und weniger freie Plätze unterwegs sind, als
 * an der Mitte anstehen. So teilen sich beide Schlangen die Kapazität etwa nach Wartezeit.
 * L1: Die Fahrenden stehen je Lift in einer Liste in Reihenfolge des Einstiegs; der Letzte ist der mit dem kleinsten
 * Fortschritt, die Lage zur Mittelstation folgt aus einer Binärsuche in der Liste.
 */
export function boardLifts(ctx: SimContext, data: SimData, dt: number): void {
  const now = ctx.state.time;
  // Vorher für alle Gondeln mit Mittelstation festhalten, wie nah die Fahrenden aus dem Tal der Mitte sind (vor dem Einstieg dieses Schritts).
  data.middleAbove.clear();
  data.middleBelow.clear();
  data.middleBelowCount.clear();
  for (const info of data.net.lifts) {
    const middleAt = info.middleProgress;
    if (middleAt === null) continue;
    const list = data.riders.get(info.lift.id);
    if (!list || list.length === 0) continue;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const guest = list[mid];
      if (guest && riderProgress(guest, now) >= middleAt) lo = mid + 1;
      else hi = mid;
    }
    const aboveGuest = list[lo - 1];
    const belowGuest = list[lo];
    if (aboveGuest) data.middleAbove.set(info.lift.id, (riderProgress(aboveGuest, now) - middleAt) * info.cableLength);
    if (belowGuest) {
      data.middleBelow.set(info.lift.id, (riderProgress(belowGuest, now) - middleAt) * info.cableLength);
      data.middleBelowCount.set(info.lift.id, list.length - lo);
    }
  }
  for (const info of data.net.boardable) boardAt(ctx, data, info, dt, now);
  // Talfahrten: eigene Schlange an der Bergstation, eigene Kapazität auf dem Rückstrang.
  for (const info of data.net.descents) boardAt(ctx, data, info, dt, now);
}

/** Einstieg an einem Einstieg (Talstation, Mittelstation oder Bergstation der Talfahrt), siehe boardLifts. */
function boardAt(ctx: SimContext, data: SimData, info: LiftInfo, dt: number, now: number): void {
  const queue = data.queues.get(info.lift.id);
  if (!queue || queue.length === 0) return;
  if (info.lift.capacityPerMinute <= 0 || info.lift.speed <= 0) return;
  const spacing = boardingSpacing(info);
  const stepAdvance = (info.lift.speed * dt) / info.cableLength;
  const riders = riderList(data, info.lift.id);
  const lastRider = riders[riders.length - 1];
  let last = lastRider ? riderProgress(lastRider, now) : Infinity;
  // Abschnitt ab der Mittelstation: Fahrende aus dem Tal belegen Plätze (umgerechnet auf den Abschnitt).
  let earliest = 0;
  if (isMiddleSectionId(info.lift.id)) {
    const above = data.middleAbove.get(info.baseId);
    const below = data.middleBelow.get(info.baseId);
    if (above !== undefined) last = Math.min(last, above / info.cableLength);
    if (below !== undefined) earliest = below / info.cableLength + spacing;
  }
  // Gondel mit Mittelstation, Einstieg im Tal: Plätze für die Schlange an der Mitte freihalten (siehe oben).
  let middleQueue: Guest[] | undefined;
  let emptyBelow = 0;
  if (info.middleSection && info.middleProgress !== null) {
    middleQueue = data.queues.get(info.middleSection.lift.id);
    if (middleQueue && middleQueue.length > 0) {
      emptyBelow = Math.floor(info.middleProgress / spacing) - (data.middleBelowCount.get(info.lift.id) ?? 0);
    }
  }
  let boarded = 0;
  for (const guest of queue) {
    const head = middleQueue?.[0];
    const reserve = middleQueue !== undefined && head !== undefined && middleQueue.length > emptyBelow && queuedSince(head) < queuedSince(guest);
    const progress = Math.min(last - (reserve ? 2 : 1) * spacing, stepAdvance);
    if (progress < -EPS || progress < earliest - EPS) break;
    if (reserve) emptyBelow++;
    const p = Math.max(0, progress);
    guest.activity = { kind: 'riding', liftId: info.lift.id, progress: p, since: now, until: now + rideSeconds(info, p) };
    riders.push(guest);
    setSeatPosition(guest, info, p);
    scheduleNext(ctx, data, guest);
    // Gezählt wird beim echten Lift (Einstiege an der Mittelstation zählen für die Gondel). Die Talfahrt ist im
    // Skipass enthalten: kein Ticket, keine Auslastung, also kein Ereignis. Das Ticket zahlt nur, wer an einem Zubringer
    // einsteigt: wer vor der ersten Abfahrt umsteigt oder an der Mittelstation neu einsteigt, hat schon bezahlt.
    if (!info.descent) {
      // Zahlt nur die erste Fahrt an einem Zubringer; `ticketPaid` hält fest, dass der Gast schon bezahlt hat (Umleitung nach einem Abriss vor der ersten beendeten Abfahrt).
      const firstRide = guest.runs === 0 && info.lift.feeder && guest.ticketPaid !== true;
      if (firstRide) guest.ticketPaid = true;
      guest.lastLiftId = info.baseId;
      ctx.events.emit({ type: 'guestBoardedLift', guestId: guest.id, liftId: info.baseId, firstRide });
    }
    last = p;
    boarded++;
  }
  if (boarded > 0) {
    queue.splice(0, boarded);
    data.dirty.add(info.lift.id);
  }
}

/**
 * Wartende stehen in Reihen hinter der Talstation bzw. Mittelstation (vom Berg weg), an der Talfahrt hinter der Bergstation
 * (vom Tal weg, die Talfahrt hat die Stationen vertauscht); nur Schlangen, die sich geändert haben.
 */
export function placeQueues(ctx: SimContext, data: SimData): void {
  if (data.dirty.size === 0) return;
  for (const id of data.dirty) {
    const info = data.net.liftById.get(id);
    const queue = data.queues.get(id);
    if (!info || !queue || queue.length === 0) continue;
    let slots = data.slots.get(id);
    if (!slots) {
      slots = [];
      data.slots.set(id, slots);
    }
    // Richtung des ersten Abschnitts (bei Mittelstation Tal → Mitte).
    const { bottom } = info.lift;
    const next = info.lift.middle ?? info.lift.top;
    const len = distance(bottom, next) || 1;
    const backX = (bottom.x - next.x) / len;
    const backZ = (bottom.z - next.z) / len;
    for (let i = 0; i < queue.length; i++) {
      const guest = queue[i];
      if (!guest) continue;
      let slot = slots[i];
      if (!slot) {
        const row = Math.floor(i / QUEUE_ROW);
        const side = ((i % QUEUE_ROW) - (QUEUE_ROW - 1) / 2) * QUEUE_SIDE_SPACING;
        const back = QUEUE_START + row * QUEUE_ROW_SPACING;
        const x = bottom.x + backX * back - backZ * side;
        const z = bottom.z + backZ * back + backX * side;
        slot = { x, y: ctx.terrain.heightAt(x, z), z };
        slots[i] = slot;
      }
      guest.position.x = slot.x;
      guest.position.y = slot.y;
      guest.position.z = slot.z;
    }
  }
  data.dirty.clear();
}
