// Anstell-Zone der Liftstationen (Paket Q2 Abschnitt B), aus station-layout.ts herausgelöst.
// ---------------------------------------------------------------------------------------------------------------------
// Anstell-Zone: reine Darstellung, kein Zustandsfeld. Inzwischen (der Wartebereich mit den Zäunen kommt komplett
// weg) gibt es keine Serpentinen-Gassen und keine Geländer mehr: Die Wartenden stehen in einer geraden Reihe auf dem Schnee, die
// am Rampenfuß beginnt und quer zur Wand nach außen läuft (`QUEUE_ROW_LENGTH`), dann geht es die kurze Schneerampe quer zur rechten
// Hallenwand hinauf aufs Podest (seit 2.5.29 quer), durch die Drehkreuze in der Wand zur Wartelinie. Beim Schlepplift
// (ohne Rampe) läuft die Reihe ebenerdig quer bis zum Bergfahrt-Strang. Namen mit „Stair“ (`hasStair`, `queueStairFoot`,
// `queueStairHeight`, Abschnitt `'stair'`) stammen aus der Treppenzeit und meinen die Rampe; der Abschnitt `'lane'` ist die Reihe.
// Die Simulation (src/skiers/sim.ts) kennt die Zone nicht; die Darstellung stellt die Wartenden hinein.
//
// Stationskoordinaten (`side`, `along`): Ursprung = Stationsmitte auf der Fahrlinie (bei der Mittelstation der Punkt auf der
// Fahrlinie), `along` in Fahrtrichtung der Bergfahrt (bergauf), `side` nach rechts in Fahrtrichtung, also zum
// Bergfahrt-Strang hin (der Strang der Bergfahrt hängt bei `side = +CABLE_OFFSET`, die Talfahrt links). Das ist
// `rightOf(dir)` aus src/core/geometry.ts, nicht die `at3`-Seite aus lift-stations.ts (dort ist plus links).
// ---------------------------------------------------------------------------------------------------------------------
import { CABLE_OFFSET, LOAD_ALONG, MIN_PLINTH, STATION_SPECS, type StationRect } from './station-specs';
import { toWorld } from './station-frame';
import type { StationFrame, StationKind } from './station-frame';
import type { LiftType, Vec2 } from './state';

// Maße inzwischen (Maßstab: ein Mensch ist 1,8 m); vorher für 2,5-fach große Figuren rund doppelt so groß.
/** Breite der Reihe der Wartenden (m; Rodung, Umriss; früher Breite einer Gasse zwischen den Geländern). */
export const QUEUE_LANE_WIDTH = 1;
/** Abstand zweier Wartender entlang des Weges (m, mit Skiern; vorher 1,6). */
export const QUEUE_SPACING = 0.8;
/** Bezugshöhe für Pfosten der Stationsbausteine (m; aus der Zeit der Geländer, `createStationLocal`). */
export const QUEUE_RAIL_HEIGHT = 1.1;
/**
 * Länge der Reihe der Wartenden auf dem Schnee (m), vom Rampenfuß (beim Schlepplift vom Strang aus gesehen ab `QUEUE_DRAG_ROW_START`)
 * quer zur Wand nach außen; inzwischen statt der Serpentinen-Gassen. Mehr Wartende, als Plätze auf Reihe, Rampe und Deck
 * passen, werden nicht gezeigt (`queueSlotCount`).
 */
export const QUEUE_ROW_LENGTH = 12;
/** Schlepplift: die Reihe beginnt so weit (m) rechts vom Bergfahrt-Strang (Platz 0 steht am Strang). */
export const QUEUE_DRAG_ROW_START = 1;
/** Tiefe des Podests vor der Wandöffnung (m, quer zur Wand): Platz für die Gäste vor den Drehkreuzen, am Podest endet die Rampe. */
export const QUEUE_LANDING_DEPTH = 1;
/** Abstand des Podests von der Wandmitte nach außen (m): am Rand des Betonsockels. */
export const QUEUE_LANDING_WALL_GAP = 0.3;
/** Länge der Rampe je Meter Höhenunterschied (m): rund 1:8, flach genug für Gäste mit Skiern, ohne Stufen. Die Rampe liegt quer zur Wand (Anstieg in `side`) und ist so breit wie die Wandöffnung (`QUEUE_GATE_WIDTH`). */
export const QUEUE_RAMP_RUN_PER_RISE = 8;
/** Kürzeste Rampe (m). */
export const QUEUE_RAMP_MIN_RUN = 2.5;
/** Breite der Wandöffnung mit den Drehkreuzen (m): zwei Durchgänge (vorher 4). */
export const QUEUE_GATE_WIDTH = 2.6;
/** Abstand zwischen den beiden Drehkreuzen (m; vorher 2). */
export const QUEUE_GATE_SPACING = 1.2;
/** Die Wandöffnung beginnt so weit (m) vor dem ersten Drehkreuz: die beiden Drehkreuze stehen mittig in der Öffnung. */
export const QUEUE_GATE_LEAD = (QUEUE_GATE_WIDTH - QUEUE_GATE_SPACING) / 2;
/**
 * Das Drehkreuz, durch das der Weg führt, liegt `QUEUE_GATE_SETBACK` m hinter der Scheibe; die Einstiegslinie liegt bei
 * `+LOAD_ALONG` vor der Scheibe: Drehkreuz und Wartelinie (`along = −LOAD_ALONG − QUEUE_GATE_SETBACK`) stehen also rund
 * `2 · LOAD_ALONG + QUEUE_GATE_SETBACK` m hinter der Einstiegslinie (in `along`).
 */
