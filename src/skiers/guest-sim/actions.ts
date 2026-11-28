// Aktivitätswechsel der Gäste (Lift wählen, gehen, anstellen, abfahren, einkehren, abreisen, Talweg); die Funktionen rufen
// sich gegenseitig auf und liegen deshalb in einer Datei; aus sim.ts herausgelöst.
import type { SimContext } from '../../core/game';
import { isInValley } from '../../core/connect';
import { distance, polylineLength } from '../../core/geometry';
import { hotelDoor } from '../../core/hotel';
import type { Guest, Hut, Id, Vec2 } from '../../core/state';
import { conditionMoodLoss, wearPiste } from '../../core/piste-condition';
import { hutSpend, hutTypeById } from '../../core/huts';
import { isDescentId } from '../../core/lift-ids';
import { hashUnit } from '../../core/hash';
import { suitsSkill, type Destination, type LiftInfo, type PisteInfo } from '../network';
import { buildExitPlan, exitStepsAt, exitStepsAtTop, pisteReachesValley, type ExitStep } from '../valley-exit';
import { EPS, HUT_SEAT_RADIUS_MIN, HUT_SEAT_RADIUS_SPAN, MOOD_HUT_GAIN, MOOD_RUN_GAIN, MOOD_VARIETY_GAIN } from './tuning';
import type { Eating, SimData, Skiing } from './data';
import { setSkiPosition } from './paths';
import { runSeconds } from './timing';
import { insertQueued, queueTailDistance } from './registry';
import { scheduleNext } from './schedule';
import {
  bestExitStep,
  exitSearchOpen,
  liftCandidates,
  liftOptions,
  onlyWaitBlocks,
  pickWeighted,
  pisteOptions,
  routeCondition,
  valleyPistesNear,
} from './choice';
import { addMood, giveUp } from './mood';

/**
 * Wählt per gewichteter Zufallswahl (Seed-Zufall) einen Lift mit passender Piste oben. Neue Gäste (noch keine
 * Abfahrt) starten nur an Zubringern, alle anderen nehmen die zu Fuß erreichbaren Lifte. Gewichte siehe WALK_TAU.
 * Gibt false zurück, wenn es keinen gibt (dann muss der Aufrufer den Gast anders schicken).
 */
export function chooseLift(ctx: SimContext, data: SimData, guest: Guest): boolean {
  const { terrain } = ctx;
  const candidates = liftCandidates(data, terrain, guest);
  // Gewicht nach Kapazität (auch nach einer Abfahrt): ein Lift, der doppelt so viele befördert,
  // bekommt doppelt so viele Gäste, statt dass alle zum nächsten oder zum Lift mit den meisten Pisten laufen.
  const options = liftOptions(data, guest, candidates, (info) => info.lift.capacityPerMinute, 1, true);
  const choice = pickWeighted(ctx, options);
  if (!choice) return false;
  goToLift(ctx, data, guest, choice);
  return true;
}

/** Zur Talstation gehen bzw. sich gleich anstellen, wenn man schon dort ist. */
export function goToLift(ctx: SimContext, data: SimData, guest: Guest, dest: Destination): void {
  const best = dest.info;
  const here: Vec2 = { x: guest.position.x, z: guest.position.z };
  const bottom = best.lift.bottom;
  if (distance(here, bottom) <= queueTailDistance(data, best.lift.id)) joinQueue(ctx, data, guest, best);
  else {
    startWalk(ctx, data, guest, { x: bottom.x, z: bottom.z });
    data.incoming.set(best.lift.id, (data.incoming.get(best.lift.id) ?? 0) + 1);
  }
}

/** Beginnt einen Fußweg von der aktuellen Position zum Ziel. */
export function startWalk(ctx: SimContext, data: SimData, guest: Guest, target: Vec2): void {
  guest.activity = { kind: 'walking', target, from: { x: guest.position.x, z: guest.position.z }, since: ctx.state.time };
  scheduleNext(ctx, data, guest);
}

