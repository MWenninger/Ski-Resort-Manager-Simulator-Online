// Erreichbarkeit im Netz (aus `ui/warnings.ts`): welche Lifte Gäste vom Zubringer aus erreichen und ob von dort ein
// Weg ins Tal führt. Reine Funktionen des Netzes, rechnen mit denselben Kriterien wie die Liftwahl der Gäste.
import { canTransfer, CONNECTION_RADIUS, maxWalkUphill, NEAR_MISS_RADIUS } from '../core/connect';
import { distance } from '../core/geometry';
import { baseLiftId, DESCENT_LIFT_TYPES } from '../core/lift-ids';
import type { Id, SkillLevel } from '../core/state';
import type { Terrain } from '../core/terrain';
import { destinationsFrom, type Network } from './network';
import { buildExitPlan, exitRest } from './valley-exit';

/**
 * Lifte, die Gäste vom Parkplatz aus erreichen können: die Zubringer und alles, was von dort über
 * Pisten (Abzweige, Ausstieg an der Mittelstation) und Umstiege weiter erreichbar ist – wie
 * die Liftwahl der Gäste. Enthält auch die Ids der Abschnitte ab einer Mittelstation (Einstieg in der Mitte).
 */
export function liftsReachableFromFeeders(terrain: Terrain, net: Network): Set<Id> {
  const reached = new Set<Id>();
  const queue = net.lifts.filter((info) => info.lift.feeder);
  for (const info of queue) reached.add(info.lift.id);
  for (let i = 0; i < queue.length; i++) {
    const info = queue[i];
    if (!info) continue;
    const routes = [...info.pistes, ...info.middlePistes];
    const next = [...info.transfers.map((t) => t.to), ...routes.flatMap((route) => destinationsFrom(net, terrain, route.end).map((d) => d.info))];
    for (const other of next) {
      if (reached.has(other.lift.id)) continue;
      reached.add(other.lift.id);
      queue.push(other);
    }
  }
  return reached;
}

/**
 * Warum ein Lift keinen Weg ins Tal hat, wenn eine Talfahrt knapp verfehlt wird: Die Bergstation einer Gondel (Einstieg
 * der Talfahrt) liegt im Verbindungsradius, aber zu hoch für den Fußweg (`tooHigh`), oder knapp außerhalb des Radius
 * (`tooFar`, bis NEAR_MISS_RADIUS). Abstand waagerecht, Anstieg und erlaubter Anstieg in m.
 */
export type DescentMiss =
  | { readonly kind: 'tooHigh'; readonly liftId: Id; readonly distance: number; readonly rise: number; readonly allowed: number }
  | { readonly kind: 'tooFar'; readonly liftId: Id; readonly distance: number; readonly allowed: number };

/** Ein Lift ohne Weg ins Tal (rot) samt Grund für den Hinweis. */
export interface StrandedLift {
  readonly id: Id;
  /** Knapp verfehlte Talfahrt einer anderen Gondel (die nächste), sonst fehlt das Feld. */
  readonly miss?: DescentMiss;
  /** Gondel mit gesperrter Talfahrt am eigenen oder einem zu Fuß erreichbaren Einstieg oben: „erlaube die Talfahrt“. */
  readonly allowDescentOf?: Id;
}

/**
 * Ergebnis der Talweg-Prüfung eines Netzes, je Lift genau ein Zustand: ohne Weg ins Tal (`strandedLifts`, rot) oder
 * nur über eine Talfahrt (`descentOnlyLifts`, gelb); Lifte mit Pistenweg stehen in keiner Liste. Ein Lift ist rot,
 * sobald einer seiner Einstiege (Tal oder Mittelstation) ohne Weg ist; gelb nur, wenn er nicht rot ist.
 */
export interface ValleyCheck {
  /** Lifte (Ids), von deren Einstiegen (vom Zubringer erreichbar) kein Weg ins Tal führt. */
  stranded: readonly Id[];
  /** Gondeln, deren Talfahrt Gäste ins Tal bringt (nur wenn mindestens ein Lift nur über eine Talfahrt ins Tal kommt). */
  descentOnly: readonly Id[];
  /** Die Lifte aus `stranded` mit Grund, in derselben Reihenfolge. */
  strandedLifts: readonly StrandedLift[];
  /** Lifte (Ids), die nur über eine Talfahrt ins Tal kommen (nie zugleich in `stranded`). */
  descentOnlyLifts: readonly Id[];
  /** Alle vom Zubringer erreichbaren Lifte (Ids), zum Vergleich: gelten alle als nur über Talfahrt? */
  reachableLifts: readonly Id[];
}

