// Einsteigen an der Tal- und Mittelstation (Paket Q4 Abschnitt D), reine Funktionen ohne Three.js.
// Nur Darstellung auf der Anzeigeuhr: Je Takt (ein Fahrzeug an der Einstiegslinie, siehe `nextBoarding` in
// src/core/carrier-motion.ts) tritt eine Gruppe vor. τ = Anteil am Takt (0 direkt nach dem letzten Einstieg, 1 beim
// nächsten):
//   0 bis 0,3  die Gruppe sammelt sich hinter der Wartelinie (an den Drehkreuzen), die Schlange rückt nach;
//   0,3 bis 0,6 sie geht zur Einstiegslinie (an der Seitenwand entlang, dann seitlich auf die Plätze, nicht durch die Spur
//              der Sessel), beim Schlepplift geradeaus zum Boden-Einstieg;
//   0,6 bis 1  sie wartet (stehend), das Fahrzeug kommt von hinten aus der Wende; bei 1 sitzen dieselben Plätze im Sessel
//              (src/skiers/view.ts Schritt 4 zeigt Fahrende erst ab der Einstiegslinie, als sitzende Figur).
// Die Figuren behalten überall ihre volle Größe (die Station ist hoch genug, inzwischen).
// Gondel: die Gruppe wartet neben der Kabinentür und steigt im letzten Teil des Takts seitlich in die vorbeifahrende Kabine.
// Die Simulation (src/skiers/sim.ts) kennt nichts davon.
import { GONDOLA_CABIN_WIDTH, pointOnPath } from '../core/geometry';
import { CABLE_OFFSET, QUEUE_SPACING, SEAT_WIDTH, SEATS_PER_CARRIER, STATION_SPECS } from '../core/station-layout';
import { lerp } from '../core/math';
import type { LiftType } from '../core/state';

/** Ende des Sammelns (Anteil am Takt). */
export const BOARD_GATHER_END = 0.3;
/** Ende des Gehens zur Einstiegslinie. */
export const BOARD_WALK_END = 0.6;
/** Gondel: ab hier steigt die Gruppe in die Kabine. */
export const GONDOLA_ENTER_START = 0.85;
/** Die Gruppe sammelt sich so weit vor der Wartelinie (m, in `along`), in einer Reihe an der Seitenwand: ein Platz der Schlange (`QUEUE_SPACING` aus core/queue-zone.ts, inzwischen daraus abgeleitet, vorher fest 1,4). */
export const GATHER_LEAD = QUEUE_SPACING;
/** Abstand der Figuren der Gruppe beim Sammeln und an der Kabinentür (m): wie die Wartenden der Schlange (`QUEUE_SPACING`, vorher fest 0,9). */
export const GROUP_SPACING = QUEUE_SPACING;
/** Gondel: halbe Kabinenbreite (m, siehe `buildCabin` in src/resort/lift-vehicles.ts) und Abstand der Wartenden zur Tür. */
export const CABIN_HALF_WIDTH = GONDOLA_CABIN_WIDTH / 2;
export const CABIN_DOOR_GAP = 0.5;
/** Seitlicher Abstand der Spalten des Sammelblocks (m, Schulterbreite) und Rand zur Wand (m). */
const GATHER_COLUMN_SPACING = 0.6;
const GATHER_WALL_MARGIN = 0.4;
/** Abstand der Reihen des Sammelblocks (m, Brust an Rücken). */
const GATHER_ROW_SPACING = 0.5;
/** Sicherheitsabstand (m) des Sammelblocks zum Kreis, den die Fahrzeuge in der Wendekurve überstreichen. */
const SWEEP_MARGIN = 0.1;

/**
 * Halbe Breite (m) des Fahrzeugs, die zusammen mit `CABLE_OFFSET` den Kreis der Wendekurve ergibt (Kabine: halbe Kabinenbreite,
 * Sessel: halbe Sesselbreite plus Luft).
 */
function vehicleHalfWidth(type: LiftType): number {
  return type === 'gondola' ? CABIN_HALF_WIDTH + 0.05 : (SEATS_PER_CARRIER[type] * SEAT_WIDTH) / 2 + 0.15;
}

/**
 * Plätze der Sammelstelle (Stationskoordinaten): Reihen vor der Wartelinie, Spalten von der Wand nach innen. Inzwischen ist
 * die Halle so schmal, dass die Wendekurve der Fahrzeuge fast bis an die Wand reicht; ein Platz zählt nur, wenn er außerhalb
 * dieses Kreises (Radius `CABLE_OFFSET` + halbe Fahrzeugbreite um die Stationsmitte) und mit Abstand zur Wand liegt. Gefüllt wird
 * von vorn nach hinten, wenn nötig auch hinter die Wartelinie. Rein (nur Maße), ohne Zeit.
 */
export function gatherSlots(type: LiftType, count: number, wait: { side: number; along: number }): { side: number; along: number }[] {
  const swept = CABLE_OFFSET[type] + vehicleHalfWidth(type) + SWEEP_MARGIN;
  const wall = STATION_SPECS[type].width / 2 - GATHER_WALL_MARGIN;
  const sides: number[] = [];
  for (let side = Math.min(wall, wait.side + GATHER_COLUMN_SPACING); side > 0; side -= GATHER_COLUMN_SPACING) sides.push(side);
  const slots: { side: number; along: number }[] = [];
  for (let row = 0; slots.length < count && row < 40; row++) {
    // erst vor der Wartelinie (zur Stationsmitte hin), dann dahinter.
    const along = wait.along + GATHER_ROW_SPACING * (row < 8 ? row + 1 : -(row - 7));
    for (const side of sides) {
      const clear = along >= 0 ? side > swept : Math.hypot(side, along) > swept || side > swept;
      if (clear) slots.push({ side, along });
    }
  }
  return slots.slice(0, Math.max(count, 0));
}

