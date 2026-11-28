// Auslastung der Pisten: Gäste auf der Piste im Verhältnis zum Platz. Reine Funktionen, kein Three.js, kein DOM.
// Pisten, die nahtlos aneinander anschließen (Ende der einen = Anfang der anderen), bilden einen Pistenverbund und werden
// als EINE Einheit gewertet: Platz = Summe der Teile, Gäste = alle auf einem Teil, Auslastung an jedem Teil gleich.
// Abzweige aus der Mitte einer Piste gehören nicht dazu (eigene Pisten).
import { PISTE_CHAIN_RADIUS } from '../core/connect';
import { polylineLength } from '../core/geometry';
import { pisteName } from '../core/names';
import { MAX_CONDITION, pisteCondition } from '../core/piste-condition';
import type { Difficulty, Guest, Id, Piste } from '../core/state';

/** So viele Gäste passen bequem auf 100 m Länge und 30 m Breite. Darüber gilt die Piste als voll. */
export const GUESTS_PER_UNIT = 8;
/** Bezugsgröße der Belegung: 100 m Länge bei 30 m Breite. */
export const PISTE_UNIT_LENGTH = 100;
export const PISTE_UNIT_WIDTH = 30;

/** Bequemer Platz einer Piste in Gästen (mindestens 1). */
export function pisteCapacity(piste: Pick<Piste, 'points' | 'width'>): number {
  return Math.max(1, GUESTS_PER_UNIT * (polylineLength(piste.points) / PISTE_UNIT_LENGTH) * (piste.width / PISTE_UNIT_WIDTH));
}

/**
 * Beteiligte Pisten einer Strecken-Id („a>b>c“), zwischengespeichert (split je Abfahrer bei jeder Zählung).
 * Es gibt nur wenige Strecken-Ids (höchstens MAX_ROUTES_PER_LIFT je Lift); ab ROUTE_PARTS_LIMIT Einträgen wird geleert.
 */
const routeParts = new Map<Id, readonly Id[]>();
const ROUTE_PARTS_LIMIT = 10_000;

function routePisteIds(routeId: Id): readonly Id[] {
  let parts = routeParts.get(routeId);
  if (!parts) {
    if (routeParts.size >= ROUTE_PARTS_LIMIT) routeParts.clear();
    parts = routeId.split('>');
    routeParts.set(routeId, parts);
  }
  return parts;
}

/**
 * Die Piste, auf der ein Abfahrer gerade ist. Bei einer Strecke über mehrere Pisten („a>b>c“) die Teilpiste mit dem
 * Index `part` (die Simulation zählt ihn an den Teilpisten-Grenzen hoch, L1; fehlt = 0), damit jeder Gast genau einmal
 * zählt. Ohne gültigen Index die erste bzw. letzte Teilpiste.
 */
export function currentPisteId(routeId: Id, part = 0): Id {
  const parts = routePisteIds(routeId);
  const first = parts[0] ?? routeId;
  if (parts.length <= 1) return first;
  return parts[Math.min(Math.max(0, part), parts.length - 1)] ?? first;
}

