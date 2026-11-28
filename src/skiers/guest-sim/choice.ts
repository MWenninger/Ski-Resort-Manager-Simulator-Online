// Bewertung der Wahlmöglichkeiten (Können, Lift, Piste, Umstieg, Mittelstation, Talweg); ändert keine Aktivität; aus sim.ts herausgelöst (`liftCandidates`/`onlyWaitBlocks`).
import type { SimContext } from '../../core/game';
import { isInValley, walkUphillOk, withinConnectionRadius } from '../../core/connect';
import { conditionAppeal } from '../../core/piste-condition';
import { distance } from '../../core/geometry';
import type { Terrain } from '../../core/terrain';
import type { Guest, Id, SkillLevel, Vec2 } from '../../core/state';
import { pisteCapacity } from '../load';
import { destinationsFrom, PISTE_PREFERENCE, type Destination, type LiftInfo, type PisteInfo } from '../network';
import type { ExitStep } from '../valley-exit';
import { WALK_SPEED } from '../motion';
import type { SimData } from './data';
import { waitAt } from './registry';
import {
  areaCrowdFactor,
  crowdFactor,
  EXIT_SEARCH_WINDOW,
  expectedWait,
  MAX_WAIT,
  MIN_APPEAL,
  REPEAT_LIFT_WEIGHT,
  REPEAT_PISTE_WEIGHT,
  SKILL_WEIGHTS,
  TRANSFER_APPEAL,
  TRANSFER_WEIGHT,
  WAIT_TAU,
  WALK_TAU,
} from './tuning';

export function pickSkill(roll: number): SkillLevel {
  let sum = 0;
  for (const [skill, weight] of SKILL_WEIGHTS) {
    sum += weight;
    if (roll < sum) return skill;
  }
  return 'intermediate';
}

/**
 * Anziehung eines Lifts für einen Gast bei der Liftwahl im Tal und an Pistenenden (`chooseLift`, auch Zubringer-Wahl neuer
 * Gäste): das Gebiet, das der Lift direkt bedient (alle echten Pisten der Strecken ab Berg- und Mittelstation, jede einmal).
 * Mittel der passenden Pisten nach Platz (pisteCapacity) aus Vorliebe × Belegung (crowdFactor) × Zustand × Schlange am
 * Ende (bester endWaitFactor der Strecken über die Piste), mal areaCrowdFactor der Gesamtlast des Gebiets (areaLoad). Bis 1.6.15 zählte nur die beste
 * passende Strecke: ein Lift mit einer freien Piste wirkte frei, auch wenn das Gebiet dahinter überlief (Gondel mit
 * 13 Strecken ab der Mittelstation), und ein Lift mit lauter freien Pisten zog nicht mehr an als einer mit einer.
 * Ohne passende Piste (nur über Umstieg) TRANSFER_APPEAL. Das Mittel liegt nie unter MIN_APPEAL; der Gebietsfaktor kommt
 * danach (mit der Untergrenze dahinter wirkten ab rund 65 % Last alle Lifte gleich). Je Schritt, Lift und Können einmal gerechnet.
 */
export function liftAppeal(data: SimData, guest: Guest, info: LiftInfo): number {
  const key = `${info.lift.id}|${guest.skill}`;
  const known = data.appealMemo.get(key);
  if (known !== undefined) return known;
  const preference = PISTE_PREFERENCE[guest.skill];
  const routes = [...info.pistes, ...info.middlePistes];
  const endWait = new Map<Id, number>();
  for (const route of routes) {
    const factor = endWaitFactor(data, route);
    for (const id of route.pisteIds) endWait.set(id, Math.max(endWait.get(id) ?? 0, factor));
  }
  let weighted = 0;
  let room = 0;
  for (const [id, wait] of endWait) {
    const piste = data.pistes.get(id);
    const like = piste ? (preference[piste.difficulty] ?? 0) : 0;
    if (!piste || like <= 0) continue;
    const capacity = pisteCapacity(piste);
    weighted += capacity * like * crowdFactor(data.loads.get(id) ?? 0) * conditionAppeal(piste.condition) * wait;
    room += capacity;
  }
  const appeal = Math.max(MIN_APPEAL, room > 0 ? weighted / room : TRANSFER_APPEAL) * areaCrowdFactor(areaLoad(data, routes));
  data.appealMemo.set(key, appeal);
  return appeal;
}