/** Punkt der Gruppe in Stationskoordinaten mit Blickrichtung (Einheitsvektor in `side`/`along`). */
export interface BoardingPose {
  readonly side: number;
  readonly along: number;
  readonly headingSide: number;
  readonly headingAlong: number;
  /** Anteil 0 (Sammelstelle, Deck) bis 1 (Einstiegslinie; Sessel: ebenfalls Deck, Gondel: Kabinenboden) für die Höhe. */
  readonly arrived: number;
}

/** Anteil am Takt aus der Wartezeit bis zum nächsten Fahrzeug: 0 direkt nach einem Einstieg, gegen 1 kurz vor dem nächsten. */
export function boardingPhase(wait: number, interval: number): number {
  if (!(interval > 0)) return 0;
  return Math.min(1, Math.max(0, 1 - wait / interval));
}

/** Plätze (`side`) eines Fahrzeugs an der Einstiegslinie, wie Schritt 4 der Ansicht die Fahrenden setzt. */
export function seatSide(type: LiftType, seat: number): number {
  return CABLE_OFFSET[type] + (seat - (SEATS_PER_CARRIER[type] - 1) / 2) * SEAT_WIDTH;
}

/** Gondel: Platz der Figur `rank` neben der Kabinentür (zwei Reihen, in Fahrtrichtung nebeneinander). */
export function cabinDoorSpot(type: LiftType, rank: number, members: number, loadAlong: number): { side: number; along: number } {
  const first = CABLE_OFFSET[type] + CABIN_HALF_WIDTH + CABIN_DOOR_GAP;
  // Reihen neben der Kabine, soweit die Halle (Wand minus Rand) Platz lässt (mindestens eine, höchstens zwei).
  const room = STATION_SPECS[type].width / 2 - GATHER_WALL_MARGIN - first;
  const rows = Math.min(2, Math.max(1, Math.floor(room / GROUP_SPACING) + 1));
  const columns = Math.max(1, Math.ceil(members / rows));
  const row = rank % rows;
  const column = Math.floor(rank / rows);
  return {
    side: first + row * GROUP_SPACING,
    along: loadAlong + (column - (columns - 1) / 2) * GROUP_SPACING,
  };
}

/** Punkt auf dem Linienzug `points` beim Anteil `f` (0 bis 1) der Länge, mit Richtung des Teilstücks (gemeinsam: `pointOnPath`). */
function alongPolyline(points: readonly { side: number; along: number }[], f: number): BoardingPose {
  const { side, along, headingSide, headingAlong } = pointOnPath(points, f);
  return { side, along, headingSide, headingAlong, arrived: 0 };
}

/**
 * Lage der Figur `rank` (0 bis `members` − 1, nach Plätzen von links nach rechts) der Einstiegsgruppe beim Anteil `tau` am
 * Takt. `target`: Platz an der Einstiegslinie (`seatSide`, `loadAlong`); `wait`: Wartelinie (Platz 0 der Zone);
 * `loadAlong`: Einstiegslinie in Stationskoordinaten; `cabinAlong`: Gondel, Lage der heranfahrenden Kabine
 * (Stationskoordinaten) für das Einsteigen.
 */
export function boardingGroupPose(
  type: LiftType,
  tau: number,
  rank: number,
  members: number,
  target: number,
  wait: { side: number; along: number },
  loadAlong: number,
  cabinAlong: number,
): BoardingPose {
  const t = Math.min(1, Math.max(0, tau));
  const drag = type === 'drag';
  const gondola = type === 'gondola';
  // Sammelstelle: Block vor der Wartelinie außerhalb der Wendekurve (`gatherSlots`); Schlepplift nebeneinander.
  const gather = drag ? { side: target, along: wait.along + GATHER_LEAD } : (gatherSlots(type, members, wait)[rank] ?? { side: wait.side, along: wait.along });
  const spot = gondola ? cabinDoorSpot(type, rank, members, loadAlong) : { side: target, along: loadAlong };
  if (t < BOARD_GATHER_END) return { ...gather, headingSide: 0, headingAlong: 1, arrived: 0 };
  if (t < BOARD_WALK_END) {
    const f = (t - BOARD_GATHER_END) / (BOARD_WALK_END - BOARD_GATHER_END);
    const route = drag ? [gather, spot] : [gather, { side: wait.side, along: spot.along }, spot];
    return { ...alongPolyline(route, f), arrived: f };
  }
  if (gondola && t >= GONDOLA_ENTER_START) {
    // Seitlich durch die Tür in die vorbeifahrende Kabine (zur Mitte des Bergfahrt-Strangs, mit der Kabine mitgehend).
    const f = (t - GONDOLA_ENTER_START) / (1 - GONDOLA_ENTER_START);
    const inside = { side: CABLE_OFFSET[type] + (rank % 2 === 0 ? -0.6 : 0.6), along: cabinAlong + (spot.along - loadAlong) * 0.6 };
    return { side: lerp(spot.side, inside.side, f), along: lerp(spot.along, inside.along, f), headingSide: -1, headingAlong: 0, arrived: 1 };
  }
  // Warten an der Einstiegslinie (Blick bergauf) bzw. an der Kabinentür (Blick zur Tür).
  return gondola ? { ...spot, headingSide: -1, headingAlong: 0, arrived: 1 } : { ...spot, headingSide: 0, headingAlong: 1, arrived: 1 };
}
