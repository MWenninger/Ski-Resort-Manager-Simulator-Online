// Ausstieg an der Bergstation (Paket Q5 Abschnitt F), reine Funktionen ohne Three.js.
// Nur Darstellung auf der Anzeigeuhr: Ein Fahrzeug der Bergfahrt, das die Ausstiegslinie erreicht (`along = length −
// LOAD_ALONG`, vor der Wendekurve), entlässt seine Fahrenden. Sie gleiten als kurze Ausstiegsfiguren (`EXIT_DURATION`
// Anzeige-Sekunden) vom Fahrzeug in Stationskoordinaten der Bergstation erst nach rechts zur Wand, durch die Öffnung der rechten
// Wand und quer zur Wand geradeaus über die Rampe (core/station-layout.ts `exitRampLayout`, Modell `addExitRamp` in
// src/resort/lift-stations.ts) ins Gelände, jede Figur auf ihrer Spur in `along`; beim Schlepplift gleiten sie ebenerdig seitlich weg. Gondelgäste sind beim Fahren unsichtbar und erscheinen erst
// beim Ausstieg aus der Kabine. Die Simulation (src/skiers/sim.ts) kennt nichts davon.
import { SEATS_PER_CARRIER, CABLE_OFFSET, EXIT_DRAG_GLIDE, EXIT_WALL_INSET, LOAD_ALONG, STATION_SPECS, exitLaneAlong, exitRampLayout } from '../core/station-layout';
import { pointOnPath } from '../core/geometry';
import type { LiftType } from '../core/state';
import { virtualFromReal, type CarrierLayout } from '../core/carrier-motion';
import { seatSide } from './boarding-flow';

/** Dauer des Ausstiegs (Anzeige-Spielsekunden): vom Verlassen des Fahrzeugs bis zum Rampenfuß. */
export const EXIT_DURATION = 2;
/** Gondel: so weit (m, seitlich) von der Kabinenmitte sitzen die Figuren in zwei Reihen im Fahrzeug. */
export const CABIN_SEAT_INSET = 0.5;
/** Gondel: Abstand der Figuren in Fahrtrichtung in der Kabine (m). */
export const CABIN_SEAT_SPACING = 0.6;
/** Gondel: Plätze in Fahrtrichtung nebeneinander (zwei Reihen links und rechts der Kabinenmitte). */
const GONDOLA_EXIT_COLUMNS = SEATS_PER_CARRIER.gondola / 2;
// Abstand der Figuren zur Wand vor der Öffnung: `EXIT_WALL_INSET` aus core/exit-ramp.ts (gemeinsame Quelle mit dem Fahrer).

/** Punkt des Ausstiegsweges in Stationskoordinaten; `rise` 1 = Deckhöhe, 0 = Gelände (siehe `queueHeight`). */
export interface ExitPoint {
  readonly side: number;
  readonly along: number;
  readonly rise: number;
}

/** Lage einer Ausstiegsfigur mit Blickrichtung (Einheitsvektor in `side`/`along`). */
export interface ExitPose extends ExitPoint {
  readonly headingSide: number;
  readonly headingAlong: number;
}

/** Strecke (m ab der Talstation auf der Fahrlinie) der Ausstiegslinie bei Fahrlinienlänge `length`. */
export function exitLine(type: LiftType, length: number): number {
  return Math.max(0, length - LOAD_ALONG[type]);
}

/** Ausstieg eines Fahrzeugs: Zeit seit dem Verlassen der Ausstiegslinie und Umlauf, auf dem es gefahren ist. */
export interface ExitState {
  /** Anzeige-Spielsekunden seit dem Erreichen der Ausstiegslinie (0 bis unter `EXIT_DURATION`). */
  readonly elapsed: number;
  /** Umlauf der Bergfahrt (wie `CarrierPosition.lap`), damit dieselben Plätze besetzt sind wie während der Fahrt. */
  readonly lap: number;
}

/**
 * Ausstieg von Fahrzeug `index`, wenn es in den letzten `EXIT_DURATION` Sekunden die Ausstiegslinie `line` (m ab der Talstation)
 * erreicht hat; sonst null. Rechnet auf dem virtuellen Umlauf (siehe carrier-motion.ts), also auch während der Wendekurve und
 * über das Umlaufende hinweg richtig.
 */
export function exitState(displayTime: number, speed: number, layout: CarrierLayout, index: number, line: number): ExitState | null {
  if (!(speed > 0) || !(layout.virtualLoop > 0)) return null;
  const loop = layout.virtualLoop;
  const total = Math.max(0, displayTime) * speed + index * layout.spacing;
  const atLine = virtualFromReal(layout, line);
  // Strecke (virtuell, m) seit dem Erreichen der Ausstiegslinie, im Bereich [0, loop).
  const since = (((total - atLine) % loop) + loop) % loop;
  const elapsed = since / speed;
  if (elapsed >= EXIT_DURATION) return null;
  return { elapsed, lap: Math.round((total - since - atLine) / loop) };
}

/** Anteil `tau` (0 bis 1) am Ausstieg aus der verstrichenen Zeit. */
export function exitPhase(elapsed: number): number {
  return Math.min(1, Math.max(0, elapsed / EXIT_DURATION));
}

