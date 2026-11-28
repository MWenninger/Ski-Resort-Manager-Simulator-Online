// Strecken des Netzes (aus network.ts herausgelöst): Basispisten, Übergänge zwischen Pisten (Abzweig,
// Einmündung, Bergstation als Knoten) und das Einsammeln der befahrbaren Strecken ab einer Station. Reine Funktionen
// von Zustand und Gelände, kein Three.js, kein DOM. Die Reihenfolge der Schleifen bestimmt die Reihenfolge der
// Strecken (und damit, welche beim Erreichen der Obergrenze wegfallen); sie darf sich nicht ändern.
import { isInValley, meetsAtTopStation, MIN_BRANCH_ALONG, pisteJunction, withinConnectionRadius } from '../core/connect';
import { polylineLength } from '../core/geometry';
import { slicePolyline } from '../core/polyline';
import type { Difficulty, Id, Lift, Piste, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import type { PisteInfo } from './network';

/** Längste Kette aus Pisten (Abzweige, Einmündungen) und Obergrenze der Strecken je Lift. */
export const MAX_ROUTE_PISTES = 4;
export const MAX_ROUTES_PER_LIFT = 60;

/** Übergang von einer Piste auf eine andere. */
export interface PisteEdge {
  readonly to: PisteInfo;
  /** Strecke auf der aktuellen Piste, bei der man sie verlässt. */
  readonly leaveAt: number;
  /** Strecke auf der nächsten Piste, bei der man einsteigt (0 = Anfang). */
  readonly enterAt: number;
}

/** Eine einzelne Piste je Zustandseintrag (ohne den abgerissenen Bau und ohne unbrauchbare Linienzüge). */
export function buildBasePistes(pistes: readonly Piste[], excludeId?: Id): PisteInfo[] {
  const bases: PisteInfo[] = [];
  for (const piste of pistes) {
    if (piste.id === excludeId) continue;
    const start = piste.points[0];
    const end = piste.points[piste.points.length - 1];
    if (!start || !end || piste.points.length < 2) continue;
    const length = polylineLength(piste.points);
    if (length <= 0) continue;
    bases.push({ piste, points: piste.points, length, start, end, pisteIds: [piste.id], partLengths: [length] });
  }
  return bases;
}

/**
 * Ein Pistenende ist ein Ziel, wenn es im Verbindungsradius einer Talstation oder Mittelstation liegt (dort steigt man
 * wieder in die Gondel) oder im Tal.
 */
export function createTerminalCheck(lifts: readonly Lift[], terrain: Terrain): (end: Vec2) => boolean {
  return (end) =>
    lifts.some((lift) => withinConnectionRadius(lift.bottom, end) || (lift.middle !== undefined && withinConnectionRadius(lift.middle, end))) ||
    isInValley(terrain, end);
}

/**
 * Übergänge zwischen Pisten: Abzweig (Anfang von S liegt auf P) und Einmündung (Ende von P liegt auf S).
 * Bergstation als Knoten: Eine Piste, die im Verbindungsradius einer Bergstation endet (z. B. an der Talstation
 * eines oberen Lifts direkt daneben), führt auf die Pisten weiter, die dort beginnen (Regel: `meetsAtTopStation`
 * in src/core/connect.ts, dieselbe wie bei den Verbindungslinien `connectionLinks`).
 */
export function buildPisteEdges(bases: readonly PisteInfo[], lifts: readonly Lift[], terrain: Terrain): Map<Id, PisteEdge[]> {
  const edges = new Map<Id, PisteEdge[]>();
  const addEdge = (from: PisteInfo, edge: PisteEdge): void => {
    const list = edges.get(from.piste.id);
    if (list) list.push(edge);
    else edges.set(from.piste.id, [edge]);
  };
  for (const from of bases) {
    for (const to of bases) {
      if (from === to) continue;
      const { branch, merge } = pisteJunction(from.piste.points, to.piste.points);
      if (!branch && !merge) {
        // Pistenende und Pistenanfang an derselben Bergstation (beide im Verbindungsradius): weiterfahren.
        if (meetsAtTopStation(lifts, terrain, from.end, to.start)) addEdge(from, { to, leaveAt: from.length, enterAt: 0 });
        continue;
      }
      const useBranch = branch !== null && (merge === null || branch.distance <= merge.distance);
      addEdge(from, useBranch ? { to, leaveAt: branch?.along ?? 0, enterAt: 0 } : { to, leaveAt: from.length, enterAt: merge?.along ?? 0 });
    }
  }
  return edges;
}

/**
 * Sammler der befahrbaren Strecken ab einer Station (Bergstation oder Mittelstation). Gleiche Ketten teilen sich einen
 * Eintrag (Zwischenspeicher gilt für alle Aufrufe desselben Sammlers). Bei MAX_ROUTES_PER_LIFT wird abgebrochen; welche
 * Strecken dann fehlen, hängt von der Reihenfolge der Pisten im Zustand ab.
 */
export function createRouteCollector(
  bases: readonly PisteInfo[],
  edges: ReadonlyMap<Id, readonly PisteEdge[]>,
  isTerminal: (end: Vec2) => boolean,
): (station: Vec2) => PisteInfo[] {
  const routes = new Map<Id, PisteInfo>();
  return (station) => {
    const found: PisteInfo[] = [];
    const visit = (
      current: PisteInfo,
      enterAt: number,
      pieces: readonly Vec2[],
      chain: readonly PisteInfo[],
      keys: readonly string[],
      lengths: readonly number[],
    ): void => {
      if (found.length >= MAX_ROUTES_PER_LIFT) return;
      if (isTerminal(current.end)) {
        const own = slicePolyline(current.piste.points, enterAt, current.length);
        found.push(
          keys.length === 0 && enterAt === 0
            ? current
            : composeRoute(routes, [...pieces, ...own], [...chain, current], [...keys, current.piste.id], [...lengths, Math.max(0, current.length - enterAt)]),
        );
      }
      if (chain.length + 1 >= MAX_ROUTE_PISTES) return;
      for (const edge of edges.get(current.piste.id) ?? []) {
        if (chain.some((c) => c === edge.to) || edge.to === current) continue;
        if (edge.leaveAt < enterAt + MIN_BRANCH_ALONG) continue;
        const piece = slicePolyline(current.piste.points, enterAt, edge.leaveAt);
        visit(edge.to, edge.enterAt, [...pieces, ...piece], [...chain, current], [...keys, current.piste.id], [...lengths, Math.max(0, edge.leaveAt - enterAt)]);
      }
    };
    for (const info of bases) {
      if (withinConnectionRadius(info.start, station)) visit(info, 0, [], [], [], []);
    }
    return dedupe(found);
  };
}

function dedupe(infos: readonly PisteInfo[]): PisteInfo[] {
  const seen = new Set<Id>();
  const result: PisteInfo[] = [];
  for (const info of infos) {
    if (seen.has(info.piste.id)) continue;
    seen.add(info.piste.id);
    result.push(info);
  }
  return result;
}

/**
 * Zusammengesetzte Strecke über mehrere Pisten; gleiche Ketten teilen sich einen Eintrag (`cache`). `condition` und
 * `builtAt` der Strecke sind Kopien vom Bau des Netzes: gültig sind nur Geometrie, Art und Breite.
 */
function composeRoute(
  cache: Map<Id, PisteInfo>,
  points: readonly Vec2[],
  chain: readonly PisteInfo[],
  keyParts: readonly string[],
  partLengths: readonly number[],
): PisteInfo {
  const ids = chain.map((info) => info.piste.id);
  const key = keyParts.join('>');
  const cached = cache.get(key);
  if (cached) return cached;
  const first = chain[0];
  const last = chain[chain.length - 1];
  if (!first || !last) throw new Error('composeRoute: leere Kette');
  const order: Difficulty[] = ['blue', 'red', 'black'];
  const difficulty = chain.reduce<Difficulty>(
    (worst, info) => (order.indexOf(info.piste.difficulty) > order.indexOf(worst) ? info.piste.difficulty : worst),
    'blue',
  );
  const width = Math.min(...chain.map((info) => info.piste.width));
  const route: Piste = { id: key, points: [...points], difficulty, width, builtAt: first.piste.builtAt, condition: Math.min(...chain.map((info) => info.piste.condition)) };
  const start = points[0] ?? first.start;
  const end = points[points.length - 1] ?? last.end;
  const info: PisteInfo = { piste: route, points: route.points, length: polylineLength(points), start, end, pisteIds: ids, partLengths };
  cache.set(key, info);
  return info;
}