/** Gesamtlast eines Gebiets: Gäste / Platz über alle echten Pisten der Strecken (jede einmal, Last je Piste aus `data.loads`). */
export function areaLoad(data: SimData, routes: readonly PisteInfo[]): number {
  const seen = new Set<Id>();
  let room = 0;
  let used = 0;
  for (const route of routes) {
    for (const id of route.pisteIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const piste = data.pistes.get(id);
      if (!piste) continue;
      const capacity = pisteCapacity(piste);
      room += capacity;
      used += capacity * (data.loads.get(id) ?? 0);
    }
  }
  return room > 0 ? used / room : 0;
}

/**
 * Gewichtete Optionen aus Liften, die für das Können passen und deren Schlange nicht zu lang ist. Mit `appeal`
 * zählt zusätzlich die Anziehung des Lifts (passende Pisten und ihre Belegung, siehe liftAppeal). Stehen mehrere
 * Optionen zur Wahl, wiegt der zuletzt gefahrene Lift (`Guest.lastLiftId`, auch sein Abschnitt ab der Mittelstation)
 * nur REPEAT_LIFT_WEIGHT; ein einziger Lift bleibt immer wählbar.
 */
export function liftOptions(
  data: SimData,
  guest: Guest,
  candidates: readonly Destination[],
  capacityFactor: (info: LiftInfo) => number,
  base: number,
  appeal = false,
): { item: Destination; weight: number }[] {
  const options: { item: Destination; weight: number }[] = [];
  for (const dest of candidates) {
    const { info } = dest;
    if (!info.suits[guest.skill] || info.lift.capacityPerMinute <= 0 || info.lift.speed <= 0) continue;
    const id = info.lift.id;
    const waiting = (data.queues.get(id)?.length ?? 0) + (data.incoming.get(id) ?? 0);
    const wait = expectedWait(waiting, info.lift.capacityPerMinute);
    if (wait > MAX_WAIT) continue;
    const walk = dest.length / WALK_SPEED;
    const attraction = appeal ? liftAppeal(data, guest, info) : 1;
    options.push({ item: dest, weight: base * capacityFactor(info) * attraction * Math.exp(-walk / WALK_TAU) * Math.exp(-wait / WAIT_TAU) });
  }
  const last = guest.lastLiftId;
  if (last === undefined || options.length < 2) return options;
  return options.map((o) => (o.item.info.baseId === last ? { ...o, weight: o.weight * REPEAT_LIFT_WEIGHT } : o));
}

/** Gewichtete Zufallswahl mit dem Seed-Zufall; null, wenn nichts zur Wahl steht. */
export function pickWeighted<T>(ctx: SimContext, options: readonly { item: T; weight: number }[]): T | null {
  const total = options.reduce((sum, option) => sum + option.weight, 0);
  if (options.length === 0 || total <= 0) return null;
  let roll = ctx.rng.next() * total;
  for (const option of options) {
    roll -= option.weight;
    if (roll < 0) return option.item;
  }
  return options[options.length - 1]?.item ?? null;
}

/**
 * R6: Gäste, die ihren Skitag am Berg beenden (Pistenende an Mittel- oder Talstation eines oberen Lifts, Schlange dort
 * aufgegeben, Hütte oben), laufen nicht quer über den Berg zum Parkplatz, sondern fahren erst ins Tal. Gesucht wird
 * eine Strecke, die im Verbindungsradius der Position beginnt (Höhenregel des Fußwegs `walkUphillOk`) und im Tal
 * endet; bevorzugt eine zum Können passende, sonst irgendeine. Am Ende der Abfahrt gilt der Gast als im Tal und
 * geht normal ab. Gibt es keine solche Strecke, bleibt es beim alten Weg. Kein neuer Zustand.
 */
export function valleyPistesNear(ctx: SimContext, data: SimData, here: Vec2): PisteInfo[] {
  const candidates: PisteInfo[] = [];
  for (const info of data.net.pisteById.values()) {
    if (!withinConnectionRadius(info.start, here) || !isInValley(ctx.terrain, info.end)) continue;
    if (!walkUphillOk(ctx.terrain, here, info.start)) continue;
    candidates.push(info);
  }
  return candidates;
}

/** Talweg-Suche noch erlaubt (höchstens EXIT_SEARCH_WINDOW nach dem Aufenthaltsende)? */
export function exitSearchOpen(ctx: SimContext, guest: Guest): boolean {
  return ctx.state.time - guest.departAt <= EXIT_SEARCH_WINDOW;
}