export function rerouteOrLeave(ctx: SimContext, data: SimData, guest: Guest): void {
  if (chooseLift(ctx, data, guest)) return;
  // Wer nach seiner Aufenthaltszeit geht, hat nicht aufgegeben.
  if (ctx.state.time < guest.departAt) giveUp(ctx, guest, onlyWaitBlocks(data, ctx.terrain, guest) ? 'wait' : 'nothingSuitable');
  leave(ctx, data, guest);
}

/**
 * Gast hat seinen Einstieg verloren (Lift abgerissen, Talfahrt gesperrt): wer an bzw. in der Talfahrt war, wollte heim
 * und reist ab; alle anderen entscheiden neu wie bisher.
 */
export function decideAfterDescent(ctx: SimContext, data: SimData, guest: Guest, liftId: Id): void {
  if (isDescentId(liftId)) leave(ctx, data, guest);
  else rerouteOrLeave(ctx, data, guest);
}

/** Ankunft der Talfahrt an der Talstation: im Tal direkt zum Ausgang, sonst (gestapelte Gondeln) weiter über leave(). */
export function arriveFromDescent(ctx: SimContext, data: SimData, guest: Guest, info: LiftInfo): void {
  if (isInValley(ctx.terrain, info.lift.top)) walkToExit(ctx, data, guest);
  else leave(ctx, data, guest);
}

/** R6-Wahl unter den Strecken ins Tal (`valleyPistesNear`): nach Vorliebe gewichtet, sonst irgendeine. */
export function descendToValley(ctx: SimContext, data: SimData, guest: Guest, candidates: readonly PisteInfo[]): boolean {
  if (candidates.length === 0) return false;
  let options = pisteOptions(data, guest, candidates);
  if (options.length === 0) options = candidates.map((item) => ({ item, weight: 1 }));
  const piste = pickWeighted(ctx, options);
  if (!piste) return false;
  startRun(ctx, data, guest, piste);
  return true;
}

/** Wie ein Gast das Gebiet verlässt: `noLift` ohne Talweg-Suche (Aufgeben an der Talfahrt), `avoid` meidet diesen Einstieg. */
export interface LeaveOptions {
  readonly noLift?: boolean;
  readonly avoid?: Id;
}

/**
 * Abreise (Regel B.4): wer hier ankommt, geht heim (`departAt` sinkt auf jetzt, falls später; kein neues Feld).
 * Reihenfolge: im Tal direkt zum Ausgang; sonst eine passende Strecke ins Tal ab hier (R6, Wahl wie bisher, sobald
 * mindestens eine passende dabei ist); sonst die Talweg-Suche (`followExitPath`); sonst R6 mit beliebiger Strecke; sonst
 * als letzter Rückfall der gerade Fußweg. Gebiete mit passender Talabfahrt in Reichweite verhalten sich wie vorher.
 */
export function leave(ctx: SimContext, data: SimData, guest: Guest, opts: LeaveOptions = {}): void {
  const now = ctx.state.time;
  if (guest.departAt > now) guest.departAt = now;
  const here: Vec2 = { x: guest.position.x, z: guest.position.z };
  if (isInValley(ctx.terrain, here)) {
    walkToExit(ctx, data, guest);
    return;
  }
  const candidates = valleyPistesNear(ctx, data, here);
  const suited = candidates.some((p) => suitsSkill(guest.skill, p.piste.difficulty));
  if (suited && descendToValley(ctx, data, guest, candidates)) return;
  if (!opts.noLift && exitSearchOpen(ctx, guest) && followExitPath(ctx, data, guest, here, opts.avoid)) return;
  if (!suited && descendToValley(ctx, data, guest, candidates)) return;
  walkToExit(ctx, data, guest);
}

/** Schritt ausführen: zum Einstieg gehen bzw. anstellen, oder die Strecke fahren. */
export function takeExitStep(ctx: SimContext, data: SimData, guest: Guest, step: ExitStep): void {
  if (step.kind === 'lift') goToLift(ctx, data, guest, { info: step.info, length: step.length });
  else startRun(ctx, data, guest, step.piste);
}

