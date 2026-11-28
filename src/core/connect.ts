// Verbindungsregeln an einer Stelle: wann Gäste zwischen Lift und Piste (oder Lift und Lift) von selbst
// hinüberkommen, wie weit Pisten einrasten und was als Tal zählt. Dazu die reine Funktion
// connectionLinks, die alle Verbindungsstellen als grüne (verbunden) oder rote (knapp zu weit) Paare liefert;
// die Darstellung zeichnet sie nur. Kein Three.js, kein DOM.
import { distance, polylineLength } from './geometry';
import { closestPointOnPolyline, type PolylineHit } from './polyline';
import type { Id, Lift, Piste, Vec2 } from './state';
import type { Terrain } from './terrain';

/**
 * Gemeinsamer Verbindungsradius (m, waagerecht): Bergstation oder Mittelstation → Pistenanfang, Pistenende →
 * Talstation oder Mittelstation und Bergstation → fremde Talstation (Umstieg). So weit rasten auch Pistenenden
 * beim Bau an Stationen ein. Startwert fürs Balancing.
 */
export const CONNECTION_RADIUS = 80;
/** Eine angedockte Piste beginnt bzw. endet so weit (m) von der Station entfernt (Abstand zum Gebäude), nicht genau auf ihr. */
export const STATION_GAP = 25;
/** Bis zum 1,5-fachen Radius zeigt eine rote Linie, dass eine Verbindung knapp zu weit ist; darüber keine Linie. */
export const NEAR_MISS_FACTOR = 1.5;
export const NEAR_MISS_RADIUS = CONNECTION_RADIUS * NEAR_MISS_FACTOR;
/**
 * Fußweg bergauf (Umstieg Bergstation → fremde Tal-/Mittelstation, Bergstation → Pistenanfang als Knoten, Punkt →
 * Pistenanfang oder Talfahrt): Das Ziel darf mindestens so viel (m) höher liegen, auch bei ganz kurzem Weg.
 */
export const TRANSFER_MAX_UPHILL = 10;
/**
 * Bei längerem Fußweg darf das Ziel bis zu diesem Anteil des waagerechten Abstands höher liegen (Weg oder Treppe bis
 * 30 % Steigung, ): Bei 42 m Abstand sind also 12,6 m erlaubt, am Rand des Verbindungsradius
 * (80 m) 24 m. Vorher galten feste 10 m, an denen Umstiege mit 11 m Höhe auf 42 m Weg scheiterten.
 */
export const TRANSFER_MAX_GRADE = 0.3;

/** Erlaubter Anstieg (m) eines Fußwegs über den waagerechten Abstand `horizontal` (m): max(10 m, 30 % des Abstands). */
export function maxWalkUphill(horizontal: number): number {
  return Math.max(TRANSFER_MAX_UPHILL, TRANSFER_MAX_GRADE * horizontal);
}

/**
 * Höhenregel des Fußwegs von `from` nach `to`: Das Ziel liegt höchstens `maxWalkUphill(Abstand)` höher. Prüft nur die
 * Höhe, nicht den Verbindungsradius. Ohne `terrain` (einfache Tests, Vorschau ohne Gelände) immer erfüllt.
 */
export function walkUphillOk(terrain: Pick<Terrain, 'heightAt'> | undefined, from: Vec2, to: Vec2): boolean {
  if (!terrain) return true;
  return terrain.heightAt(to.x, to.z) - terrain.heightAt(from.x, from.z) <= maxWalkUphill(distance(from, to));
}

/**
 * Piste ↔ Piste (Abzweig, Einmündung): Ein Pistenanfang oder -ende gilt im Netz als angebunden, wenn er so nah (m)
 * an der Mittellinie einer anderen Piste liegt. Bewusst getrennt vom Verbindungsradius (keine Lift-Piste-Verbindung).
 */
export const PISTE_LINK_RADIUS = 60;
/** Beim Bau rasten Pistenanfang und -ende so nah (m) an einer Pistenmittellinie ein (Abzweig, Einmündung). */
export const BRANCH_SNAP_RADIUS = 25;
/**
 * Pisten ketten (Pistenverbund, `pisteGroups` in src/skiers/load.ts): Liegt das Ende einer Piste höchstens so nah (m)
 * am Anfang einer anderen, schließen sie nahtlos aneinander an und gelten für die Auslastung als eine Einheit.
 * Gleich dem Einrastradius beim Bau: ein angehängtes Stück beginnt auf der Mittellinie, höchstens so weit vor dem Ende.
 */
export const PISTE_CHAIN_RADIUS = BRANCH_SNAP_RADIUS;

/** Ein Abzweig oder eine Einmündung gilt erst, wenn sie mindestens so weit (m) vor dem Ende der Zielpiste liegt bzw. hinter dem Einstieg. */
export const MIN_BRANCH_ALONG = 5;

/**
 * Übergang von Piste `from` auf Piste `to` ohne Station: Abzweig (der Anfang von `to` liegt auf `from`) und/oder
 * Einmündung (das Ende von `from` liegt auf `to`), jeweils bis PISTE_LINK_RADIUS. Ein Treffer ist null, wenn die Regel nicht greift.
 */