export const QUEUE_GATE_SETBACK = 1;
/** Wartelinie (Platz 0 bei Seilbahnen): so weit innen vor dem Drehkreuz (m, von der Wandmitte nach innen; vorher 1,7). */
export const QUEUE_WAIT_INSET = 1;

/** Höhe eines Punktes der Zone: Gelände `groundY` unter dem Punkt, Deckhöhe `deckY`; `rise` 0 = Boden, 1 = Deck (Rampe dazwischen). */
export function queueHeight(rise: number, groundY: number, deckY: number): number {
  return groundY + (deckY - groundY) * rise;
}

/** Höhe des Decks bzw. Sockels der Station über dem Gelände in Stationsmitte (m): beim Schlepplift der niedrige Sockel. */
export function stationFloorHeight(type: LiftType): number {
  return Math.max(STATION_SPECS[type].deck, MIN_PLINTH);
}

/** Aufbau der Zone (gemeinsam für den Weg, das Modell und den Einstieg im Fahrmodus). Nie gespiegelt, auch an der Mittelstation. */
export interface QueueZoneLayout {
  readonly type: LiftType;
  readonly which: StationKind;
  /** `side` des Rampenfußes (beim Schlepplift der Anfang der Reihe am Strang); die Reihe läuft von hier um `QUEUE_ROW_LENGTH` nach außen. */
  readonly columnSide: number;
  /** `side` des äußeren Endes der Reihe (Zoneneingang). */
  readonly rowEndSide: number;
  /** Rampe aufs Deck und Wandöffnung (alle außer Schlepplift; Name aus der Treppenzeit). */
  readonly hasStair: boolean;
  /** `along` der Spur von Reihe, Rampe und Drehkreuz, durch das der Weg führt. */
  readonly gateAlong: number;
  /**
   * Rampe (nur mit Rampe) quer zur rechten Wand, Anstieg nur in `side`: Fuß außen bei `columnSide` (Gelände), oben bei
   * `rampTopSide` (Deckhöhe, = Außenkante des Podests), Länge `rampRun`; in `along` liegt sie über der ganzen Wandöffnung
   * (`opening`), dahinter (zur Wand hin) das Podest vor der Öffnung.
   */
  readonly rampTopSide: number;
  readonly rampRun: number;
  /** Wandöffnung der rechten Wand, von … bis … in `along` (nur mit Rampe); zugleich Breite von Rampe und Podest. */
  readonly opening: readonly [number, number];
  /** Platz 0 (Wartelinie): bei Seilbahnen innen vor dem Drehkreuz, beim Schlepplift am Bergfahrt-Strang. */
  readonly waitSide: number;
  readonly waitAlong: number;
}

/**
 * Aufbau der Zone von Station `which` bei Typ `type`. Seilbahnen: Rampe quer zur rechten Hallenwand vor der Wandöffnung, Länge
 * `QUEUE_RAMP_RUN_PER_RISE` × Deckhöhe (mindestens `QUEUE_RAMP_MIN_RUN`), Podest zwischen Wand und Rampe; die Reihe der Wartenden
 * schließt außen am Rampenfuß an. Schlepplift: Reihe ebenerdig quer zum Strang. Tal- und Mittelstation sind gleich aufgebaut.
 */