/**
 * Bester Schritt auf dem Talweg: kleinste Restzeit über den Schritt (`cost`) plus aktuelle Wartezeit am Einstieg
 * (`waitAt`), ohne Würfeln. Die Liste ist nach `cost` sortiert (stabil, feste Reihenfolge aus dem Netz); bei
 * Gleichstand gewinnt der frühere Eintrag.
 */
export function bestExitStep(data: SimData, steps: readonly ExitStep[]): ExitStep | null {
  let best: ExitStep | null = null;
  let bestValue = Infinity;
  for (const step of steps) {
    const value = step.cost + (step.kind === 'lift' ? waitAt(data, step.info) : 0);
    if (value < bestValue) {
      best = step;
      bestValue = value;
    }
  }
  return best;
}

/** Die Wahl an der Bergstation: eine Abfahrt oder der Umstieg zu einem anderen Lift. */
export type TopChoice = { kind: 'piste'; piste: PisteInfo } | { kind: 'lift'; dest: Destination };

/**
 * Wahl an der Bergstation: Pisten passend zum Können (gewichtet nach Vorliebe, mit etwas Zufall) und Umstiege
 * zu anderen Liften (wie eine Piste bewertet, siehe TRANSFER_WEIGHT, mit Gehzeit und Wartezeit), in einer gemeinsamen Zufallswahl.
 */
export function chooseAtTop(ctx: SimContext, data: SimData, guest: Guest, info: LiftInfo): TopChoice | null {
  const options = topOptions(data, guest, info);
  // Notfalls (z. B. passende Piste gerade abgerissen) irgendeine Piste ins Tal.
  if (options.length === 0) for (const piste of info.pistes) options.push({ item: { kind: 'piste', piste }, weight: 1 });
  return pickWeighted(ctx, options);
}

/** Pistenzustand einer Strecke: der schlechteste der beteiligten Pisten, je Schritt einmal gerechnet. */
export function routeCondition(data: SimData, piste: PisteInfo): number {
  const id = piste.piste.id;
  const known = data.conditionMemo.get(id);
  if (known !== undefined) return known;
  let condition = 100;
  for (const pisteId of piste.pisteIds) condition = Math.min(condition, data.pistes.get(pisteId)?.condition ?? 100);
  data.conditionMemo.set(id, condition);
  return condition;
}

/** Belegung einer Strecke: die vollste beteiligte Piste (die Last je Piste ist die ihres Pistenverbunds, siehe load.ts). */
export function routeLoad(data: SimData, piste: PisteInfo): number {
  let load = 0;
  for (const id of piste.pisteIds) load = Math.max(load, data.loads.get(id) ?? 0);
  return load;
}

/**
 * Faktor exp(−Wartezeit / WAIT_TAU) für die Schlange am Ende einer Strecke: am Einstieg im Verbindungsradius
 * des Endes, im Tal ohne solchen am Tal-Lift mit der kürzesten Wartezeit, sonst 1. So zählt bei jeder Abfahrt die
 * Schlange, in die sie führt, wie beim Umstieg die Schlange des Ziellifts. Führen alle Strecken zum selben Lift,
 * ändert der Faktor die Anteile nicht. Je Schritt und Strecke einmal gerechnet.
 */
export function endWaitFactor(data: SimData, piste: PisteInfo): number {
  const id = piste.piste.id;
  const known = data.endWaitMemo.get(id);
  if (known !== undefined) return known;
  const end = data.net.endLift.get(id);
  let wait = 0;
  if (end) wait = waitAt(data, end);
  else if (data.net.valleyLifts.length > 0) {
    wait = Infinity;
    for (const info of data.net.valleyLifts) wait = Math.min(wait, waitAt(data, info));
  }
  const factor = Number.isFinite(wait) ? Math.exp(-wait / WAIT_TAU) : 1;
  data.endWaitMemo.set(id, factor);
  return factor;
}

/**
 * Pisten passend zum Können mit Gewicht nach Vorliebe, Belegung (crowdFactor), Zustand und Schlange am Ende
 * (endWaitFactor); die zuletzt gefahrene ist weniger beliebt, wenn es Alternativen gibt.
 */
export function pisteOptions(data: SimData, guest: Guest, pistes: readonly PisteInfo[]): { item: PisteInfo; weight: number }[] {
  const preference = PISTE_PREFERENCE[guest.skill];
  let candidates = pistes.map((piste) => ({
    item: piste,
    weight: (preference[piste.piste.difficulty] ?? 0) * crowdFactor(routeLoad(data, piste)) * conditionAppeal(routeCondition(data, piste)) * endWaitFactor(data, piste),
  }));
  candidates = candidates.filter((c) => c.weight > 0);
  if (guest.lastPisteId !== undefined && candidates.length > 1) {
    candidates = candidates.map((c) => (c.item.piste.id === guest.lastPisteId ? { ...c, weight: c.weight * REPEAT_PISTE_WEIGHT } : c));
  }
  return candidates;
}

