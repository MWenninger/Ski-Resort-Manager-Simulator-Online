import { LOAD_ALONG, SEATS_PER_CARRIER, STATION_SPECS, type StationRect } from './station-specs';
import type { LiftType } from './state';

// ---------------------------------------------------------------------------------------------------------------------
// Ausstieg an der Bergstation (Paket Q5 Abschnitt F; inzwischen schneebedeckte Rampe statt
// Betonrampe, kein Hindernis): keine Anstell-Zone. Die Fahrenden verschwinden an der
// Ausstiegslinie (`along = −LOAD_ALONG`, vor der Wendekurve) aus dem Fahrzeug und gleiten als kurze Ausstiegsfiguren durch eine
// Öffnung in der rechten Wand (Bergfahrt-Seite) auf ein Podest und über eine Rampe quer zur Wand geradeaus hinunter ins
// Gelände: `along` bleibt dabei auf Höhe der Öffnung konstant, nur `side` wächst (inzwischen: rechts vom Lifthäuschen
// geradeaus hinausfahren, kein Abbiegen und Umdrehen; gleiches Muster wie die Rampe der Anstell-Zone in `queue-zone.ts`).
// Reine Darstellung, kein Zustandsfeld.
// ---------------------------------------------------------------------------------------------------------------------

// Maße inzwischen (Maßstab: ein Mensch ist 1,8 m); die alten Werte stehen jeweils dabei.
/** Abstand der Gleitspuren der Ausstiegsfiguren (m, in `along`: die Spuren laufen von der Öffnung bis zum Rampenfuß nebeneinander; vorher 0,55). */
export const EXIT_LANE_SPACING = 0.6;
/** Die erste Spur (rechter Platz) liegt so weit vor der Ausstiegslinie (m, in `along`; vorher 1,2). */
export const EXIT_LANE_LEAD = 0.6;
/** Rand der Wandöffnung, des Podests und der Rampe um die äußersten Spuren (m; vorher 1). */
export const EXIT_OPENING_MARGIN = 0.5;
/**
 * Rampe (inzwischen kurz und schneebedeckt, Deck `STATION_DECK_RISE` 0,35 m): Länge je Meter Höhenunterschied zum Gelände (m,
 * rund 1:8, Gleitrampe mit Skiern; vorher 1:2,5 bei 2 m Deck) und kürzeste Länge (m).
 */
export const EXIT_RAMP_RUN_PER_RISE = 8;
export const EXIT_RAMP_MIN_RUN = 3;
/** Podest und Rampe beginnen so weit außerhalb der Wandmitte (m): am Rand des Betonsockels (vorher 0,4). */
export const EXIT_RAMP_START = 0.3;
/** Tiefe des Podests vor der Wandöffnung (m, quer zur Wand); an seiner Außenkante beginnt die Rampe (wie `QUEUE_LANDING_DEPTH`). */
export const EXIT_LANDING_DEPTH = 1;
/** Abstand (m) der Fahrenden zur Wandmitte, bevor sie durch die Öffnung gehen: Rand der Öffnung plus Schulterbreite (Paket B3; eine Quelle für Fahrmodus und Gäste-Ausstieg). */
export const EXIT_WALL_INSET = EXIT_OPENING_MARGIN + 0.3;
/** Schlepplift: so weit (m, seitlich) gleiten die Fahrenden nach dem Ausstieg vom Bügelstrang weg ins Gelände (vorher 11). */
export const EXIT_DRAG_GLIDE = 5;

/** Aufbau von Öffnung, Podest und Rampe am Ausstieg der Bergstation (Stationskoordinaten, `side` rechts positiv). */
export interface ExitRampLayout {
  readonly type: LiftType;
  /** Seilbahnen mit Deck: Wandöffnung, Podest und Rampe; Schlepplift: ebenerdig, keine Rampe. */
  readonly hasRamp: boolean;
  /** Ausstiegslinie (`along`). */
  readonly exitAlong: number;
  /** Wandöffnung der rechten Wand, von … bis … in `along` (nur mit Rampe); zugleich Breite von Podest und Rampe. */
  readonly opening: readonly [number, number];
  /** Mitte der Öffnung (`along`). */
  readonly gateAlong: number;
  /**
   * Podest und Rampe quer zur Wand (nur `side` ändert sich, `along` bleibt über der Öffnung): Podest von `side0` (an der Wand) bis
   * `rampTopSide` (Deckhöhe), Rampe von dort bis `side1` (Fuß, Gelände), Länge `rampRun` (m). Breite in `along` = Öffnung (`width`, m).
   */
  readonly side0: number;
  readonly rampTopSide: number;
  readonly side1: number;
  readonly width: number;
  readonly rampRun: number;
}

/** Spur (`along`) der Figur mit Rang `rank` durch die Öffnung (0 = rechter Platz, geht zuerst nach rechts). */
export function exitLaneAlong(type: LiftType, rank: number): number {
  return -LOAD_ALONG[type] + EXIT_LANE_LEAD + Math.max(0, rank) * EXIT_LANE_SPACING;
}

const exitCache = new Map<LiftType, ExitRampLayout>();

/** Öffnung, Podest und Rampe am Ausstieg der Bergstation eines Lifttyps (zwischengespeichert). */
export function exitRampLayout(type: LiftType): ExitRampLayout {
  const cached = exitCache.get(type);
  if (cached) return cached;
  const station = STATION_SPECS[type];
  const half = station.width / 2;
  const seats = SEATS_PER_CARRIER[type];
  const last = exitLaneAlong(type, seats - 1);
  const first = exitLaneAlong(type, 0);
  const hasRamp = station.deck > 0;
  const run = hasRamp ? Math.max(EXIT_RAMP_MIN_RUN, station.deck * EXIT_RAMP_RUN_PER_RISE) : 0;
  const opening: [number, number] = hasRamp ? [first - EXIT_OPENING_MARGIN, last + EXIT_OPENING_MARGIN] : [first, first];
  const side0 = half + EXIT_RAMP_START;
  const layout: ExitRampLayout = {
    type,
    hasRamp,
    exitAlong: -LOAD_ALONG[type],
    opening,
    gateAlong: (opening[0] + opening[1]) / 2,
    side0,
    rampTopSide: side0 + EXIT_LANDING_DEPTH,
    side1: side0 + EXIT_LANDING_DEPTH + run,
    width: hasRamp ? opening[1] - opening[0] : 0,
    rampRun: run,
  };
  exitCache.set(type, layout);
  return layout;
}

/**
 * Grundrisse der massiven Teile des Ausstiegs: leer. Podest und Rampe sind inzwischen niedrige, schneebedeckte Flächen
 * (Deck `STATION_DECK_RISE`), der Fahrer gleitet darüber (`rider/lift-ride.ts`); Geländer zählen nicht.
 */
export function exitRampSolids(_type: LiftType): StationRect[] {
  return [];
}