/**
 * Weg der Figur mit Rang `rank` (0 = rechter Platz, geht zuerst; `seat` = Platz im Fahrzeug von links nach rechts) vom
 * Fahrzeug bis zum Rampenfuß in Stationskoordinaten der Bergstation. Seilbahnen: Fahrzeug → innen an die rechte Wand →
 * durch die Öffnung aufs Podest → quer zur Wand über die Rampe (Anfang auf Deckhöhe) → Rampenfuß (Gelände), jede Figur auf ihrer
 * eigenen Spur (`exitLaneAlong`, bleibt ab der Wand konstant, die Spuren laufen parallel und kreuzen sich nicht). Schlepplift: ebenerdig vom Strang seitlich weg.
 */
export function exitRoute(type: LiftType, rank: number, seat: number): ExitPoint[] {
  const layout = exitRampLayout(type);
  const lane = exitLaneAlong(type, rank);
  if (!layout.hasRamp) {
    return [
      { side: seatSide(type, seat), along: layout.exitAlong, rise: 0 },
      { side: CABLE_OFFSET[type] + EXIT_DRAG_GLIDE, along: lane, rise: 0 },
    ];
  }
  const half = STATION_SPECS[type].width / 2;
  const start =
    type === 'gondola'
      ? {
          // Aus der Kabine: zwei Reihen (links und rechts der Kabinenmitte), in Fahrtrichtung nebeneinander.
          side: CABLE_OFFSET[type] + (rank % 2 === 0 ? CABIN_SEAT_INSET : -CABIN_SEAT_INSET),
          along: layout.exitAlong + (Math.floor(rank / 2) - (GONDOLA_EXIT_COLUMNS - 1) / 2) * CABIN_SEAT_SPACING,
          rise: 1,
        }
      : { side: seatSide(type, seat), along: layout.exitAlong, rise: 1 };
  return [
    start,
    { side: Math.max(start.side, half - EXIT_WALL_INSET), along: lane, rise: 1 },
    { side: layout.rampTopSide, along: lane, rise: 1 },
    { side: layout.side1, along: lane, rise: 0 },
  ];
}

/** Länge des Weges (m, in der Ebene). */
export function exitRouteLength(route: readonly ExitPoint[]): number {
  let total = 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1] as ExitPoint;
    const b = route[i] as ExitPoint;
    total += Math.hypot(b.side - a.side, b.along - a.along);
  }
  return total;
}

/** Punkt auf dem Weg `route` beim Anteil `f` (0 bis 1) der Länge, mit Richtung des Teilstücks; die Höhe (`rise`) folgt dem Weg. */
export function exitPoseAt(route: readonly ExitPoint[], f: number): ExitPose {
  return pointOnPath(route, f, { side: 1, along: 0 });
}

/**
 * Versatz (m Weg) des Starts je Rang: der rechte Platz (Rang 0) geht zuerst, jeder weitere so viel später; die Figuren der Sessel
 * laufen so hintereinander statt aufeinander zu. Gondel: 0, die Figuren verlassen die Kabine in zwei Reihen und die Wege kreuzen
 * sich; jeder Versatz brächte dort Figuren übereinander (gleiches Tempo ohne Versatz hält ≥ 0,4 m).
 */
export const EXIT_START_STAGGER: Readonly<Record<LiftType, number>> = { drag: 0, chair4: 0.5, chair6: 0.5, chair8: 0.5, gondola: 0 };

/**
 * Lage der Ausstiegsfigur mit Rang `rank` und Platz `seat` beim Anteil `tau` (0 bis 1) des Ausstiegs. Alle Figuren einer Gruppe
 * gleiten mit gleichem Tempo und gestaffeltem Start (`EXIT_START_STAGGER`, Sessel); `tau` = 1 ist der Moment, in dem die letzte am
 * Rampenfuß ankommt, die früheren warten dort. (Anteile an verschieden langen Wegen ließen die Figuren je nach Rampenlänge
 * zusammenrücken, `src/skiers/exit-flow.test.ts`.)
 */
export function exitFigurePose(type: LiftType, tau: number, rank: number, seat: number): ExitPose {
  const route = exitRoute(type, rank, seat);
  const own = exitRouteLength(route);
  const distance = Math.max(0, tau * groupDuration(type) - Math.max(0, rank) * EXIT_START_STAGGER[type]);
  return exitPoseAt(route, own > 0 ? Math.min(1, distance / own) : 1);
}

const groupLengthCache = new Map<LiftType, number>();

/** Weg (m) bis zur Ankunft der letzten Figur einer vollen Gruppe, Staffelung eingerechnet (zwischengespeichert). */
function groupDuration(type: LiftType): number {
  const cached = groupLengthCache.get(type);
  if (cached !== undefined) return cached;
  const seats = SEATS_PER_CARRIER[type];
  let longest = 0;
  for (let rank = 0; rank < seats; rank++) {
    longest = Math.max(longest, exitRouteLength(exitRoute(type, rank, seats - 1 - rank)) + rank * EXIT_START_STAGGER[type]);
  }
  groupLengthCache.set(type, longest);
  return longest;
}
