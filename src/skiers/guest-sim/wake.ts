// Ereignisse der Gäste: fällige Weckzeiten abarbeiten und je Aktivität entscheiden; aus sim.ts herausgelöst.
import type { SimContext } from '../../core/game';
import type { Guest, GuestActivity } from '../../core/state';
import { hutStayRange, hutTypeById } from '../../core/huts';
import { isDescentId } from '../../core/lift-ids';
import type { QueueEntry } from '../event-queue';
import { progressAt, walkPoint } from '../motion';
import { EPS, GIVE_UP_WAIT, HUT_CHECK_STEP } from './tuning';
import type { Eating, Leaving, SimData, Skiing, Walking } from './data';
import { liftAtTarget, rideInfo, walksToDescentTop, withinDistance } from './net-lookup';
import { arriveAt, setSkiPosition } from './paths';
import { partAtProgress } from './timing';
import { decrementIncomingAt, queueTailDistance, removeFromQueue, removeRider } from './registry';
import { hutNear, wantsHut } from './hut-reach';
import { scheduleNext, settle, walkArrival } from './schedule';
import { chooseAtMiddle, chooseAtTop } from './choice';
import { giveUp } from './mood';
import {
  applySkiMood,
  arriveFromDescent,
  decideAfterDescent,
  endEating,
  exitAtTop,
  finishRun,
  goToLift,
  joinQueue,
  leave,
  rerouteOrLeave,
  startEating,
  startRun,
} from './actions';

type Queueing = Extract<GuestActivity, { kind: 'queueing' }>;
type Riding = Extract<GuestActivity, { kind: 'riding' }>;

/** Alle Gäste, deren Weckzeit erreicht ist, in der Reihenfolge (Zeit, Nummer); neu geplante kommen im nächsten Schritt dran. */
export function processEvents(ctx: SimContext, data: SimData): void {
  const now = ctx.state.time;
  if (data.heap.nextWake > now) return;
  const due: QueueEntry[] = [];
  while (data.heap.nextWake <= now) {
    const entry = data.heap.pop();
    if (entry) due.push(entry);
  }
  for (const entry of due) {
    const guest = entry.guest;
    if (data.gens.get(guest) !== entry.gen || data.gone.has(guest)) continue;
    wakeGuest(ctx, data, guest);
    // Sicherung: hat niemand einen neuen Termin gesetzt, bleibt der Gast nicht liegen.
    if (data.gens.get(guest) === entry.gen && !data.gone.has(guest)) scheduleNext(ctx, data, guest, now);
  }
}

// ---------------------------------------------------------------- Ereignisse der Gäste

/** Ein Gast ist an der Reihe (seine Weckzeit ist erreicht): Verteiler nach Aktivität. */
function wakeGuest(ctx: SimContext, data: SimData, guest: Guest): void {
  const a = guest.activity;
  const now = ctx.state.time;
  switch (a.kind) {
    case 'walking':
      wakeWalking(ctx, data, guest, a, now);
      return;
    case 'queueing':
      wakeQueueing(ctx, data, guest, a, now);
      return;
    case 'riding':
      wakeRiding(ctx, data, guest, a, now);
      return;
    case 'skiing':
      wakeSkiing(ctx, data, guest, a, now);
      return;
    case 'eating':
      wakeEating(ctx, data, guest, a, now);
      return;
    case 'leaving':
      wakeLeaving(ctx, data, guest, a, now);
      return;
  }
}

/** Zu Fuß: an der Talstation anstellen, am Ziel neu entscheiden oder weitergehen. */
function wakeWalking(ctx: SimContext, data: SimData, guest: Guest, a: Walking, now: number): void {
  const here = walkPoint(a, guest.position, now);
  if (here) {
    guest.position.x = here.x;
    guest.position.z = here.z;
    guest.position.y = ctx.terrain.heightAt(here.x, here.z);
  }
  const lift = liftAtTarget(data.net, a.target);
  if (lift) {
    if (withinDistance(guest.position, lift.lift.bottom, queueTailDistance(data, lift.lift.id))) {
      decrementIncomingAt(data, lift.lift.id);
      joinQueue(ctx, data, guest, lift);
    } else scheduleNext(ctx, data, guest);
    return;
  }
  // Umschau-Ziel oder Talstation eines abgerissenen Lifts: dort neu entscheiden. Bergstation einer gerade gesperrten
  // Talfahrt: der Gast war auf dem Heimweg und sucht dort neu einen Weg ins Tal.
  if (now >= walkArrival(a, guest.position, now) - EPS) {
    arriveAt(ctx, guest, a.target);
    if (walksToDescentTop(data.net, a.target)) leave(ctx, data, guest);
    else rerouteOrLeave(ctx, data, guest);
  } else scheduleNext(ctx, data, guest);
}

/** In der Schlange: Lift weg, zu lange gewartet (aufgeben) oder weiter warten. */
function wakeQueueing(ctx: SimContext, data: SimData, guest: Guest, a: Queueing, now: number): void {
  if (!data.net.liftById.has(a.liftId)) {
    removeFromQueue(data, guest, a.liftId);
    decideAfterDescent(ctx, data, guest, a.liftId);
  } else if (now - a.since > GIVE_UP_WAIT) {
    removeFromQueue(data, guest, a.liftId);
    if (isDescentId(a.liftId)) {
      // An der Talfahrt aufgegeben: Der Gast war ohnehin auf dem Heimweg (kein Kunde verloren), deshalb ohne
      // Zufriedenheitsverlust und ohne Ereignis (sonst zeigte das HUD „Gäste geben wegen langer Wartezeit auf“ für
      // Bergauf-Schlangen). Zu Fuß weiter, ohne erneute Talweg-Suche.
      leave(ctx, data, guest, { noLift: true, avoid: a.liftId });
    } else {
      giveUp(ctx, guest, 'wait');
      // Wer aufgibt, geht heim (leave setzt departAt auf jetzt) und meidet diese Schlange.
      leave(ctx, data, guest, { avoid: a.liftId });
    }
  } else scheduleNext(ctx, data, guest);
}