export function queueZoneLayout(type: LiftType, which: StationKind): QueueZoneLayout {
  const station = STATION_SPECS[type];
  const half = station.width / 2;
  const hasStair = station.deck > 0;
  const gateAlong = -LOAD_ALONG[type] - QUEUE_GATE_SETBACK;
  if (hasStair) {
    const rampRun = Math.max(QUEUE_RAMP_MIN_RUN, station.deck * QUEUE_RAMP_RUN_PER_RISE);
    const rampTopSide = half + QUEUE_LANDING_WALL_GAP + QUEUE_LANDING_DEPTH;
    const columnSide = rampTopSide + rampRun;
    return {
      type,
      which,
      columnSide,
      rowEndSide: columnSide + QUEUE_ROW_LENGTH,
      hasStair,
      gateAlong,
      rampTopSide,
      rampRun,
      opening: [gateAlong - QUEUE_GATE_LEAD, gateAlong - QUEUE_GATE_LEAD + QUEUE_GATE_WIDTH],
      waitSide: half - QUEUE_WAIT_INSET,
      waitAlong: gateAlong,
    };
  }
  const columnSide = CABLE_OFFSET[type] + QUEUE_DRAG_ROW_START;
  return {
    type,
    which,
    columnSide,
    rowEndSide: columnSide + QUEUE_ROW_LENGTH,
    hasStair,
    gateAlong,
    rampTopSide: columnSide,
    rampRun: 0,
    opening: [gateAlong, gateAlong],
    waitSide: CABLE_OFFSET[type],
    waitAlong: gateAlong,
  };
}

/** Abschnitt des Weges: Reihe auf dem Schnee (`'lane'`), Rampe (steigt), Deck (Podest, Wandöffnung, Wartelinie); `'walk'` kommt inzwischen nicht mehr vor. */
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

/**
 * Rampenfuß (Stationskoordinaten): Hier beginnt die Rampe außen in der Mitte ihrer Breite (auf Höhe der Drehkreuz-Spur
 * `gateAlong`); ihre Höhe rechnet ab dem Gelände an diesem Punkt (`queueStairHeight`).
 */
export function queueStairFoot(layout: QueueZoneLayout): { readonly side: number; readonly along: number } {
  return { side: layout.columnSide, along: layout.gateAlong };
}

/**
 * Teile der Rampe (Stationskoordinaten): die Rampe selbst (quer zur Wand: Fuß außen bei `side1` am Gelände, oben bei `side0` auf
 * Deckhöhe; Breite in `along` = Wandöffnung) und das Podest vor der Wandöffnung auf Deckhöhe (zwischen Wand und Rampe). Die Darstellung (`queue-zone-render.ts`) liest dieselben Zahlen. Reihe und Drehkreuze gehören nicht dazu.
 */
export interface QueueRampParts {
  readonly ramp: StationRect;
  readonly landing: StationRect;
}

/** Teile der Rampe einer Zone, null ohne Rampe (Schlepplift). */
export function queueRampParts(layout: QueueZoneLayout): QueueRampParts | null {
  if (!layout.hasStair) return null;
  const wallHalf = STATION_SPECS[layout.type].width / 2;
  const [along0, along1] = layout.opening;
  return {
    ramp: { side0: layout.rampTopSide, side1: layout.columnSide, along0, along1 },
    landing: { side0: wallHalf + QUEUE_LANDING_WALL_GAP, side1: layout.rampTopSide, along0, along1 },
  };
}

/**
 * Grundrisse der massiven Teile der Anstell-Zone für die Hindernisse des Fahrmodus: leer. Rampe und Podest sind inzwischen
 * niedrige, schneebedeckte Flächen (Deck `STATION_DECK_RISE`), keine Hindernisse; Hallenwände und Technikraum stehen anderswo.
 */
export function queueZoneSolids(_type: LiftType, _which: StationKind): StationRect[] {
  return [];
}

/**
 * Höhe eines Punktes auf Rampe oder Deck (`rise` > 0): linear zwischen dem Gelände am Rampenfuß `footY` und dem Deck `deckY`;
 * Modell (Rampe, Podest) und Figuren rechnen beide so, damit die Figuren auf dem Schnee stehen. Bei `rise` 0 (Reihe)
 * gilt das Gelände unter dem Punkt (`queueHeight` mit dem örtlichen Gelände).
 */
export function queueStairHeight(rise: number, footY: number, deckY: number): number {
  return queueHeight(rise, footY, deckY);
}

/**
 * Weg der Wartenden einer Station: Zoneneingang (erster Punkt, äußeres Ende der Reihe) → gerade Reihe quer zur Wand bis zum
 * Rampenfuß → (mit Rampe: Rampe quer zur Wand aufs Deck, Podest, durch die Wandöffnung) → Wartelinie (letzter Punkt = Platz 0).
 * Beim Schlepplift läuft die Reihe ebenerdig bis zum Bergfahrt-Strang. Alle Punkte liegen auf der Spur `gateAlong`. Reine Funktion
 * (Ergebnis wird zwischengespeichert); nur die Zone selbst, keine Geländehöhe (die Höhe gibt `queueHeight` bzw. `queueStairHeight`).
 */