/**
 * Talweg-Suche an einem beliebigen Punkt (Pistenende, nach dem Aufgeben, Hütte): Schritte aus dem Talweg-Plan
 * (`exitStepsAt`), ohne den Einstieg `avoid`. Erlaubt sind nur Schritte, deren Restzeit danach höchstens die beste
 * Restzeit ab hier ist (kleinstes `cost`): die Wartezeit darf die Wahl unter gleich guten Wegen verschieben, aber nie
 * auf einen Einstieg mit größerer Restzeit (sonst könnten lange Schlangen den Gast im Kreis schicken). Zusammen mit
 * `exitStepsAtTop` (echt kleinere Restzeit) sinkt die Restzeit so über den ganzen Heimweg.
 */
export function followExitPath(ctx: SimContext, data: SimData, guest: Guest, here: Vec2, avoid: Id | undefined): boolean {
  const plan = buildExitPlan(data.net, ctx.terrain);
  let steps = exitStepsAt(plan, data.net, ctx.terrain, here, guest.skill);
  if (avoid !== undefined) steps = steps.filter((s) => s.kind !== 'lift' || s.info.lift.id !== avoid);
  const first = steps[0];
  if (!first) return false;
  const bound = first.cost + EPS;
  const step = bestExitStep(
    data,
    steps.filter((s) => s.rest <= bound),
  );
  if (!step) return false;
  takeExitStep(ctx, data, guest, step);
  return true;
}

/**
 * Ankunft oben bei Heimgehenden (Regel B.6): Endet von dieser Bergstation keine passende Strecke im Tal, folgt der Gast
 * dem Talweg (`exitStepsAtTop`, nur echt kleinere Restzeit). Gibt false zurück, wenn es dabei bleibt wie bisher
 * (`chooseAtTop`): tagsüber, mit passender Talabfahrt, nach dem Suchfenster oder ohne Talweg.
 */
export function exitAtTop(ctx: SimContext, data: SimData, guest: Guest, info: LiftInfo): boolean {
  if (ctx.state.time < guest.departAt || !exitSearchOpen(ctx, guest)) return false;
  if (pisteReachesValley(info, guest.skill, ctx.terrain)) return false;
  const plan = buildExitPlan(data.net, ctx.terrain);
  const step = bestExitStep(data, exitStepsAtTop(plan, data.net, ctx.terrain, info, guest.skill));
  if (!step) return false;
  takeExitStep(ctx, data, guest, step);
  return true;
}

/** Geradeaus zum Ausgang: Hotelgäste zu ihrem Hotel (ist es abgerissen, zum Parkplatz), Tagesgäste zum Parkplatz. */
export function walkToExit(ctx: SimContext, data: SimData, guest: Guest): void {
  const hotel = guest.hotelId !== undefined ? ctx.state.hotels.find((h) => h.id === guest.hotelId) : undefined;
  const exit = hotel ? hotelDoor(hotel) : (ctx.state.parking?.position ?? ctx.terrain.arrival);
  guest.activity = { kind: 'leaving', target: { x: exit.x, z: exit.z }, from: { x: guest.position.x, z: guest.position.z }, since: ctx.state.time };
  scheduleNext(ctx, data, guest);
}

export function joinQueue(ctx: SimContext, data: SimData, guest: Guest, info: LiftInfo): void {
  guest.activity = { kind: 'queueing', liftId: info.lift.id, since: ctx.state.time };
  insertQueued(data, info.lift.id, guest);
  scheduleNext(ctx, data, guest);
}

/** Beginnt eine Abfahrt am Anfang der Strecke. */
export function startRun(ctx: SimContext, data: SimData, guest: Guest, piste: PisteInfo): void {
  if (guest.lastPisteId !== undefined && guest.lastPisteId !== piste.piste.id) addMood(guest, MOOD_VARIETY_GAIN);
  guest.lastPisteId = piste.piste.id;
  beginSkiing(ctx, data, guest, piste, 0, 0);
}

/** Setzt den Gast auf die Strecke (ab `progress`, Teilpiste `part`) und plant das Ende der Abfahrt. */
export function beginSkiing(ctx: SimContext, data: SimData, guest: Guest, piste: PisteInfo, progress: number, part: number): void {
  const now = ctx.state.time;
  const activity: Skiing = { kind: 'skiing', pisteId: piste.piste.id, progress, since: now, until: now + runSeconds(ctx, guest, piste, progress) };
  if (piste.pisteIds.length > 1) activity.part = part;
  guest.activity = activity;
  setSkiPosition(ctx, guest, piste, progress);
  scheduleNext(ctx, data, guest);
}

