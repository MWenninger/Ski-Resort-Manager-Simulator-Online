// Anstell-Zone der Liftstationen, aus station-layout.ts herausgelöst.
// ---------------------------------------------------------------------------------------------------------------------
// Anstell-Zone: reine Darstellung, kein Zustandsfeld. Die Zone liegt vor jeder Tal-
// und Mittelstation: Serpentinen-Gassen zwischen Geländern, danach Treppe aufs Deck, Durchgang mit Drehkreuzen in der
// rechten Wand und die Wartelinie. Die Simulation (src/skiers/sim.ts) kennt sie nicht; die Darstellung
// stellt die Wartenden in diese Zone.
//
// Stationskoordinaten (`side`, `along`): Ursprung = Stationsmitte auf der Fahrlinie (bei der Mittelstation der Punkt auf der
// Fahrlinie), `along` in Fahrtrichtung der Bergfahrt (bergauf), `side` nach rechts in Fahrtrichtung, also zum
// Bergfahrt-Strang hin (der Strang der Bergfahrt hängt bei `side = +CABLE_OFFSET`, die Talfahrt links). Das ist
// `rightOf(dir)` aus src/core/geometry.ts, nicht die `at3`-Seite aus lift-stations.ts (dort ist plus links).
// ---------------------------------------------------------------------------------------------------------------------
import { CABLE_OFFSET, LOAD_ALONG, MIN_PLINTH, STATION_SPECS } from './station-specs';
import { toWorld } from './station-frame';
import type { StationFrame, StationKind } from './station-frame';
import type { LiftType, Vec2 } from './state';

/** Breite einer Gasse zwischen den Geländern (m). */
export const QUEUE_LANE_WIDTH = 1.8;
/** Abstand zweier Wartender entlang des Weges (m). */
export const QUEUE_SPACING = 1.6;
/** Höhe der Geländer (m). */
export const QUEUE_RAIL_HEIGHT = 1.1;
/** Abstand der Zone zur Rückwand (Stirnseite) der Station (m). */
export const QUEUE_BACK_GAP = 1;
/** Abstand der Mitte des inneren Treppenlaufs von der Seitenwand der Station (m). */
export const QUEUE_STAIR_OFFSET = 1.5;
/** Breite eines Treppenlaufs (m). */
export const QUEUE_STAIR_WIDTH = 1.6;
/** Abstand zwischen innerem und äußerem Treppenlauf (m). */
export const QUEUE_STAIR_GAP = 0.3;
/** Steigung der Treppe (Höhe je Meter Lauf): steil und kompakt, rund 35°. */
export const QUEUE_STAIR_SLOPE = 0.7;
/** Die Läufe werden für Deckhöhe + so viel (m) ausgelegt: das Gelände am Treppenfuß liegt meist etwas tiefer als die Stationsmitte. */
export const QUEUE_STAIR_EXTRA_RISE = 1;
/** Kürzester Treppenlauf (m). */
export const QUEUE_STAIR_MIN_FLIGHT = 2;
/** Tiefe des Wendepodests (Kehre) zwischen den beiden Läufen (m, in `along`). */
export const QUEUE_TURN_DEPTH = 1.8;
/** Breite der Wandöffnung mit den Drehkreuzen (m): zwei Durchgänge. */
export const QUEUE_GATE_WIDTH = 4;
/** Abstand zwischen den beiden Drehkreuzen (m). */
export const QUEUE_GATE_SPACING = 2;
/**
 * Das Drehkreuz, durch das der Weg führt, liegt `QUEUE_GATE_SETBACK` m hinter der Scheibe; die Einstiegslinie liegt bei
 * `+LOAD_ALONG` vor der Scheibe: Drehkreuz und Wartelinie (`along = −LOAD_ALONG − QUEUE_GATE_SETBACK`) stehen also rund
 * `2 · LOAD_ALONG + QUEUE_GATE_SETBACK` m hinter der Einstiegslinie (in `along`).
 */
export const QUEUE_GATE_SETBACK = 1.5;
/** Wartelinie (Platz 0 bei Seilbahnen): so weit innen vor dem Drehkreuz (m, von der Wandmitte nach innen). */
export const QUEUE_WAIT_INSET = 1.7;

