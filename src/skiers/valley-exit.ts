// Talweg der Heimgehenden: ein statischer Plan je Netz, der für jeden Einstieg
// (Lift bergauf, Abschnitt ab der Mittelstation, Talfahrt einer Gondel) und jedes Können die Restzeit bis ins Tal angibt,
// und die erlaubten Schritte an einer Bergstation oder einem beliebigen Punkt. Reine Funktionen, kein Three.js, kein DOM.
// Die Entscheidung (Restzeit plus aktuelle Wartezeit, Minimum ohne Würfeln) trifft die Simulation.
import { canTransfer, isInValley, walkUphillOk, withinConnectionRadius } from '../core/connect';
import { distance } from '../core/geometry';
import { SKILLS, type Id, type SkillLevel, type Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { WALK_SPEED } from './motion';
import { SKI_SPEED } from './guest-sim/tuning';
import { reachableLifts, suitsSkill, type LiftInfo, type Network, type PisteInfo } from './network';

/**
 * Richttempo auf der Piste (m/s) je Können für den Talweg: die Mitte der Spanne `SKI_SPEED` (guest-sim/tuning.ts;
 * 2,5–4, 4–6, 5,5–8, also 3,25, 5 und 6,75). Bewusst eine Schätzung ohne Gefälle und ohne Eigenheiten des Gastes.
 */
const midSpeed = (skill: SkillLevel): number => (SKI_SPEED[skill][0] + SKI_SPEED[skill][1]) / 2;
const EXIT_SKI_SPEED: Readonly<Record<SkillLevel, number>> = {
  beginner: midSpeed('beginner'),
  intermediate: midSpeed('intermediate'),
  expert: midSpeed('expert'),
};
/** Aufschlag (s) für eine Strecke, die nicht zum Können passt: nur, wenn es gar nicht anders geht. */
export const EXIT_UNSUITED_PENALTY = 3600;

/** Restzeit (s) je Können; Infinity = kein Weg ins Tal. */
export type ExitRest = Readonly<Record<SkillLevel, number>>;

export interface ExitPlan {
  /** Restzeit ins Tal ab dem Einstieg (Schlange am Einstieg, ohne Wartezeit) nach Einstiegs-Id. */
  readonly rest: ReadonlyMap<Id, ExitRest>;
}

/**
 * Ein Schritt auf dem Talweg. `cost` ist die ganze Restzeit über diesen Schritt (Zeit des Schritts plus Restzeit
 * danach), `rest` die Restzeit danach (am Pistenende bzw. am Einstieg, ohne Wartezeit). Die Simulation addiert die
 * aktuelle Wartezeit und nimmt das Minimum.
 */
export type ExitStep =
  | { readonly kind: 'piste'; readonly piste: PisteInfo; readonly cost: number; readonly rest: number }
  | { readonly kind: 'lift'; readonly info: LiftInfo; readonly length: number; readonly cost: number; readonly rest: number };

const NO_WAY: ExitRest = { beginner: Infinity, intermediate: Infinity, expert: Infinity };

/** Fahrzeit (s) über die ganze Fahrlinie; Infinity bei stehendem Lift. */
function rideTime(info: LiftInfo): number {
  return info.lift.speed > 0 ? info.cableLength / info.lift.speed : Infinity;
}

/** Abfahrtszeit (s) einer Strecke im Richttempo, mit Aufschlag, wenn sie nicht zum Können passt. */
export function exitPisteTime(piste: PisteInfo, skill: SkillLevel): number {
  return piste.length / EXIT_SKI_SPEED[skill] + (suitsSkill(skill, piste.piste.difficulty) ? 0 : EXIT_UNSUITED_PENALTY);
}

/** Talfahrten, zu denen man von diesem Punkt (Bergstation, Pistenende) hinübergehen kann (Höhenregel wie beim Umstieg). */
function descentsNear(net: Network, terrain: Terrain, point: Vec2): LiftInfo[] {
  return net.descents.filter((d) => canTransfer(terrain, point, d.lift.bottom));
}

/** Einstiege, die von einem Punkt aus zu Fuß erreichbar sind: Lifte bergauf wie im Netz (`reachableLifts`) und Talfahrten. */
function entriesAt(net: Network, terrain: Terrain, point: Vec2): LiftInfo[] {
  return [...reachableLifts(net, terrain, point), ...descentsNear(net, terrain, point)];
}

type Values = ReadonlyMap<Id, ExitRest>;

function valueOf(values: Values, id: Id, skill: SkillLevel): number {
  return values.get(id)?.[skill] ?? Infinity;
}

/** Restzeit ab einem Punkt: im Tal 0, sonst der beste Einstieg in Reichweite (Gehzeit plus dessen Restzeit). */
function restAtPoint(values: Values, net: Network, terrain: Terrain, point: Vec2, skill: SkillLevel): number {
  if (isInValley(terrain, point)) return 0;
  let best = Infinity;
  for (const entry of entriesAt(net, terrain, point)) {
    const cost = distance(point, entry.lift.bottom) / WALK_SPEED + valueOf(values, entry.lift.id, skill);
    if (cost < best) best = cost;
  }
  return best;
}

/** Restzeit an der Bergstation eines Einstiegs bergauf: Pisten, Umstiege, Talfahrten (auch die eigene der Gondel). */
function restAtTop(values: Values, net: Network, terrain: Terrain, info: LiftInfo, skill: SkillLevel): number {
  let best = Infinity;
  for (const piste of info.pistes) {
    const cost = exitPisteTime(piste, skill) + restAtPoint(values, net, terrain, piste.end, skill);
    if (cost < best) best = cost;
  }
  for (const link of info.transfers) {
    const cost = link.length / WALK_SPEED + valueOf(values, link.to.lift.id, skill);
    if (cost < best) best = cost;
  }
  for (const d of descentsNear(net, terrain, info.lift.top)) {
    const cost = distance(info.lift.top, d.lift.bottom) / WALK_SPEED + valueOf(values, d.lift.id, skill);
    if (cost < best) best = cost;
  }
  return best;
}

/** Restzeit ab einem Einstieg aus den aktuellen Werten der anderen (ein Schritt der Relaxation). */
function entryValue(values: Values, net: Network, terrain: Terrain, info: LiftInfo, skill: SkillLevel): number {
  const ride = rideTime(info);
  // Talfahrt: Fahrzeit plus Weg ab der Talstation (`lift.top` der Kopie); im Tal 0.
  if (info.descent) return ride + restAtPoint(values, net, terrain, info.lift.top, skill);
  let best = ride + restAtTop(values, net, terrain, info, skill);
  if (info.middleProgress !== null && info.middlePistes.length > 0) {
    const toMiddle = ride * info.middleProgress;
    for (const piste of info.middlePistes) {
      const cost = toMiddle + exitPisteTime(piste, skill) + restAtPoint(values, net, terrain, piste.end, skill);
      if (cost < best) best = cost;
    }
  }
  return best;
}

const plans = new WeakMap<Network, ExitPlan>();

/**
 * Talweg-Plan des Netzes: Restzeit ins Tal je Einstieg und Können. Relaxation (Bellman-Ford, alle Zeiten positiv)
 * in fester Reihenfolge (`boardable`, dann `descents`), bis sich nichts mehr ändert, höchstens N + 1 Runden.
 * Zwischengespeichert je Netz (ein neues Netz entsteht, wenn sich Bauten oder Gelände ändern).
 */
export function buildExitPlan(net: Network, terrain: Terrain): ExitPlan {
  const cached = plans.get(net);
  if (cached) return cached;
  const entries = [...net.boardable, ...net.descents];
  const values = new Map<Id, Record<SkillLevel, number>>(entries.map((info) => [info.lift.id, { ...NO_WAY }]));
  for (let round = 0, changed = true; changed && round <= entries.length; round++) {
    changed = false;
    for (const info of entries) {
      const own = values.get(info.lift.id);
      if (!own) continue;
      for (const skill of SKILLS) {
        const value = entryValue(values, net, terrain, info, skill);
        if (value < own[skill]) {
          own[skill] = value;
          changed = true;
        }
      }
    }
  }
  const plan: ExitPlan = { rest: values };
  plans.set(net, plan);
  return plan;
}

/** Restzeit ins Tal ab einem Einstieg (ohne Wartezeit); Infinity ohne Weg oder bei unbekannter Id. */
export function exitRest(plan: ExitPlan, id: Id, skill: SkillLevel): number {
  return plan.rest.get(id)?.[skill] ?? Infinity;
}

function byCost(a: ExitStep, b: ExitStep): number {
  return a.cost - b.cost;
}

function liftStep(plan: ExitPlan, from: Vec2, info: LiftInfo, skill: SkillLevel): ExitStep {
  const length = distance(from, info.lift.bottom);
  const rest = exitRest(plan, info.lift.id, skill);
  return { kind: 'lift', info, length, cost: length / WALK_SPEED + rest, rest };
}

function pisteStep(plan: ExitPlan, net: Network, terrain: Terrain, piste: PisteInfo, skill: SkillLevel): ExitStep {
  const rest = restAtPoint(plan.rest, net, terrain, piste.end, skill);
  return { kind: 'piste', piste, cost: exitPisteTime(piste, skill) + rest, rest };
}

/**
 * Schritte an einem beliebigen Punkt (Pistenende, nach dem Aufgeben, abseits): Einstiege zu Fuß (Lifte wie
 * `reachableLifts`, Talfahrten mit der Höhenregel des Umstiegs) und Strecken, die im Verbindungsradius beginnen
 * (Anfang nach der Höhenregel des Fußwegs `walkUphillOk`, wie R6). Ohne eigene Restzeit des Punktes sind alle endlichen Schritte
 * erlaubt; `maxRest` (z. B. die Restzeit des zuletzt gefahrenen Einstiegs) lässt nur Schritte mit echt kleinerer
 * Restzeit danach zu. Im Tal keine Schritte (der Gast geht direkt zum Ausgang). Sortiert nach `cost`.
 */
export function exitStepsAt(plan: ExitPlan, net: Network, terrain: Terrain, point: Vec2, skill: SkillLevel, maxRest = Infinity): ExitStep[] {
  if (isInValley(terrain, point)) return [];
  const steps: ExitStep[] = [];
  for (const info of entriesAt(net, terrain, point)) steps.push(liftStep(plan, point, info, skill));
  for (const piste of net.pisteById.values()) {
    if (!withinConnectionRadius(piste.start, point) || !walkUphillOk(terrain, point, piste.start)) continue;
    steps.push(pisteStep(plan, net, terrain, piste, skill));
  }
  return steps.filter((s) => Number.isFinite(s.cost) && s.rest < maxRest).sort(byCost);
}

/**
 * Schritte an der Bergstation eines Einstiegs bergauf `info` (Ankunft oben): Pisten ab der Bergstation, Umstiege und
 * Talfahrten im Radius (auch die eigene der Gondel). Erlaubt sind nur Schritte, deren Restzeit danach echt kleiner ist als
 * die Restzeit von `info` selbst; so sinkt die Restzeit mit jedem gefahrenen Einstieg, Schleifen sind ausgeschlossen.
 * Sortiert nach `cost`.
 */
export function exitStepsAtTop(plan: ExitPlan, net: Network, terrain: Terrain, info: LiftInfo, skill: SkillLevel): ExitStep[] {
  const top = info.lift.top;
  const limit = exitRest(plan, info.lift.id, skill);
  const steps: ExitStep[] = [];
  for (const piste of info.pistes) steps.push(pisteStep(plan, net, terrain, piste, skill));
  for (const link of info.transfers) steps.push(liftStep(plan, top, link.to, skill));
  for (const d of descentsNear(net, terrain, top)) steps.push(liftStep(plan, top, d, skill));
  return steps.filter((s) => Number.isFinite(s.cost) && s.rest < limit).sort(byCost);
}

/**
 * Endet von dieser Bergstation aus eine zum Können passende Strecke im Tal? Dann fahren Heimgehende Ski (Entscheidung
 *: „sonst heißt es Abfahrt“) und folgen nicht dem Talweg. Braucht das Gelände für die Tal-Regel.
 */
export function pisteReachesValley(info: LiftInfo, skill: SkillLevel, terrain: Terrain): boolean {
  return info.pistes.some((p) => suitsSkill(skill, p.piste.difficulty) && isInValley(terrain, p.end));
}