/** Schlechter Pistenzustand drückt die Stimmung, als Summe über die gefahrene Zeit; bei gutem Zustand (ab 70) entfällt die Rechnung. */
export function applySkiMood(data: SimData, guest: Guest, piste: PisteInfo, seconds: number): void {
  const moodLoss = conditionMoodLoss(routeCondition(data, piste));
  if (moodLoss > 0 && seconds > 0) addMood(guest, (-moodLoss * seconds) / 60);
}

export function finishRun(ctx: SimContext, data: SimData, guest: Guest, piste: PisteInfo): void {
  const end = piste.end;
  guest.position = { x: end.x, y: ctx.terrain.heightAt(end.x, end.z), z: end.z };
  guest.runs++;
  addMood(guest, MOOD_RUN_GAIN);
  for (const [index, pisteId] of piste.pisteIds.entries()) {
    ctx.events.emit({ type: 'guestFinishedRun', guestId: guest.id, pisteId });
    // Verschleiß je beendeter Abfahrt nach befahrener Fläche: jede beteiligte Piste nur mit dem Anteil, der
    // auf ihr gefahren wurde. Der Zustand ändert sich erst im nächsten Schritt in den Wahlen.
    const worn = data.pistes.get(pisteId);
    if (!worn) continue;
    const full = piste.pisteIds.length === 1 ? 1 : (piste.partLengths[index] ?? 0) / Math.max(1, polylineLength(worn.points));
    wearPiste(worn, Math.min(1, Math.max(0, full)));
  }
  if (ctx.state.time >= guest.departAt) leave(ctx, data, guest);
  else rerouteOrLeave(ctx, data, guest);
}

export function startEating(ctx: SimContext, data: SimData, guest: Guest, hut: Hut, resume: Eating['resume']): void {
  // Jeder Gast steht an einer eigenen Stelle neben der Hütte.
  const angle = hashUnit(guest.id, 'hutAngle') * Math.PI * 2;
  const radius = HUT_SEAT_RADIUS_MIN + hashUnit(guest.id, 'hutRadius') * HUT_SEAT_RADIUS_SPAN;
  const target = { x: hut.position.x + Math.cos(angle) * radius, z: hut.position.z + Math.sin(angle) * radius };
  guest.activity = { kind: 'eating', hutId: hut.id, target, until: null, resume, from: { x: guest.position.x, z: guest.position.z }, since: ctx.state.time };
  data.eaters.set(hut.id, (data.eaters.get(hut.id) ?? 0) + 1);
  scheduleNext(ctx, data, guest);
}

/** Ende der Einkehr: bezahlen (wenn die Hütte noch steht), Stimmung heben, dann weiterfahren oder neu entscheiden. */
export function endEating(ctx: SimContext, data: SimData, guest: Guest, paid: boolean): void {
  const a = guest.activity;
  if (a.kind !== 'eating') return;
  const seated = (data.eaters.get(a.hutId) ?? 0) - 1;
  if (seated > 0) data.eaters.set(a.hutId, seated);
  else data.eaters.delete(a.hutId);
  guest.ate = true;
  if (paid) {
    addMood(guest, MOOD_HUT_GAIN);
    ctx.events.emit({ type: 'hutVisited', guestId: guest.id, hutId: a.hutId, income: hutSpend(hutTypeById(ctx.state.huts, a.hutId)) });
  }
  const piste = a.resume ? data.net.pisteById.get(a.resume.pisteId) : undefined;
  if (a.resume && piste) {
    beginSkiing(ctx, data, guest, piste, a.resume.progress, a.resume.part ?? 0);
    return;
  }
  guest.position.y = ctx.terrain.heightAt(guest.position.x, guest.position.z);
  if (ctx.state.time >= guest.departAt) leave(ctx, data, guest);
  else rerouteOrLeave(ctx, data, guest);
}
