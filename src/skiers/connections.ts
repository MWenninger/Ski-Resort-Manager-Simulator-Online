// Verbindungen im Gebiet: welche Lifte und Pisten wohin angebunden sind. Grundlage für die Zeile „Verbunden mit“
// im Info-Fenster und die Warnung „nirgends angebunden“. Reine Funktionen des Zustands, kein Three.js, kein DOM.
// Die Regeln (Verbindungsradius, Tal, Abzweige) stehen in src/core/connect.ts.
import { isInValley, meetsAtTopStation, PISTE_LINK_RADIUS, withinConnectionRadius } from '../core/connect';
import { liftName, pisteName } from '../core/names';
import { closestPointOnPolyline } from '../core/polyline';
import type { GameState, Id, Lift, Piste, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { buildNetwork, networkSignature, type LiftInfo, type Network } from './network';

type World = Pick<GameState, 'lifts' | 'pistes'>;

let cache: { terrain: Terrain; net: Network } | null = null;

/** Netz zum Zustand; wird nur neu berechnet, wenn sich Bauten oder das Gelände (Revision) ändern (für Anzeigen im Bildtakt). */
export function networkFor(state: World, terrain: Terrain): Network {
  const signature = networkSignature(state, undefined, terrain.revision);
  if (cache && cache.terrain === terrain && cache.net.signature === signature) return cache.net;
  const net = buildNetwork(state, terrain);
  cache = { terrain, net };
  return net;
}

export interface PisteIssue {
  readonly piste: Piste;
  /** start: keine Bergstation/Mittelstation/Piste im Radius des Anfangs; end: Ende im Nichts; both: beides. */
  readonly issue: 'start' | 'end' | 'both';
}

export interface ConnectionReport {
  /** Lifte, zu deren Talstation (oder Mittelstation) man von nirgends kommt (nicht im Tal, kein Pistenende, kein Umstieg). */
  readonly unreachableLifts: readonly Lift[];
  /** Lifte, an deren Bergstation es weder eine Piste noch einen Umstieg gibt. */
  readonly noExitLifts: readonly Lift[];
  /** Pisten mit offenem Anfang oder Ende. */
  readonly pistes: readonly PisteIssue[];
}

function first(points: readonly Vec2[]): Vec2 | undefined {
  return points[0];
}

function last(points: readonly Vec2[]): Vec2 | undefined {
  return points[points.length - 1];
}

/** Sucht lose Enden: Lifte und Pisten, die nirgends angebunden sind. */
export function analyzeConnections(state: World, terrain: Terrain, net: Network = networkFor(state, terrain)): ConnectionReport {
  const unreachableLifts: Lift[] = [];
  const noExitLifts: Lift[] = [];
  for (const info of net.lifts) {
    // Einstiege: Talstation und ggf. Mittelstation (Abschnitt ab der Mitte).
    const entries = info.middleSection ? [info, info.middleSection] : [info];
    const arrives = entries.some(
      (entry) =>
        entry.inValley ||
        state.pistes.some((p) => {
          const end = last(p.points);
          return end !== undefined && withinConnectionRadius(end, entry.lift.bottom);
        }) ||
        net.lifts.some((other) => other.transfers.some((t) => t.to === entry)),
    );
    if (!arrives) unreachableLifts.push(info.lift);
    if (info.pistes.length === 0 && info.transfers.length === 0) noExitLifts.push(info.lift);
  }
  const issues: PisteIssue[] = [];
  for (const piste of state.pistes) {
    const start = first(piste.points);
    const end = last(piste.points);
    if (!start || !end) continue;
    const others = state.pistes.filter((p) => p !== piste);
    const startOk =
      state.lifts.some((l) => withinConnectionRadius(l.top, start) || (l.middle !== undefined && withinConnectionRadius(l.middle, start))) ||
      others.some((p) => (closestPointOnPolyline(p.points, start)?.distance ?? Infinity) <= PISTE_LINK_RADIUS);
    const endOk =
      isInValley(terrain, end) ||
      state.lifts.some((l) => withinConnectionRadius(l.bottom, end) || (l.middle !== undefined && withinConnectionRadius(l.middle, end))) ||
      others.some((p) => (closestPointOnPolyline(p.points, end)?.distance ?? Infinity) <= PISTE_LINK_RADIUS);
    if (!startOk || !endOk) issues.push({ piste, issue: !startOk && !endOk ? 'both' : !startOk ? 'start' : 'end' });
  }
  return { unreachableLifts, noExitLifts, pistes: issues };
}

/** Namen der Anlagen, mit denen ein Lift oder eine Piste verbunden ist (für „Verbunden mit“), ohne Doppelte. */
export function connectionsOf(state: World, terrain: Terrain, id: Id, net: Network = networkFor(state, terrain)): string[] {
  const names = new Set<string>();
  const pisteById = new Map(state.pistes.map((p) => [p.id, p]));
  const addPistes = (ids: readonly Id[]): void => {
    for (const pid of ids) {
      const piste = pisteById.get(pid);
      if (piste && piste.id !== id) names.add(pisteName(piste));
    }
  };
  // Namen immer vom echten Lift im Zustand (ein Abschnitt ab der Mittelstation ist nur eine Kopie).
  const nameOf = (entry: LiftInfo): string => liftName(net.liftById.get(entry.baseId)?.lift ?? entry.lift);
  const info = net.liftById.get(id);
  if (info) {
    const middle = info.middleSection;
    for (const route of [...info.pistes, ...info.middlePistes]) addPistes(route.pisteIds);
    for (const t of info.transfers) names.add(nameOf(t.to));
    for (const other of net.lifts) {
      if (other !== info && other.transfers.some((t) => t.to === info || (middle !== undefined && t.to === middle))) names.add(liftName(other.lift));
    }
    for (const piste of state.pistes) {
      const end = last(piste.points);
      if (end && (withinConnectionRadius(end, info.lift.bottom) || (middle !== undefined && withinConnectionRadius(end, middle.lift.bottom)))) {
        names.add(pisteName(piste));
      }
    }
    return [...names];
  }
  const piste = pisteById.get(id);
  if (!piste) return [];
  for (const lift of net.lifts) {
    const routes = [...lift.pistes, ...lift.middlePistes];
    if (routes.some((route) => route.pisteIds.includes(id))) {
      names.add(liftName(lift.lift));
      for (const route of routes) if (route.pisteIds.includes(id)) addPistes(route.pisteIds);
    }
  }
  const end = last(piste.points);
  if (end) {
    for (const lift of net.boardable) if (withinConnectionRadius(lift.lift.bottom, end)) names.add(nameOf(lift));
  }
  // Bergstation als Knoten (Pistenende → Pistenanfang an derselben Bergstation, R5): in beiden Richtungen verbunden.
  const start = first(piste.points);
  for (const other of state.pistes) {
    if (other.id === id || other.points.length < 2 || piste.points.length < 2) continue;
    const otherStart = first(other.points);
    const otherEnd = last(other.points);
    const continuesInto = end !== undefined && otherStart !== undefined && meetsAtTopStation(state.lifts, terrain, end, otherStart);
    const continuedBy = start !== undefined && otherEnd !== undefined && meetsAtTopStation(state.lifts, terrain, otherEnd, start);
    if (continuesInto || continuedBy) names.add(pisteName(other));
  }
  return [...names];
}