/** Im Lift: Lift weg, Mittelstation passiert, oben bzw. bei der Talfahrt unten angekommen. */
function wakeRiding(ctx: SimContext, data: SimData, guest: Guest, a: Riding, now: number): void {
  const info = rideInfo(data.net, a.liftId);
  if (!info) {
    removeRider(data, a.liftId, guest);
    guest.position.y = ctx.terrain.heightAt(guest.position.x, guest.position.z);
    decideAfterDescent(ctx, data, guest, a.liftId);
    return;
  }
  if (a.since === undefined || a.until === undefined) {
    settle(ctx, data, guest);
    scheduleNext(ctx, data, guest);
    return;
  }
  const p = progressAt(a, now);
  const middleAt = info.middleProgress;
  const middle = info.lift.middle;
  // An der Mittelstation vorbei: aussteigen, wenn dort eine passende Piste gewählt wird.
  if (now < a.until && middleAt !== null && middle && a.progress < middleAt && p >= middleAt - EPS) {
    const piste = chooseAtMiddle(ctx, data, guest, info);
    if (piste) {
      removeRider(data, a.liftId, guest);
      guest.position = { x: middle.x, y: ctx.terrain.heightAt(middle.x, middle.z), z: middle.z };
      startRun(ctx, data, guest, piste);
      return;
    }
    // Weiter nach oben: ab hier gilt die Mittelstation als passiert.
    a.progress = Math.max(p, middleAt);
    a.since = now;
    scheduleNext(ctx, data, guest);
    return;
  }
  if (now < a.until) {
    scheduleNext(ctx, data, guest);
    return;
  }
  // Oben angekommen (bei der Talfahrt: an der Talstation, `info.lift.top`).
  removeRider(data, a.liftId, guest);
  const top = info.lift.top;
  guest.position = { x: top.x, y: ctx.terrain.heightAt(top.x, top.z), z: top.z };
  if (info.descent) {
    arriveFromDescent(ctx, data, guest, info);
    return;
  }
  // Heimgehende ohne passende Talabfahrt von hier folgen dem Talweg.
  if (exitAtTop(ctx, data, guest, info)) return;
  const choice = chooseAtTop(ctx, data, guest, info);
  if (choice?.kind === 'piste') {
    startRun(ctx, data, guest, choice.piste);
  } else if (choice?.kind === 'lift') {
    // Umstieg: zu Fuß zur Talstation des nächsten Lifts.
    goToLift(ctx, data, guest, choice.dest);
  } else {
    leave(ctx, data, guest);
  }
}

/** Auf der Piste: Strecke weg, unterwegs einkehren oder am Ende der Abfahrt weiter. */
function wakeSkiing(ctx: SimContext, data: SimData, guest: Guest, a: Skiing, now: number): void {
  const piste = data.net.pisteById.get(a.pisteId);
  if (!piste) {
    rerouteOrLeave(ctx, data, guest);
    return;
  }
  if (a.since === undefined || a.until === undefined) {
    settle(ctx, data, guest);
    scheduleNext(ctx, data, guest);
    return;
  }
  if (now < a.until) {
    const p = progressAt(a, now);
    if (piste.pisteIds.length > 1) a.part = partAtProgress(piste, p, a.part ?? 0);
    if (wantsHut(ctx, guest)) {
      setSkiPosition(ctx, guest, piste, p);
      const hut = hutNear(ctx, data, guest.position);
      if (hut) {
        applySkiMood(data, guest, piste, now - a.since);
        const resume: Eating['resume'] = { pisteId: a.pisteId, progress: p };
        if (a.part !== undefined) resume.part = a.part;
        startEating(ctx, data, guest, hut, resume);
        return;
      }
    }
    scheduleNext(ctx, data, guest, now + HUT_CHECK_STEP);
    return;
  }
  applySkiMood(data, guest, piste, a.until - a.since);
  finishRun(ctx, data, guest, piste);
}

/** Einkehr: Hütte weg, an der Hütte angekommen (Aufenthalt festlegen) oder fertig. */
function wakeEating(ctx: SimContext, data: SimData, guest: Guest, a: Eating, now: number): void {
  if (!ctx.state.huts.some((h) => h.id === a.hutId)) {
    endEating(ctx, data, guest, false);
    return;
  }
  if (a.until === null) {
    if (now >= walkArrival(a, guest.position, now) - EPS) {
      arriveAt(ctx, guest, a.target);
      a.until = now + ctx.rng.range(...hutStayRange(hutTypeById(ctx.state.huts, a.hutId)));
    }
    scheduleNext(ctx, data, guest);
    return;
  }
  if (now >= a.until) endEating(ctx, data, guest, true);
  else scheduleNext(ctx, data, guest);
}

/** Abreise: am Ziel angekommen, der Gast ist weg. */
function wakeLeaving(ctx: SimContext, data: SimData, guest: Guest, a: Leaving, now: number): void {
  if (now >= walkArrival(a, guest.position, now) - EPS) {
    arriveAt(ctx, guest, a.target);
    data.gone.add(guest);
  } else scheduleNext(ctx, data, guest);
}
