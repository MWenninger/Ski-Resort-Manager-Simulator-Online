import { LOAD_ALONG, SEATS_PER_CARRIER, STATION_SPECS } from './station-specs';
import type { LiftType } from './state';

// ---------------------------------------------------------------------------------------------------------------------
// Ausstieg an der Bergstation: keine Anstell-Zone. Die Fahrenden verschwinden an der
// Ausstiegslinie (`along = −LOAD_ALONG`, vor der Wendekurve) aus dem Fahrzeug und gleiten als kurze Ausstiegsfiguren durch eine
// Öffnung in der rechten Wand (Bergfahrt-Seite) auf ein Podest und über eine Rampe parallel zur Wand nach vorn hinunter ins
// Gelände (nicht quer abstehen). Reine Darstellung, kein Zustandsfeld.
// ---------------------------------------------------------------------------------------------------------------------

/** Abstand der Gleitspuren der Ausstiegsfiguren (m): in `along` durch die Öffnung, in `side` auf der Rampe. */
export const EXIT_LANE_SPACING = 0.55;
/** Die erste Spur (rechter Platz) liegt so weit vor der Ausstiegslinie (m, in `along`). */
export const EXIT_LANE_LEAD = 1.2;
/** Rand der Wandöffnung, des Podests und der Rampe um die äußersten Spuren (m). */
export const EXIT_OPENING_MARGIN = 1;
/** Rampe: Länge je Meter Höhenunterschied zum Gelände (m, rund 1:1,6, steil und kompakt) und kürzeste Länge (m). */
export const EXIT_RAMP_RUN_PER_RISE = 1.6;
export const EXIT_RAMP_MIN_RUN = 8;
/** Podest und Rampe beginnen so weit außerhalb der Wandmitte (m): am Rand des Betonsockels. */
export const EXIT_RAMP_START = 0.4;
/** Schlepplift: so weit (m, seitlich) gleiten die Fahrenden nach dem Ausstieg vom Bügelstrang weg ins Gelände. */
export const EXIT_DRAG_GLIDE = 11;

/** Aufbau von Öffnung, Podest und Rampe am Ausstieg der Bergstation (Stationskoordinaten, `side` rechts positiv). */
export interface ExitRampLayout {
  readonly type: LiftType;
  /** Seilbahnen mit Deck: Wandöffnung, Podest und Rampe; Schlepplift: ebenerdig, keine Rampe. */
  readonly hasRamp: boolean;
  /** Ausstiegslinie (`along`). */
  readonly exitAlong: number;
  /** Wandöffnung der rechten Wand, von … bis … in `along` (nur mit Rampe); zugleich Länge des Podests davor. */
  readonly opening: readonly [number, number];
  /** Mitte der Öffnung (`along`). */
  readonly gateAlong: number;
  /** Podest und Rampe quer zur Wand: von `side0` (an der Wand) bis `side1`, Breite `width` (m). */
  readonly side0: number;
  readonly side1: number;
  readonly width: number;
  /** Rampe in Fahrtrichtung: Anfang (Ende des Podests, Deckhöhe) und Fuß (Gelände) in `along`, Länge (m). */
  readonly rampStartAlong: number;
  readonly rampEndAlong: number;
  readonly rampRun: number;
}

/** Spur (`along`) der Figur mit Rang `rank` durch die Öffnung (0 = rechter Platz, geht zuerst nach rechts). */
export function exitLaneAlong(type: LiftType, rank: number): number {
  return -LOAD_ALONG[type] + EXIT_LANE_LEAD + Math.max(0, rank) * EXIT_LANE_SPACING;
}

/**
 * Spur (`side`) der Figur mit Rang `rank` auf Podest und Rampe: Wer weiter vorn durch die Öffnung kommt (höherer Rang),
 * läuft innen an der Wand, so kreuzen sich die Wege beim Abbiegen nach vorn nicht.
 */
export function exitLaneSide(type: LiftType, rank: number): number {
  const seats = SEATS_PER_CARRIER[type];
  const r = Math.min(seats - 1, Math.max(0, rank));
  return STATION_SPECS[type].width / 2 + EXIT_RAMP_START + EXIT_OPENING_MARGIN + (seats - 1 - r) * EXIT_LANE_SPACING;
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
  const width = hasRamp ? (seats - 1) * EXIT_LANE_SPACING + 2 * EXIT_OPENING_MARGIN : 0;
  const layout: ExitRampLayout = {
    type,
    hasRamp,
    exitAlong: -LOAD_ALONG[type],
    opening,
    gateAlong: (opening[0] + opening[1]) / 2,
    side0,
    side1: side0 + width,
    width,
    rampStartAlong: opening[1],
    rampEndAlong: opening[1] + run,
    rampRun: run,
  };
  exitCache.set(type, layout);
  return layout;
}