/** Gäste, die gerade auf jeder Piste abfahren (Id der Piste → Anzahl, ohne Verbund; jeder Gast zählt nur auf seiner aktuellen Teilpiste). */
export function skiersPerPiste(guests: readonly Guest[]): Map<Id, number> {
  const counts = new Map<Id, number>();
  for (const guest of guests) {
    const a = guest.activity;
    if (a.kind !== 'skiing') continue;
    const id = currentPisteId(a.pisteId, a.part);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** Ein Pistenverbund: Pisten, die über Ende → Anfang aneinander anschließen. */
export interface PisteGroup {
  /** Kennung des Verbunds: Id seiner ersten Piste in der Reihenfolge des Zustands. */
  readonly id: Id;
  /** Ids der Pisten des Verbunds (Reihenfolge des Zustands). */
  readonly pisteIds: readonly Id[];
}

/** Zuletzt berechnete Verbünde (Schlüssel: Ids, Anfangs- und Endpunkte); die Verbünde ändern sich nur beim Bauen. */
let groupsKey = '';
let groupsCache: ReadonlyMap<Id, PisteGroup> = new Map();

/**
 * Pistenverbünde nach Piste (Id → Verbund; jede Piste steht darin, auch allein). Zwei Pisten gehören zusammen, wenn
 * das Ende der einen höchstens PISTE_CHAIN_RADIUS vom Anfang der anderen entfernt liegt. Die Verbünde sind die
 * zusammenhängenden Komponenten dieser Ende→Anfang-Verbindungen (Union-Find): Münden mehrere Pisten in dasselbe
 * Stück oder gehen mehrere von einem Ende ab, gehören alle zum selben Verbund. Abzweige aus der Mitte einer Piste
 * und Einmündungen in die Mitte bleiben eigene Pisten. Deterministisch (nur aus den Pisten abgeleitet).
 */
export function pisteGroups(pistes: readonly Piste[]): ReadonlyMap<Id, PisteGroup> {
  let key = '';
  for (const piste of pistes) {
    const a = piste.points[0];
    const b = piste.points[piste.points.length - 1];
    key += `${piste.id}:${a ? `${a.x},${a.z}` : ''}:${b ? `${b.x},${b.z}` : ''}|`;
  }
  if (key === groupsKey) return groupsCache;

  const parent = pistes.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while ((parent[root] ?? root) !== root) root = parent[root] ?? root;
    // Pfadkompression
    for (let node = i; node !== root; ) {
      const next = parent[node] ?? root;
      parent[node] = root;
      node = next;
    }
    return root;
  };
  for (let i = 0; i < pistes.length; i++) {
    const end = pistes[i]?.points[(pistes[i]?.points.length ?? 1) - 1];
    if (!end) continue;
    for (let j = 0; j < pistes.length; j++) {
      const start = pistes[j]?.points[0];
      if (i === j || !start || (pistes[j]?.points.length ?? 0) < 2 || (pistes[i]?.points.length ?? 0) < 2) continue;
      if (Math.hypot(end.x - start.x, end.z - start.z) > PISTE_CHAIN_RADIUS) continue;
      // Die kleinere Wurzel bleibt: die Kennung ist stets die erste Piste des Verbunds im Zustand.
      const a = find(i);
      const b = find(j);
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
    }
  }
  const members = new Map<number, Id[]>();
  pistes.forEach((piste, i) => {
    const root = find(i);
    const list = members.get(root);
    if (list) list.push(piste.id);
    else members.set(root, [piste.id]);
  });
  const groups = new Map<Id, PisteGroup>();
  for (const [root, ids] of members) {
    const group: PisteGroup = { id: pistes[root]?.id ?? ids[0] ?? '', pisteIds: ids };
    for (const id of ids) groups.set(id, group);
  }
  groupsKey = key;
  groupsCache = groups;
  return groups;
}

/** Belegung einer Piste als Teil ihres Verbunds. */
export interface PisteUsage {
  /** Gäste, die gerade auf einem Teil des Verbunds abfahren (jeder Gast einmal) */
  readonly guests: number;
  /** Bequemer Platz des ganzen Verbunds (Summe der Teile) */
  readonly capacity: number;
  /** Gäste / Platz des Verbunds (1 = voll), für jeden Teil gleich */
  readonly load: number;
  /** Zahl der Pisten im Verbund (1 = Piste steht allein) */
  readonly parts: number;
}

/** Belegung je Piste (Id → Belegung ihres Verbunds). Ein Abfahrer zählt nur im Verbund der Teilpiste, auf der er gerade ist. */
export function pisteUsage(guests: readonly Guest[], pistes: readonly Piste[]): Map<Id, PisteUsage> {
  const groups = pisteGroups(pistes);
  const capacity = new Map<Id, number>();
  for (const piste of pistes) {
    const group = groups.get(piste.id);
    if (group) capacity.set(group.id, (capacity.get(group.id) ?? 0) + pisteCapacity(piste));
  }
  // Jeder Abfahrer zählt genau einmal: im Verbund der Teilpiste, auf der er gerade ist.
  const counts = new Map<Id, number>();
  for (const [id, n] of skiersPerPiste(guests)) {
    const group = groups.get(id);
    if (group) counts.set(group.id, (counts.get(group.id) ?? 0) + n);
  }
  const usage = new Map<Id, PisteUsage>();
  for (const piste of pistes) {
    const group = groups.get(piste.id);
    if (!group) continue;
    const total = capacity.get(group.id) ?? pisteCapacity(piste);
    const onGroup = counts.get(group.id) ?? 0;
    usage.set(piste.id, { guests: onGroup, capacity: total, load: onGroup / total, parts: group.pisteIds.length });
  }
  return usage;
}

/** Auslastung je Piste: Gäste / Platz ihres Verbunds (1 = voll, darüber überfüllt). */
export function pisteLoads(guests: readonly Guest[], pistes: readonly Piste[]): Map<Id, number> {
  const loads = new Map<Id, number>();
  for (const [id, usage] of pisteUsage(guests, pistes)) loads.set(id, usage.load);
  return loads;
}

/** Eine überlastete Piste für das Label: Name und Auslastung (1 = voll, 1,3 = 130 %). */
export interface OverloadedPiste {
  readonly piste: Piste;
  readonly name: string;
  readonly load: number;
}

/** Pisten mit Auslastung über 100 %. */
export function overloadedPistes(guests: readonly Guest[], pistes: readonly Piste[]): OverloadedPiste[] {
  const loads = pisteLoads(guests, pistes);
  const result: OverloadedPiste[] = [];
  for (const piste of pistes) {
    const load = loads.get(piste.id) ?? 0;
    if (load > 1) result.push({ piste, name: pisteName(piste), load });
  }
  return result;
}

/** Ab dieser Belegung (Gäste / Platz) gilt eine Pistenart als ausgelastet; über 1 ist sie überfüllt. */
export const PISTE_TYPE_BUSY = 0.8;
/** Reihenfolge der Pistenarten in Anzeigen. */
export const DIFFICULTIES: readonly Difficulty[] = ['blue', 'red', 'black'];

/** Zustand einer Pistenart: ok, ausgelastet (ab PISTE_TYPE_BUSY), überfüllt (über 100 %). */
export type PisteTypeStatus = 'ok' | 'busy' | 'full';

/** Summen einer Pistenart über alle Pisten dieser Art. */
export interface PisteTypeLoad {
  readonly difficulty: Difficulty;
  /** Anzahl der Pisten */
  readonly count: number;
  /** Gesamtlänge in Metern */
  readonly length: number;
  /** Gäste auf diesen Pisten; die Gäste eines Verbunds verteilen sich nach Platz auf seine Teile (daher mit Bruchteilen), nichts wird doppelt gezählt */
  readonly guests: number;
  /** Summe des bequemen Platzes (pisteCapacity) */
  readonly capacity: number;
  /** Gäste / Platz (0 ohne Pisten dieser Art) */
  readonly load: number;
  readonly status: PisteTypeStatus;
  /** Mittlerer Pistenzustand (0 bis 100, einfacher Mittelwert der Pisten dieser Art; 100 ohne Pisten) */
  readonly condition: number;
}

/** Zustand aus der Belegung (Gäste / Platz). */
export function pisteTypeStatus(load: number): PisteTypeStatus {
  if (load > 1) return 'full';
  if (load >= PISTE_TYPE_BUSY) return 'busy';
  return 'ok';
}

/** Summen je Pistenart (blau, rot, schwarz, in dieser Reihenfolge): Anzahl, Länge, Gäste, Platz, Belegung, Zustand. */
export function pisteTypeLoads(guests: readonly Guest[], pistes: readonly Piste[]): PisteTypeLoad[] {
  const usage = pisteUsage(guests, pistes);
  return DIFFICULTIES.map((difficulty) => {
    let count = 0;
    let length = 0;
    let onPiste = 0;
    let capacity = 0;
    let conditionSum = 0;
    for (const piste of pistes) {
      if (piste.difficulty !== difficulty) continue;
      count++;
      length += polylineLength(piste.points);
      const own = pisteCapacity(piste);
      const u = usage.get(piste.id);
      // Gäste eines Verbunds nach Platz auf seine Teile verteilen: so zählt jeder Gast und jeder Platz nur einmal,
      // auch wenn der Verbund Pisten mehrerer Arten umfasst. Eine einzelne Piste: genau ihre Gäste.
      onPiste += !u ? 0 : u.parts === 1 ? u.guests : u.load * own;
      capacity += own;
      conditionSum += pisteCondition(piste);
    }
    const load = capacity > 0 ? onPiste / capacity : 0;
    return { difficulty, count, length, guests: onPiste, capacity, load, status: pisteTypeStatus(load), condition: count > 0 ? conditionSum / count : MAX_CONDITION };
  });
}

/** Text des Labels, z. B. „Rot 2 · 130 %“. */
export function overloadText(name: string, load: number): string {
  return `${name} · ${Math.round(load * 100)} %`;
}