/** Optionen an der Bergstation: Pisten und Umstiege (ohne Notfall-Auswahl). */
export function topOptions(data: SimData, guest: Guest, info: LiftInfo): { item: TopChoice; weight: number }[] {
  const options: { item: TopChoice; weight: number }[] = pisteOptions(data, guest, info.pistes).map((c) => ({ item: { kind: 'piste', piste: c.item }, weight: c.weight }));
  for (const option of liftOptions(data, guest, info.transfers.map((t) => ({ info: t.to, length: t.length })), (to) => transferAppeal(data, guest, to), TRANSFER_WEIGHT)) {
    options.push({ item: { kind: 'lift', dest: option.item }, weight: option.weight });
  }
  return options;
}

/**
 * Anziehung eines Umstiegs: die beste passende Strecke am Ziellift (Berg- und Mittelstation) nach Vorliebe,
 * Belegung und Zustand, also so viel wie eine Piste. Ohne eigene passende Piste dort (nur über einen weiteren Umstieg)
 * TRANSFER_APPEAL; nie unter MIN_APPEAL.
 */
export function transferAppeal(data: SimData, guest: Guest, info: LiftInfo): number {
  let best = 0;
  for (const option of pisteOptions(data, guest, info.pistes)) best = Math.max(best, option.weight);
  for (const option of pisteOptions(data, guest, info.middlePistes)) best = Math.max(best, option.weight);
  if (best <= 0) best = TRANSFER_APPEAL;
  return Math.max(MIN_APPEAL, best);
}

/**
 * Ausstieg an der Mittelstation: gemeinsame Zufallswahl aus den passenden Pisten ab der Mittelstation und dem
 * Weiterfahren, das so viel wiegt wie alle Optionen an der Bergstation zusammen (Pisten und Umstiege). Beide Seiten
 * zählen zusätzlich mit areaCrowdFactor der Gesamtlast ihres Gebiets (Pisten ab Mittel- bzw. Bergstation): ist oben
 * alles voll, bleiben mehr Gäste unten (seit 1.6.16).
 * Gibt die Piste zurück, auf der der Gast aussteigt, oder null (weiterfahren).
 */
export function chooseAtMiddle(ctx: SimContext, data: SimData, guest: Guest, info: LiftInfo): PisteInfo | null {
  const middle = pisteOptions(data, guest, info.middlePistes);
  if (middle.length === 0) return null;
  const stay = topOptions(data, guest, info).reduce((sum, option) => sum + option.weight, 0) * areaCrowdFactor(areaLoad(data, info.pistes));
  const below = areaCrowdFactor(areaLoad(data, info.middlePistes));
  const options: { item: PisteInfo | null; weight: number }[] = [...middle.map((o) => ({ item: o.item, weight: o.weight * below })), { item: null, weight: stay }];
  return pickWeighted(ctx, options);
}

/** Lifte, die ein Gast ansteuern kann: neue Gäste (noch keine Abfahrt) nur Zubringer, alle anderen die zu Fuß erreichbaren. */
export function liftCandidates(data: SimData, terrain: Terrain, guest: Guest): Destination[] {
  const here: Vec2 = { x: guest.position.x, z: guest.position.z };
  // Neue Gäste nehmen nur Zubringer und gehen vom Parkplatz geradeaus zur Talstation.
  return guest.runs === 0
    ? data.net.lifts
        .filter((info) => info.lift.feeder)
        .map((info) => ({ info, length: distance(here, info.lift.bottom) }))
    : destinationsFrom(data.net, terrain, here);
}

/** Gäbe es einen für das Können passenden Lift, der nur wegen der erwarteten Wartezeit (über MAX_WAIT) ausfiel? (ohne Zufall) */
export function onlyWaitBlocks(data: SimData, terrain: Terrain, guest: Guest): boolean {
  return liftCandidates(data, terrain, guest).some(({ info }) => {
    if (!info.suits[guest.skill] || info.lift.capacityPerMinute <= 0 || info.lift.speed <= 0) return false;
    const waiting = (data.queues.get(info.lift.id)?.length ?? 0) + (data.incoming.get(info.lift.id) ?? 0);
    return expectedWait(waiting, info.lift.capacityPerMinute) > MAX_WAIT;
  });
}