/** Maße der Zone je Typ: Gassen (Serpentinen) und Länge einer Gasse; die Plätze liefert `queueSlotCount` (Wartende je 1,6 m). */
export interface QueueZoneSpec {
  readonly lanes: number;
  /** Länge einer Gasse quer zur Fahrtrichtung (m): Stationsbreite − 2 m, beim Schlepplift 6,4 m (4 Plätze). */
  readonly laneLength: number;
}

export const QUEUE_ZONE_SPECS: Readonly<Record<LiftType, QueueZoneSpec>> = {
  drag: { lanes: 2, laneLength: 6.4 },
  chair4: { lanes: 3, laneLength: STATION_SPECS.chair4.width - 2 },
  chair6: { lanes: 4, laneLength: STATION_SPECS.chair6.width - 2 },
  chair8: { lanes: 5, laneLength: STATION_SPECS.chair8.width - 2 },
  gondola: { lanes: 5, laneLength: STATION_SPECS.gondola.width - 2 },
};

/** Höhe eines Punktes der Zone: Gelände `groundY` unter dem Punkt, Deckhöhe `deckY`; `rise` 0 = Boden, 1 = Deck (Treppe dazwischen). */
export function queueHeight(rise: number, groundY: number, deckY: number): number {
  return groundY + (deckY - groundY) * rise;
}

/** Höhe des Decks bzw. Sockels der Station über dem Gelände in Stationsmitte (m): beim Schlepplift der niedrige Sockel. */
export function stationFloorHeight(type: LiftType): number {
  return Math.max(STATION_SPECS[type].deck, MIN_PLINTH);
}

/** Aufbau der Zone (gemeinsam für den Weg und das Modell). Die Seiten sind die der nicht gespiegelten Anordnung; `queueMapSide` wendet die Spiegelung an. */
export interface QueueZoneLayout {
  readonly type: LiftType;
  readonly which: StationKind;
  readonly lanes: number;
  readonly laneLength: number;
  /** `along` der Geländerlinie nächst der Station (Linie 0); die Gassen liegen dahinter (kleineres `along`). */
  readonly rearAlong: number;
  /** Seite (−1 links, 1 rechts, nicht gespiegelt), an der der Weg in die Zone eintritt (Gasse 0, die der Station nächste). */
  readonly entryEnd: 1 | -1;
  /** Seite (Mitte) des inneren Treppenlaufs an der Wand (bzw. beim Schlepplift des Gehwegs zur Wartelinie). */
  readonly columnSide: number;
  /** Seite (Mitte) des äußeren Treppenlaufs und des Gehwegs von den Gassen zum Treppenfuß. */
  readonly outerSide: number;
  /** Mittelstation: die Zone steht gespiegelt rechts neben der Treppe (Seite' = 2 · `mirrorSide` − Seite). */
  readonly mirrored: boolean;
  readonly mirrorSide: number;
  /** Treppe aufs Deck und Wandöffnung (alle außer Schlepplift). */
  readonly hasStair: boolean;
  /** `along` des Drehkreuzes, durch das der Weg führt (nur mit Treppe). */
  readonly gateAlong: number;
  /**
   * Treppe mit Kehre längs der rechten Wand (nur mit Treppe): Fuß am äußeren Lauf bei `footAlong`, erster Lauf nach vorn
   * (bergauf) bis `turnAlong`, Wendepodest bis `turnEnd`, zweiter Lauf am inneren Lauf zurück bis `stairTopAlong` (Ende der
   * Wandöffnung), dort das Podest vor der Öffnung. `turnRise`: Anteil der Höhe (0 Fuß, 1 Deck) am Wendepodest.
   */
  readonly footAlong: number;
  readonly turnAlong: number;
  readonly turnEnd: number;
  readonly turnRise: number;
  readonly stairTopAlong: number;
  /** Wandöffnung der rechten Wand, von … bis … in `along` (nur mit Treppe). */
  readonly opening: readonly [number, number];
  /** Platz 0 (Wartelinie): bei Seilbahnen innen vor dem Drehkreuz, beim Schlepplift am Bergfahrt-Strang. */
  readonly waitSide: number;
  readonly waitAlong: number;
}