export function pisteJunction(
  from: readonly Vec2[],
  to: readonly Vec2[],
): { readonly branch: PolylineHit | null; readonly merge: PolylineHit | null } {
  const toStart = to[0];
  const fromEnd = from[from.length - 1];
  const branch = toStart ? closestPointOnPolyline(from, toStart) : null;
  const merge = fromEnd ? closestPointOnPolyline(to, fromEnd) : null;
  return {
    branch: branch !== null && branch.distance <= PISTE_LINK_RADIUS ? branch : null,
    merge: merge !== null && merge.distance <= PISTE_LINK_RADIUS && merge.along < polylineLength(to) - MIN_BRANCH_ALONG ? merge : null,
  };
}

/**
 * Bergstation als Knoten: Das Ende einer Piste und der Anfang einer anderen liegen im Verbindungsradius derselben
 * Bergstation (z. B. Pistenende an der Talstation eines oberen Lifts direkt daneben); der Anfang liegt höchstens
 * TRANSFER_MAX_UPHILL höher. Dann fahren Gäste vom Ende auf die dort beginnende Piste weiter (Kante im Netz).
 * Ohne `terrain` entfällt die Höhenprüfung.
 */
export function meetsAtTopStation(
  lifts: readonly Pick<Lift, 'top'>[],
  terrain: Pick<Terrain, 'heightAt'> | undefined,
  end: Vec2,
  start: Vec2,
): boolean {
  return (
    lifts.some((lift) => withinConnectionRadius(lift.top, end) && withinConnectionRadius(lift.top, start)) &&
    walkUphillOk(terrain, end, start)
  );
}

/** Liegen zwei Punkte im Verbindungsradius (Rand eingeschlossen)? */
export function withinConnectionRadius(a: Vec2, b: Vec2): boolean {
  return distance(a, b) <= CONNECTION_RADIUS;
}

/** Obergrenze (m) und Anteil der Kartentiefe für die Laufweite des „Tals“. */
export const VALLEY_RADIUS_MAX = 400;
export const VALLEY_RADIUS_DEPTH_SHARE = 0.15;

/** Laufweite um den Ankunftsort, die noch als „Tal“ zählt. */
export function valleyRadius(terrain: Pick<Terrain, 'depth'>): number {
  return Math.min(VALLEY_RADIUS_MAX, terrain.depth * VALLEY_RADIUS_DEPTH_SHARE);
}

/** Zählt der Punkt zum Tal (Zone 'valley' oder nahe am Ankunftsort)? Ein Pistenende im Tal ist immer angebunden. */
export function isInValley(terrain: Pick<Terrain, 'zoneAt' | 'arrival' | 'depth'>, point: Vec2): boolean {
  return terrain.zoneAt(point.x, point.z) === 'valley' || distance(point, terrain.arrival) <= valleyRadius(terrain);
}

/** Darf man von dieser Bergstation zu Fuß zu jener Talstation (bzw. Mittelstation) umsteigen? */
export function canTransfer(terrain: Pick<Terrain, 'heightAt'> | undefined, top: Vec2, bottom: Vec2): boolean {
  return withinConnectionRadius(top, bottom) && walkUphillOk(terrain, top, bottom);
}

/** Art einer Verbindungsstelle. */
export type ConnectionKind =
  /** Bergstation oder Mittelstation → Pistenanfang */
  | 'exit'
  /** Pistenende → Talstation oder Mittelstation */
  | 'entry'
  /** Bergstation → Talstation oder Mittelstation eines anderen Lifts */
  | 'transfer'
  /** Pistenende → Pistenanfang einer anderen Piste an derselben Bergstation (Bergstation als Knoten) */
  | 'continue';

/** Eine Verbindungsstelle: grün (connected) oder rot (knapp zu weit bzw. beim Umstieg zu weit bergauf). */
export interface ConnectionLink {
  readonly kind: ConnectionKind;
  /** Wo die Gäste herkommen (Station bzw. Pistenende). */
  readonly from: Vec2;
  /** Wo sie hinwollen (Pistenanfang bzw. Station). */
  readonly to: Vec2;
  /** Ids der beteiligten Anlagen (Lift bzw. Piste). */
  readonly fromId: Id;
  readonly toId: Id;
  readonly connected: boolean;
  /** Abstand der Punkte (m, waagerecht). */
  readonly distance: number;
}

/** Was connectionLinks vom Zustand braucht. Pisten mit nur einem Punkt (Vorschau) zählen nur mit dem Anfang. */
export interface ConnectionWorld {
  readonly lifts: readonly Pick<Lift, 'id' | 'bottom' | 'top' | 'middle'>[];
  readonly pistes: readonly Pick<Piste, 'id' | 'points'>[];
}

interface Station {
  readonly id: Id;
  readonly point: Vec2;
}

