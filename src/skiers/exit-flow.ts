// Ausstieg an der Bergstation, reine Funktionen ohne Three.js.
// Nur Darstellung auf der Anzeigeuhr: Ein Fahrzeug der Bergfahrt, das die Ausstiegslinie erreicht (`along = length −
// LOAD_ALONG`, vor der Wendekurve), entlässt seine Fahrenden. Sie gleiten als kurze Ausstiegsfiguren (`EXIT_DURATION`
// Anzeige-Sekunden) vom Fahrzeug in Stationskoordinaten der Bergstation erst nach rechts zur Wand, durch die Öffnung der rechten
// Wand und über die Rampe (core/station-layout.ts `exitRampLayout`, Modell `addExitRamp` in src/resort/lift-stations.ts) ins
// Gelände; beim Schlepplift gleiten sie ebenerdig seitlich weg. Gondelgäste sind beim Fahren unsichtbar und erscheinen erst
// beim Ausstieg aus der Kabine. Die Simulation (src/skiers/sim.ts) kennt nichts davon.
import { SEATS_PER_CARRIER, CABLE_OFFSET, EXIT_DRAG_GLIDE, LOAD_ALONG, STATION_SPECS, exitLaneAlong, exitLaneSide, exitRampLayout } from '../core/station-layout';
import { pointOnPath } from '../core/geometry';
import type { LiftType } from '../core/state';
import { virtualFromReal, type CarrierLayout } from '../core/carrier-motion';
import { seatSide } from './boarding-flow';

/** Dauer des Ausstiegs (Anzeige-Spielsekunden): vom Verlassen des Fahrzeugs bis zum Rampenfuß. */
export const EXIT_DURATION = 2;
/** Gondel: so weit (m, seitlich) von der Kabinenmitte sitzen die Figuren in zwei Reihen im Fahrzeug. */
export const CABIN_SEAT_INSET = 0.6;
/** Gondel: Abstand der Figuren in Fahrtrichtung in der Kabine (m). */
export const CABIN_SEAT_SPACING = 0.9;
/** Gondel: Plätze in Fahrtrichtung nebeneinander (zwei Reihen links und rechts der Kabinenmitte). */
const GONDOLA_EXIT_COLUMNS = SEATS_PER_CARRIER.gondola / 2;
/** Abstand (m) der Figuren zur Wandmitte, bevor sie durch die Öffnung gehen (innen an der rechten Wand). */
export const EXIT_WALL_INSET = 1.7;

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
 * durch die Öffnung aufs Podest (Spur `exitLaneSide`) → nach vorn zum Rampenanfang (Deckhöhe) → Rampenfuß (Gelände), jede
 * Figur auf ihrer eigenen Spur (`exitLaneAlong` durch die Öffnung, `exitLaneSide` auf der Rampe, ohne Kreuzen). Schlepplift: ebenerdig vom Strang seitlich weg.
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
  const side = exitLaneSide(type, rank);
  return [
    start,
    { side: half - EXIT_WALL_INSET, along: lane, rise: 1 },
    { side, along: lane, rise: 1 },
    { side, along: layout.rampStartAlong, rise: 1 },
    { side, along: layout.rampEndAlong, rise: 0 },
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

/** Lage der Ausstiegsfigur mit Rang `rank` und Platz `seat` beim Anteil `tau` (0 bis 1) des Ausstiegs. */
export function exitFigurePose(type: LiftType, tau: number, rank: number, seat: number): ExitPose {
  return exitPoseAt(exitRoute(type, rank, seat), tau);
}