/** `along` der Geländerlinie `r` (0 = der Station nächste, `lanes` = äußerste). */
export function queueRailAlong(layout: QueueZoneLayout, r: number): number {
  return layout.rearAlong - QUEUE_LANE_WIDTH * r;
}

/** `along` der Mitte von Gasse `k` (0 = der Station nächste). */
export function queueLaneAlong(layout: QueueZoneLayout, k: number): number {
  return layout.rearAlong - QUEUE_LANE_WIDTH * (k + 0.5);
}

/**
 * Laufrichtung in Gasse `k` (nicht gespiegelt): 1 = nach rechts. Die letzte Gasse (die äußerste, `lanes − 1`) läuft nach
 * rechts zur Treppe; davor wechselt die Richtung je Gasse. Der Weg beginnt in Gasse 0 am Ende `entryEnd`.
 */
export function queueLaneDirection(layout: QueueZoneLayout, k: number): 1 | -1 {
  return (layout.lanes - 1 - k) % 2 === 0 ? 1 : -1;
}

/** Spiegelung der Zone der Mittelstation: Seite `side` der nicht gespiegelten Anordnung → tatsächliche Seite. */
export function queueMapSide(layout: QueueZoneLayout, side: number): number {
  return layout.mirrored ? 2 * layout.mirrorSide - side : side;
}

/**
 * Aufbau der Zone von Station `which` bei Typ `type`. Die Gassen liegen hinter der Station (vom Berg weg): `lanes` Gassen
 * quer zur Fahrtrichtung zwischen Geländern, 1 m hinter der Rückwand beginnend. Der Weg beginnt in der der Station nächsten
 * Gasse, läuft in Serpentinen nach hinten und von der äußersten Gasse auf einem Gehweg außen an der rechten Seite der
 * Station entlang nach vorn zum Treppenfuß. Die Treppe läuft parallel zur rechten Hallenwand (nicht
 * quer abstehen, kompakt): erster Lauf außen nach vorn, Wendepodest (Kehre), zweiter Lauf innen an der Wand zurück bis zum
 * Podest vor der Wandöffnung. Die Läufe sind für Deck + 1 m bei Steigung 0,7 ausgelegt (Sessel rund 12 m Lauf, Gondel rund
 * 15 m); der Fuß liegt am Anfang der Wandöffnung, so bleiben Gehweg und Podest auf verschiedenen Läufen.
 * Gerade Gassenzahl: der Eingang liegt dann am rechten Ende (damit die letzte Gasse rechts endet).
 * Mittelstation: die Gassen stehen gespiegelt rechts neben Gehweg und Treppe (hinter der Station hängt das Seil mit den
 * Fahrzeugen).
 */
export function queueZoneLayout(type: LiftType, which: StationKind): QueueZoneLayout {
  const spec = QUEUE_ZONE_SPECS[type];
  const station = STATION_SPECS[type];
  const half = station.width / 2;
  const hasStair = station.deck > 0;
  const lanes = spec.lanes;
  const firstDirection = (lanes - 1) % 2 === 0 ? 1 : -1;
  const gateAlong = -LOAD_ALONG[type] - QUEUE_GATE_SETBACK;
  const columnSide = hasStair ? half + QUEUE_STAIR_OFFSET : spec.laneLength / 2 + 1;
  const outerSide = columnSide + QUEUE_STAIR_WIDTH + QUEUE_STAIR_GAP;
  const base = {
    type,
    which,
    lanes,
    laneLength: spec.laneLength,
    rearAlong: -(station.length / 2 + QUEUE_BACK_GAP),
    entryEnd: (firstDirection === 1 ? -1 : 1) as 1 | -1,
    mirrored: which === 'middle' && hasStair,
    // Die gespiegelten Gassen beginnen eine Gassenbreite neben dem äußeren Lauf.
    mirrorSide: (outerSide + QUEUE_STAIR_WIDTH / 2 + QUEUE_LANE_WIDTH + spec.laneLength / 2) / 2,
    hasStair,
    columnSide,
    outerSide,
  };
  if (hasStair) {
    const opening: [number, number] = [gateAlong - 1, gateAlong - 1 + QUEUE_GATE_WIDTH];
    const top = opening[1];
    const foot = opening[0];
    const run = (station.deck + QUEUE_STAIR_EXTRA_RISE) / QUEUE_STAIR_SLOPE;
    const second = Math.max(QUEUE_STAIR_MIN_FLIGHT, (run - (top - foot)) / 2);
    const first = second + (top - foot);
    const turnAlong = top + second;
    return {
      ...base,
      gateAlong,
      footAlong: foot,
      turnAlong,
      turnEnd: turnAlong + QUEUE_TURN_DEPTH,
      turnRise: first / (first + second),
      stairTopAlong: top,
      opening,
      waitSide: half - QUEUE_WAIT_INSET,
      waitAlong: gateAlong,
    };
  }
  const waitAlong = -LOAD_ALONG[type] - QUEUE_GATE_SETBACK;
  return {
    ...base,
    gateAlong: waitAlong,
    footAlong: waitAlong,
    turnAlong: waitAlong,
    turnEnd: waitAlong,
    turnRise: 0,
    stairTopAlong: waitAlong,
    opening: [waitAlong, waitAlong],
    waitSide: CABLE_OFFSET[type],
    waitAlong,
  };
}

