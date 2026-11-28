// Weckzeiten der Gäste: Ereignis-Warteschlange füttern, Weckzeit aus der Aktivität, fehlende Zeitfelder ergänzen; aus sim.ts herausgelöst.
import type { SimContext } from '../../core/game';
import type { Guest, Vec2 } from '../../core/state';
import { idNumber } from '../event-queue';
import { ARRIVE_DISTANCE, timeAtProgress, WALK_SPEED } from '../motion';
import type { Eating, Leaving, SimData, Walking } from './data';
import { nextHutCheck } from './hut-reach';
import { liftAtTarget, rideInfo } from './net-lookup';
import { queueTailDistance } from './registry';
import { nextPartTime, partAtProgress, rideSeconds, runSeconds } from './timing';
import { GIVE_UP_WAIT } from './tuning';

// ---------------------------------------------------------------- Weckzeiten

/** Wer GIVE_UP_WAIT ansteht, wird kurz danach geweckt (Spielsekunden), damit die Grenze sicher überschritten ist. */
const GIVE_UP_DELAY = 1e-3;

export function setWake(data: SimData, guest: Guest, wake: number): void {
  guest.wake = wake;
  const gen = (data.gens.get(guest) ?? 0) + 1;
  data.gens.set(guest, gen);
  data.heap.push({ wake, num: idNumber(guest.id), guest, gen });
}

/** Legt fest, wann der Gast das nächste Mal angesehen wird (nach jedem Wechsel der Aktivität). `from`: frühester Zeitpunkt der nächsten Hütten-Prüfung. */
export function scheduleNext(ctx: SimContext, data: SimData, guest: Guest, from: number = ctx.state.time): void {
  setWake(data, guest, wakeTime(ctx, data, guest, from));
}

/** Weckzeit aus der Aktivität: Ankunft, Ende der Fahrt, Teilpisten-Grenze, Hütte, Aufgeben. */
export function wakeTime(ctx: SimContext, data: SimData, guest: Guest, from: number): number {
  const a = guest.activity;
  const now = ctx.state.time;
  switch (a.kind) {
    case 'walking': {
      const lift = liftAtTarget(data.net, a.target);
      // Zum Lift: bis ans Ende der Schlange; sonst bis zum Ziel.
      return walkArrival(a, guest.position, now, lift ? queueTailDistance(data, lift.lift.id) : ARRIVE_DISTANCE);
    }
    case 'queueing':
      return a.since + GIVE_UP_WAIT + GIVE_UP_DELAY;
    case 'riding': {
      const info = rideInfo(data.net, a.liftId);
      if (!info || a.since === undefined || a.until === undefined) return now;
      const middleAt = info.middleProgress;
      if (middleAt !== null && a.progress < middleAt) return Math.min(a.until, timeAtProgress({ ...a, since: a.since, until: a.until }, middleAt));
      return a.until;
    }
    case 'skiing': {
      const info = data.net.pisteById.get(a.pisteId);
      if (!info || a.since === undefined || a.until === undefined) return now;
      let wake = a.until;
      const part = nextPartTime(a, info);
      if (part < wake) wake = part;
      const hut = nextHutCheck(ctx, data, guest, a, info, from);
      if (hut < wake) wake = hut;
      return wake;
    }
    case 'eating': {
      if (a.until !== null) return a.until;
      return walkArrival(a, guest.position, now);
    }
    case 'leaving':
      return walkArrival(a, guest.position, now);
  }
}

/** Zeit, zu der ein Gehender sein Ziel erreicht (auf `stop` heran, sonst ARRIVE_DISTANCE). */
export function walkArrival(a: Walking | Leaving | Eating, fallback: Vec2, now: number, stop: number = ARRIVE_DISTANCE): number {
  const origin = a.from ?? fallback;
  const total = Math.hypot(a.target.x - origin.x, a.target.z - origin.z);
  return (a.since ?? now) + Math.max(0, total - stop) / WALK_SPEED;
}

/** Fehlende Zeitfelder einer von außen eingefügten Aktivität ergänzen (Beginn jetzt). */
export function settle(ctx: SimContext, data: SimData, guest: Guest): void {
  const a = guest.activity;
  const now = ctx.state.time;
  switch (a.kind) {
    case 'walking':
    case 'leaving':
    case 'eating':
      a.from ??= { x: guest.position.x, z: guest.position.z };
      a.since ??= now;
      return;
    case 'riding': {
      a.since ??= now;
      if (a.until === undefined) {
        const info = rideInfo(data.net, a.liftId);
        a.until = now + (info ? rideSeconds(info, a.progress) : 0);
      }
      return;
    }
    case 'skiing': {
      a.since ??= now;
      const info = data.net.pisteById.get(a.pisteId);
      if (info && a.until === undefined) a.until = now + runSeconds(ctx, guest, info, a.progress);
      if (a.until === undefined) a.until = now;
      if (info && info.pisteIds.length > 1 && a.part === undefined) a.part = partAtProgress(info, a.progress);
      return;
    }
    case 'queueing':
      return;
  }
}