export function queueZonePath(type: LiftType, which: StationKind): QueuePath {
  const key = `${type}/${which}`;
  const cached = pathCache.get(key);
  if (cached) return cached;
  const layout = queueZoneLayout(type, which);
  const half = STATION_SPECS[type].width / 2;
  const along = layout.gateAlong;
  const points: QueuePoint[] = [{ side: layout.rowEndSide, along, rise: 0 }];
  let footIndex: number;
  let stairEnd: number;
  if (layout.hasStair) {
    points.push({ side: layout.columnSide, along, rise: 0 });
    footIndex = points.length - 1;
    // Rampe quer zur Wand: nur `side` ändert sich, `along` bleibt auf der Spur des Drehkreuzes.
    points.push({ side: layout.rampTopSide, along, rise: 1 });
    stairEnd = points.length - 1;
    // Drehkreuz in der Wand (Wandmitte bei `half − 0,3`) und Wartelinie innen davor.
    points.push({ side: half - 0.3, along, rise: 1 });
    points.push({ side: layout.waitSide, along: layout.waitAlong, rise: 1 });
  } else {
    points.push({ side: layout.waitSide, along: layout.waitAlong, rise: 0 });
    footIndex = points.length - 1;
    stairEnd = footIndex;
  }
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as QueuePoint;
    const b = points[i] as QueuePoint;
    cumulative.push((cumulative[i - 1] ?? 0) + Math.hypot(b.side - a.side, b.along - a.along));
  }
  const length = cumulative[cumulative.length - 1] ?? 0;
  const at = (i: number): number => cumulative[i] ?? 0;
  const sections: QueueSection[] = [{ kind: 'lane', from: 0, to: at(footIndex) }];
  if (layout.hasStair) {
    sections.push({ kind: 'stair', from: at(footIndex), to: at(stairEnd) });
    sections.push({ kind: 'deck', from: at(stairEnd), to: length });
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

/** Anzahl der Plätze auf dem ganzen Weg (Reihe, Rampe und Deck): vom Zoneneingang bis zur Wartelinie im Abstand `QUEUE_SPACING`. */
export function queueSlotCount(path: QueuePath): number {
  return Math.floor(path.length / QUEUE_SPACING + 1e-9) + 1;
}

/** Rechteck der Zone in Stationskoordinaten (Reihe der Wartenden, Rampe, Podest), um `margin` erweitert. */
export interface QueueBounds {
  readonly side0: number;
  readonly side1: number;
  readonly along0: number;
  readonly along1: number;
}

export function queueZoneBounds(type: LiftType, which: StationKind, margin = 0): QueueBounds {
  const path = queueZonePath(type, which);
  const xs: number[] = [];
  const zs: number[] = [];
  for (const p of path.points) {
    xs.push(p.side);
    zs.push(p.along - QUEUE_LANE_WIDTH / 2, p.along + QUEUE_LANE_WIDTH / 2);
  }
  const access = queueAccessBounds(type, which);
  if (access) {
    xs.push(access.side0, access.side1);
    zs.push(access.along0, access.along1);
  }
  return {
    side0: Math.min(...xs) - margin,
    side1: Math.max(...xs) + margin,
    along0: Math.min(...zs) - margin,
    along1: Math.max(...zs) + margin,
  };
}

/**
 * Rechteck von Podest und Rampe (Stationskoordinaten, von der Wand bis zum Rampenfuß über die Wandöffnung), um `margin` erweitert;
 * null ohne Rampe (Schlepplift). Grundfläche für die Herrichtung des Geländes (die Reihe der Wartenden steht auf dem Gelände) und
 * Einstiegsbereich des Fahrmodus.
 */
export function queueAccessBounds(type: LiftType, which: StationKind, margin = 0): QueueBounds | null {
  const parts = queueRampParts(queueZoneLayout(type, which));
  if (!parts) return null;
  const { ramp, landing } = parts;
  return {
    side0: Math.min(landing.side0, ramp.side0) - margin,
    side1: Math.max(landing.side1, ramp.side1) + margin,
    along0: Math.min(ramp.along0, ramp.along1) - margin,
    along1: Math.max(ramp.along0, ramp.along1) + margin,
  };
}

/**
 * Grundriss der Anstell-Zone als geschlossener Umriss (Rechteck, fünf Punkte, Weltkoordinaten x/z) für die Anzeige im Bau-Geist:
 * `queueZoneBounds` (Reihe, Rampe, Podest) um `margin` erweitert, im Koordinatensystem `frame` der Station.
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