/**
 * Alle Verbindungsstellen zwischen Liften und Pisten:
 * - Pistenanfang: grün zu jeder Berg- oder Mittelstation im Verbindungsradius; ohne solche und ohne Abzweig auf
 *   einer anderen Piste rot zur nächsten Station bis NEAR_MISS_RADIUS.
 * - Pistenende: grün zu jeder Tal- oder Mittelstation im Radius; ohne solche, nicht im Tal und ohne Einmündung rot
 *   zur nächsten bis NEAR_MISS_RADIUS.
 * - Bergstation: grün zu jeder fremden Tal- oder Mittelstation im Radius (Höhenregel `walkUphillOk`);
 *   ohne solchen Umstieg rot zur nächsten fremden bis NEAR_MISS_RADIUS (zu weit oder zu hoch).
 * - Pistenende → Pistenanfang an derselben Bergstation (beide im Radius, Anfang nach `walkUphillOk` nicht zu hoch,
 *   kein Abzweig und keine Einmündung zwischen beiden): grün, Art 'continue' (die Knoten-Kante des Netzes).
 * Ohne `terrain` entfallen Höhenprüfung und Tal-Regel (einfache Tests, Vorschau ohne Gelände).
 */
export function connectionLinks(world: ConnectionWorld, terrain?: Terrain): ConnectionLink[] {
  const links: ConnectionLink[] = [];
  const exits: Station[] = [];
  const entries: Station[] = [];
  for (const lift of world.lifts) {
    exits.push({ id: lift.id, point: lift.top });
    entries.push({ id: lift.id, point: lift.bottom });
    if (lift.middle) {
      exits.push({ id: lift.id, point: lift.middle });
      entries.push({ id: lift.id, point: lift.middle });
    }
  }
  const onOtherPiste = (point: Vec2, own: Id): boolean =>
    world.pistes.some((p) => p.id !== own && p.points.length >= 2 && (closestPointOnPolyline(p.points, point)?.distance ?? Infinity) <= PISTE_LINK_RADIUS);
  const nearest = (stations: readonly Station[], point: Vec2): { station: Station; distance: number } | null => {
    let best: { station: Station; distance: number } | null = null;
    for (const station of stations) {
      const d = distance(station.point, point);
      if (d <= NEAR_MISS_RADIUS && (!best || d < best.distance)) best = { station, distance: d };
    }
    return best;
  };

  for (const piste of world.pistes) {
    const start = piste.points[0];
    if (!start) continue;
    let startLinked = false;
    for (const station of exits) {
      const d = distance(station.point, start);
      if (d > CONNECTION_RADIUS) continue;
      startLinked = true;
      links.push({ kind: 'exit', from: station.point, to: start, fromId: station.id, toId: piste.id, connected: true, distance: d });
    }
    if (!startLinked && !onOtherPiste(start, piste.id)) {
      const miss = nearest(exits, start);
      if (miss) links.push({ kind: 'exit', from: miss.station.point, to: start, fromId: miss.station.id, toId: piste.id, connected: false, distance: miss.distance });
    }
    const end = piste.points.length >= 2 ? piste.points[piste.points.length - 1] : undefined;
    if (!end) continue;
    let endLinked = false;
    for (const station of entries) {
      const d = distance(station.point, end);
      if (d > CONNECTION_RADIUS) continue;
      endLinked = true;
      links.push({ kind: 'entry', from: end, to: station.point, fromId: piste.id, toId: station.id, connected: true, distance: d });
    }
    if (!endLinked && !(terrain && isInValley(terrain, end)) && !onOtherPiste(end, piste.id)) {
      const miss = nearest(entries, end);
      if (miss) links.push({ kind: 'entry', from: end, to: miss.station.point, fromId: piste.id, toId: miss.station.id, connected: false, distance: miss.distance });
    }
  }

  for (const from of world.pistes) {
    const end = from.points.length >= 2 ? from.points[from.points.length - 1] : undefined;
    if (!end) continue;
    for (const to of world.pistes) {
      const start = to.points[0];
      if (to.id === from.id || !start || !meetsAtTopStation(world.lifts, terrain, end, start)) continue;
      const { branch, merge } = pisteJunction(from.points, to.points);
      if (branch || merge) continue;
      links.push({ kind: 'continue', from: end, to: start, fromId: from.id, toId: to.id, connected: true, distance: distance(end, start) });
    }
  }

  for (const lift of world.lifts) {
    const others = entries.filter((station) => station.id !== lift.id);
    let linked = false;
    for (const station of others) {
      if (!canTransfer(terrain, lift.top, station.point)) continue;
      linked = true;
      links.push({ kind: 'transfer', from: lift.top, to: station.point, fromId: lift.id, toId: station.id, connected: true, distance: distance(lift.top, station.point) });
    }
    if (linked) continue;
    const miss = nearest(others, lift.top);
    if (miss) links.push({ kind: 'transfer', from: lift.top, to: miss.station.point, fromId: lift.id, toId: miss.station.id, connected: false, distance: miss.distance });
  }
  return links;
}