/** Abschnitt des Weges: Gassen (Serpentinen), Gehweg ebenerdig, Treppe (steigt, mit Wendepodest), Deck (Podest, Wandöffnung, Wartelinie). */
export type QueueSectionKind = 'lane' | 'walk' | 'stair' | 'deck';

/** Punkt des Weges in Stationskoordinaten; `rise` 0 = Boden, 1 = Deckhöhe (siehe `queueHeight`). */
export interface QueuePoint {
  readonly side: number;
  readonly along: number;
  readonly rise: number;
}

export interface QueueSection {
  readonly kind: QueueSectionKind;
  /** Weglänge ab dem Zoneneingang, bei der der Abschnitt beginnt bzw. endet (m). */
  readonly from: number;
  readonly to: number;
}

/** Der Weg der Wartenden als Linienzug vom Zoneneingang bis zur Wartelinie (Platz 0). */
export interface QueuePath {
  readonly points: readonly QueuePoint[];
  /** Weglänge vom Zoneneingang bis zu `points[i]` (m). */
  readonly cumulative: readonly number[];
  readonly length: number;
  readonly sections: readonly QueueSection[];
  readonly layout: QueueZoneLayout;
}

const pathCache = new Map<string, QueuePath>();

/** Treppenfuß (Stationskoordinaten): Hier beginnt der erste Lauf; die Höhe der Treppe rechnet ab dem Gelände an diesem Punkt (`queueStairHeight`). */
export function queueStairFoot(layout: QueueZoneLayout): { readonly side: number; readonly along: number } {
  return { side: layout.outerSide, along: layout.footAlong };
}

/**
 * Höhe eines Punktes auf Treppe, Wendepodest oder Deck (`rise` > 0): linear zwischen dem Gelände am Treppenfuß `footY` und
 * dem Deck `deckY`; Modell (Stufen, Podeste) und Figuren rechnen beide so, damit die Figuren auf den Stufen stehen. Bei
 * `rise` 0 (Gassen, Gehweg) gilt das Gelände unter dem Punkt (`queueHeight` mit dem örtlichen Gelände).
 */
export function queueStairHeight(rise: number, footY: number, deckY: number): number {
  return queueHeight(rise, footY, deckY);
}

/**
 * Weg der Wartenden einer Station: Zoneneingang (erster Punkt) → Serpentinen durch alle Gassen → (mit Treppe: Gehweg außen
 * an der rechten Seite nach vorn zum Treppenfuß, erster Lauf nach vorn, Wendepodest, zweiter Lauf an der Wand zurück,
 * Podest, durch die Wandöffnung) → Wartelinie (letzter Punkt = Platz 0). Beim Schlepplift führt der Weg nach der letzten
 * Gasse ebenerdig zum Bergfahrt-Strang. Reine Funktion (Ergebnis wird zwischengespeichert); nur die Zone selbst, keine
 * Geländehöhe (die Höhe gibt `queueHeight` bzw. `queueStairHeight`).
 */