const valleyChecks = new WeakMap<Network, ValleyCheck>();
const SKILL_LIST: readonly SkillLevel[] = ['beginner', 'intermediate', 'expert'];

/** Hat der Einstieg für irgendein Können einen endlichen Weg ins Tal? (Unpassende Strecken kosten nur einen Aufschlag.) */
function hasWay(plan: ReturnType<typeof buildExitPlan>, id: Id): boolean {
  return SKILL_LIST.some((skill) => Number.isFinite(exitRest(plan, id, skill)));
}

/** Nächste knapp verfehlte Talfahrt (mit eigenem Weg ins Tal) an der Bergstation des Lifts, sonst undefined. */
function descentMiss(net: Network, terrain: Terrain, plan: ReturnType<typeof buildExitPlan>, liftId: Id): DescentMiss | undefined {
  const info = net.lifts.find((l) => l.lift.id === liftId);
  if (!info) return undefined;
  const top = info.lift.top;
  let best: DescentMiss | undefined;
  for (const d of net.descents) {
    if (d.baseId === liftId || !hasWay(plan, d.lift.id) || canTransfer(terrain, top, d.lift.bottom)) continue;
    const dist = distance(top, d.lift.bottom);
    if (dist > NEAR_MISS_RADIUS || (best && best.distance <= dist)) continue;
    const id = baseLiftId(d.lift.id);
    best =
      dist <= CONNECTION_RADIUS
        ? { kind: 'tooHigh', liftId: id, distance: dist, rise: terrain.heightAt(d.lift.bottom.x, d.lift.bottom.z) - terrain.heightAt(top.x, top.z), allowed: maxWalkUphill(dist) }
        : { kind: 'tooFar', liftId: id, distance: dist, allowed: CONNECTION_RADIUS };
  }
  return best;
}

/** Gondel mit gesperrter Talfahrt: der Lift selbst oder eine, deren Bergstation von seiner zu Fuß erreichbar ist. */
function lockedGondola(net: Network, terrain: Terrain, liftId: Id): Id | undefined {
  const info = net.lifts.find((l) => l.lift.id === liftId);
  if (!info) return undefined;
  const locked = (l: typeof info.lift): boolean => DESCENT_LIFT_TYPES.includes(l.type) && l.descentAllowed === false;
  if (locked(info.lift)) return info.lift.id;
  return net.lifts.find((other) => other !== info && locked(other.lift) && canTransfer(terrain, info.lift.top, other.lift.top))?.lift.id;
}

/** Talweg-Prüfung je Netz, zwischengespeichert (das Netz wechselt nur bei Bauten oder Geländeänderungen). */
export function valleyCheck(terrain: Terrain, net: Network): ValleyCheck {
  const cached = valleyChecks.get(net);
  if (cached) return cached;
  const withDescents = buildExitPlan(net, terrain);
  // Vergleichsnetz ohne Talfahrten: kommt ein Einstieg nur mit Talfahrt ins Tal, gilt der gelbe Hinweis.
  const without = net.descents.length > 0 ? buildExitPlan({ ...net, descents: [] }, terrain) : withDescents;
  const reachable = liftsReachableFromFeeders(terrain, net);
  const stranded = new Set<Id>();
  const viaDescent = new Set<Id>();
  const reachableLifts = new Set<Id>();
  for (const entry of net.boardable) {
    if (!reachable.has(entry.lift.id)) continue;
    reachableLifts.add(entry.baseId);
    if (!hasWay(withDescents, entry.lift.id)) stranded.add(entry.baseId);
    else if (!hasWay(without, entry.lift.id)) viaDescent.add(entry.baseId);
  }
  const descentOnlyLifts = [...viaDescent].filter((id) => !stranded.has(id));
  const strandedLifts: StrandedLift[] = [...stranded].map((id) => {
    const miss = descentMiss(net, terrain, withDescents, id);
    const allowDescentOf = lockedGondola(net, terrain, id);
    return { id, ...(miss ? { miss } : {}), ...(allowDescentOf !== undefined ? { allowDescentOf } : {}) };
  });
  const descentOnly = descentOnlyLifts.length > 0 ? net.descents.filter((d) => hasWay(withDescents, d.lift.id)).map((d) => baseLiftId(d.lift.id)) : [];
  const result: ValleyCheck = { stranded: [...stranded], descentOnly, strandedLifts, descentOnlyLifts, reachableLifts: [...reachableLifts] };
  valleyChecks.set(net, result);
  return result;
}