export function queueZonePath(type: LiftType, which: StationKind): QueuePath {
  const key = `${type}/${which}`;
  const cached = pathCache.get(key);
  if (cached) return cached;
  const layout = queueZoneLayout(type, which);
  const half = STATION_SPECS[type].width / 2;
  const inset = layout.laneLength / 2 - QUEUE_LANE_WIDTH / 2;
  const points: QueuePoint[] = [];
  const mapped = (side: number, along: number, rise = 0): QueuePoint => ({ side: queueMapSide(layout, side), along, rise });
  points.push(mapped(layout.entryEnd * (layout.laneLength / 2 + QUEUE_LANE_WIDTH / 2), queueLaneAlong(layout, 0)));
  for (let k = 0; k < layout.lanes; k++) {
    const d = queueLaneDirection(layout, k);
    points.push(mapped(-d * inset, queueLaneAlong(layout, k)));
    points.push(mapped(d * inset, queueLaneAlong(layout, k)));
  }
  const laneEnd = points.length - 1;
  const lastAlong = queueLaneAlong(layout, layout.lanes - 1);
  let footIndex: number;
  let stairEnd: number;
  if (layout.hasStair) {
    const turnMid = layout.turnAlong + QUEUE_TURN_DEPTH / 2;
    points.push({ side: layout.outerSide, along: lastAlong, rise: 0 });
    points.push({ side: layout.outerSide, along: layout.footAlong, rise: 0 });
    footIndex = points.length - 1;
    points.push({ side: layout.outerSide, along: layout.turnAlong, rise: layout.turnRise });
    points.push({ side: layout.outerSide, along: turnMid, rise: layout.turnRise });
    points.push({ side: layout.columnSide, along: turnMid, rise: layout.turnRise });
    points.push({ side: layout.columnSide, along: layout.turnAlong, rise: layout.turnRise });
    points.push({ side: layout.columnSide, along: layout.stairTopAlong, rise: 1 });
    stairEnd = points.length - 1;
    points.push({ side: layout.columnSide, along: layout.gateAlong, rise: 1 });
    // Drehkreuz in der Wand (Wandmitte bei `half − 0,3`) und Wartelinie innen davor.
    points.push({ side: half - 0.3, along: layout.gateAlong, rise: 1 });
    points.push({ side: layout.waitSide, along: layout.waitAlong, rise: 1 });
  } else {
    points.push({ side: layout.columnSide, along: lastAlong, rise: 0 });
    footIndex = points.length - 1;
    stairEnd = footIndex;
    points.push({ side: layout.columnSide, along: layout.waitAlong, rise: 0 });
    points.push({ side: layout.waitSide, along: layout.waitAlong, rise: 0 });
  }
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as QueuePoint;
    const b = points[i] as QueuePoint;
    cumulative.push((cumulative[i - 1] ?? 0) + Math.hypot(b.side - a.side, b.along - a.along));
  }
  const length = cumulative[cumulative.length - 1] ?? 0;
  const at = (i: number): number => cumulative[i] ?? 0;
  const sections: QueueSection[] = [{ kind: 'lane', from: 0, to: at(laneEnd) }];
  if (layout.hasStair) {
    sections.push({ kind: 'walk', from: at(laneEnd), to: at(footIndex) });
    sections.push({ kind: 'stair', from: at(footIndex), to: at(stairEnd) });
    sections.push({ kind: 'deck', from: at(stairEnd), to: length });
  } else {
    sections.push({ kind: 'walk', from: at(laneEnd), to: length });
  }
  const path: QueuePath = { points, cumulative, length, sections, layout };
  pathCache.set(key, path);
  return path;
}

/** Zoneneingang: der Punkt, an dem Gehende (Parkplatz, Pistenende) in die Zone treten und hinten in der Schlange landen. */
export function queueEntry(type: LiftType, which: StationKind): QueuePoint {
  return queueZonePath(type, which).points[0] as QueuePoint;
}

/** Ein Punkt des Weges mit Laufrichtung (Einheitsvektor in Stationskoordinaten) und Abschnitt. */
export interface QueuePose extends QueuePoint {
  readonly headingSide: number;
  readonly headingAlong: number;
  readonly kind: QueueSectionKind;
}

/** Punkt in Weglänge `distance` ab dem Zoneneingang (0 bis `path.length`, außerhalb festgehalten). */
export function queuePointAt(path: QueuePath, distance: number): QueuePose {
  const d = Math.min(path.length, Math.max(0, distance));
  const last = path.points.length - 1;
  let lo = 0;
  let hi = last - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((path.cumulative[mid] ?? Infinity) <= d) lo = mid;
    else hi = mid - 1;
  }
  const a = path.points[lo] as QueuePoint;
  const b = path.points[lo + 1] as QueuePoint;
  const start = path.cumulative[lo] ?? 0;
  const segment = (path.cumulative[lo + 1] ?? start) - start;
  const t = segment > 0 ? Math.min(1, Math.max(0, (d - start) / segment)) : 0;
  const headingSide = segment > 0 ? (b.side - a.side) / segment : 0;
  const headingAlong = segment > 0 ? (b.along - a.along) / segment : 1;
  let kind: QueueSectionKind = 'lane';
  for (const section of path.sections) {
    if (d >= section.from && d <= section.to) kind = section.kind;
  }
  return {
    side: a.side + (b.side - a.side) * t,
    along: a.along + (b.along - a.along) * t,
    rise: a.rise + (b.rise - a.rise) * t,
    headingSide,
    headingAlong,
    kind,
  };
}

/** Platz `index` der Schlange: 0 = Wartelinie (vorn), jeder weitere `QUEUE_SPACING` weiter zurück auf dem Weg; hinter dem Zoneneingang bleibt der Platz am Eingang. */
export function queueSlot(path: QueuePath, index: number): QueuePose {
  return queuePointAt(path, path.length - Math.max(0, index) * QUEUE_SPACING);
}

/** Anzahl der Plätze auf dem ganzen Weg (Gassen, Gehweg, Treppe und Deck): vom Zoneneingang bis zur Wartelinie im Abstand `QUEUE_SPACING`. */
export function queueSlotCount(path: QueuePath): number {
  return Math.floor(path.length / QUEUE_SPACING + 1e-9) + 1;
}

/** Rechteck der Zone in Stationskoordinaten (Geländer, Gehweg, Treppe, Podeste), um `margin` erweitert. */
export interface QueueBounds {
  readonly side0: number;
  readonly side1: number;
  readonly along0: number;
  readonly along1: number;
}

export function queueZoneBounds(type: LiftType, which: StationKind, margin = 0): QueueBounds {
  const path = queueZonePath(type, which);
  const layout = path.layout;
  const xs: number[] = [];
  const zs: number[] = [];
  for (const p of path.points) {
    xs.push(p.side - QUEUE_LANE_WIDTH / 2, p.side + QUEUE_LANE_WIDTH / 2);
    zs.push(p.along);
  }
  // Geländer: Enden der Gassen und die äußerste Linie.
  for (const e of [-1, 1]) xs.push(queueMapSide(layout, (e * layout.laneLength) / 2));
  zs.push(queueRailAlong(layout, 0), queueRailAlong(layout, layout.lanes));
  if (layout.hasStair) {
    xs.push(layout.columnSide - QUEUE_STAIR_WIDTH / 2, layout.outerSide + QUEUE_STAIR_WIDTH / 2);
    zs.push(layout.opening[0], layout.opening[1], layout.turnEnd);
  }
  return {
    side0: Math.min(...xs) - margin,
    side1: Math.max(...xs) + margin,
    along0: Math.min(...zs) - margin,
    along1: Math.max(...zs) + margin,
  };
}

/**
 * Grundriss der Anstell-Zone als geschlossener Umriss (Rechteck, fünf Punkte, Weltkoordinaten x/z) für die Anzeige im Bau-Geist:
 * `queueZoneBounds` (Geländer, Treppe, Podest) um `margin` erweitert, im Koordinatensystem `frame` der Station.
 * Nur Darstellung, keine Bauregel.
 */
export function queueZoneOutline(frame: StationFrame, type: LiftType, which: StationKind, margin = 0): Vec2[] {
  const b = queueZoneBounds(type, which, margin);
  return [
    toWorld(frame, b.side0, b.along0),
    toWorld(frame, b.side1, b.along0),
    toWorld(frame, b.side1, b.along1),
    toWorld(frame, b.side0, b.along1),
    toWorld(frame, b.side0, b.along0),
  ];
}
