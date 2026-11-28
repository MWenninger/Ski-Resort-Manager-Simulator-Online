// Anstell-Zone und Ausstiegsrampe der Stationen als Geometrie (Darstellung): Serpentinen-Gassen mit
// Geländern, Treppe mit Kehre, Drehkreuze und Podest an der Talstation, Rampe an der Bergstation. Alle Maße kommen
// aus core/station-layout.ts. (Aufgeteilt aus lift-stations.ts.)
import * as THREE from 'three';
import {
  QUEUE_GATE_SPACING,
  QUEUE_LANE_WIDTH,
  QUEUE_RAIL_HEIGHT,
  QUEUE_STAIR_WIDTH,
  exitRampLayout,
  queueHeight,
  queueStairFoot,
  queueStairHeight,
  queueLaneDirection,
  queueMapSide,
  queueRailAlong,
  queueZoneLayout,
  STATION_SPECS,
  type StationKind,
} from '../core/station-layout';
import type { LiftType, Vec2 } from '../core/state';
import { PartBuilder } from '../render/parts-render';
import { CONCRETE_LIGHT, LAMP, STEEL, STEEL_DARK, createStationLocal, v } from './station-kit-render';

/** Anstell-Zone einer Station: Lifttyp, Station und Geländehöhe (für Geländer, Treppenfuß und Fundamente). */
export interface QueueZoneTarget {
  readonly type: LiftType;
  readonly which: StationKind;
  readonly groundAt: (x: number, z: number) => number;
}

/** Ausstiegsrampe der Bergstation: Lifttyp und Geländehöhe (für Stufen und Pfosten). */
export interface ExitRampTarget {
  readonly type: LiftType;
  readonly groundAt: (x: number, z: number) => number;
}

/** Abstand der Geländerpfosten (m, höchstens; das Dreiecksbudget der Station lässt keine engeren zu). */
const RAIL_POST_SPACING = 6;
/** Höhe der Treppenstufen (m, ungefähr) und Grenzen der Stufenzahl je Lauf (große Stufen: Dreiecksbudget). */
const STAIR_RISER = 0.3;
const STAIR_MIN_STEPS = 3;
const STAIR_MAX_STEPS = 30;
/** Alle so viele Stufen steht ein Geländerpfosten an der Treppe. */
const STAIR_POST_EVERY = 5;

/** Was `addQueueZone` über die Treppe meldet (für Tests): Höhe des ersten und letzten Trittes (absolut), Stufenzahl. */
interface QueueZoneBuilt {
  readonly steps: number;
  readonly stairFootY: number | null;
  readonly stairTopY: number | null;
}

/**
 * Anstell-Zone: Serpentinen-Gassen zwischen Geländern hinter der Station, bei Seilbahnen dazu an der rechten
 * Seite (Bergfahrt) eine Treppe mit Kehre parallel zur Wand aus massiven Betonstufen vom Gelände hinauf aufs Deck, ein Podest vor der Wandöffnung
 * und zwei Drehkreuze in der Wand; beim Schlepplift ein ebenerdiger Weg zum Strang. Alle Maße kommen aus
 * `queueZoneLayout` (core/station-layout.ts), derselbe Aufbau wie der Weg der Wartenden (`queueZonePath`).
 *
 * `axis` ist die Stationsmitte auf der Fahrlinie, `dir` die Fahrtrichtung (bergauf), `deckY` die absolute Höhe des
 * Decks. Das Gelände unter den Gassen wird nicht verändert: Pfosten und Stufen folgen `groundAt`, die Stufen sind bis zum
 * Gelände hinunter massiv. Jeder Lauf bekommt ungefähr 0,3 m hohe Stufen (3 bis 30 je Lauf); weicht das Gelände stark ab, werden
 * die Stufen höher bzw. niedriger, die Treppe bleibt gleich lang (Maße aus `queueZoneLayout`).
 */
export function addQueueZone(
  solid: PartBuilder,
  type: LiftType,
  which: StationKind,
  axis: Vec2,
  dir: Vec2,
  deckY: number,
  groundAt: (x: number, z: number) => number,
): QueueZoneBuilt {
  const layout = queueZoneLayout(type, which);
  // Stationskoordinaten (rechts positiv, Bergfahrt-Seite): Seitenumrechnung, Gelände, Geländer und Podestblöcke (gemeinsam mit der Rampe).
  const { yaw, w, gnd, railFeet, slab } = createStationLocal(solid, axis, dir, groundAt, QUEUE_RAIL_HEIGHT);
  const half = layout.laneLength / 2;
  const lanes = layout.lanes;
  const mapSide = (side: number): number => queueMapSide(layout, side);

  /** Geländer auf dem Gelände von (side, along) bis (side', along'), Pfosten höchstens alle 6 m. */
  const railGround = (s0: number, a0: number, s1: number, a1: number): void => {
    const length = Math.hypot(s1 - s0, a1 - a0);
    if (length < 0.2) return;
    const n = Math.max(1, Math.ceil(length / RAIL_POST_SPACING));
    let prev: THREE.Vector3 | null = null;
    for (let i = 0; i <= n; i++) {
      const side = s0 + ((s1 - s0) * i) / n;
      const along = a0 + ((a1 - a0) * i) / n;
      const g = gnd(side, along);
      const top = w(side, along, g + QUEUE_RAIL_HEIGHT);
      solid.tube(w(side, along, g - 0.15), top, 0.04, 0.04, STEEL_DARK, 3);
      if (prev) solid.beam(prev, top, 0.07, STEEL);
      prev = top;
    }
  };
  // Gassen: Geländerlinien 0 (der Station nächste) bis `lanes` (äußerste). Zwischenlinien haben an dem Ende, an dem der Weg
  // in die nächste Gasse wechselt, eine Lücke von einer Gassenbreite.
  for (let r = 0; r <= lanes; r++) {
    const along = queueRailAlong(layout, r);
    if (r === 0 || r === lanes) {
      railGround(mapSide(-half), along, mapSide(half), along);
    } else {
      const e = queueLaneDirection(layout, r - 1);
      railGround(mapSide(-e * half), along, mapSide(e * (half - QUEUE_LANE_WIDTH)), along);
    }
  }
  // Enden der Gassen: zugemacht bis auf die Öffnungen am Eingang (Gasse 0, Seite `entryEnd`) und am Ausgang (letzte Gasse, rechts).
  for (const end of [-1, 1] as const) {
    let runStart = -1;
    const flush = (endCell: number): void => {
      if (runStart < 0) return;
      railGround(mapSide(end * half), queueRailAlong(layout, runStart), mapSide(end * half), queueRailAlong(layout, endCell));
      runStart = -1;
    };
    for (let k = 0; k < lanes; k++) {
      const open = (k === 0 && end === layout.entryEnd) || (k === lanes - 1 && end === 1);
      if (open) flush(k);
      else if (runStart < 0) runStart = k;
    }
    flush(lanes);
  }

  if (!layout.hasStair) return { steps: 0, stairFootY: null, stairTopY: null };

  // Treppe mit Kehre parallel zur rechten Wand: erster Lauf außen nach vorn (bergauf), Wendepodest, zweiter Lauf innen an
  // der Wand zurück bis zum Podest vor der Öffnung. Höhe aller Tritte und Podeste ab dem Gelände am Treppenfuß
  // (`queueStairHeight`, wie die Figuren in src/skiers/view.ts); die Stufen sind bis zum Gelände hinunter massiv.
  const inner = layout.columnSide;
  const outerCol = layout.outerSide;
  const footAt = queueStairFoot(layout);
  const footY = gnd(footAt.side, footAt.along);
  const heightAt = (rise: number): number => queueStairHeight(rise, footY, deckY);
  const stepsFor = (rise: number): number =>
    Math.min(STAIR_MAX_STEPS, Math.max(STAIR_MIN_STEPS, Math.ceil(Math.max(0, rise) / STAIR_RISER - 1e-9)));
  const totalRise = deckY - footY;
  /** Ein Lauf auf Seite `side` von `a0` (Höhenanteil `r0`) nach `a1` (`r1`); gibt die Stufenzahl und die Höhe des ersten Tritts zurück. */
  const flight = (side: number, a0: number, a1: number, r0: number, r1: number): { steps: number; firstTop: number } => {
    const steps = stepsFor(totalRise * (r1 - r0));
    const run = (a1 - a0) / steps;
    let firstTop = heightAt(r1);
    for (let i = 1; i <= steps; i++) {
      const along = a0 + run * (i - 0.5);
      const g = gnd(side, along);
      const top = heightAt(r0 + ((r1 - r0) * i) / steps);
      if (i === 1) firstTop = top;
      const bottom = Math.min(g, top) - 0.3;
      solid.box(w(side, along, (top + bottom) / 2), v(QUEUE_STAIR_WIDTH, top - bottom, Math.abs(run) + 0.03), yaw, CONCRETE_LIGHT);
    }
    // Geländer beider Seiten, alle fünf Stufen ein Pfosten.
    const nodes = Math.ceil(steps / STAIR_POST_EVERY);
    for (const e of [-1, 1]) {
      const railSide = side + e * (QUEUE_STAIR_WIDTH / 2 - 0.05);
      const feet: THREE.Vector3[] = [];
      for (let j = 0; j <= nodes; j++) {
        const stepIndex = Math.min(steps, j * STAIR_POST_EVERY);
        feet.push(w(railSide, a0 + run * stepIndex, heightAt(r0 + ((r1 - r0) * stepIndex) / steps)));
      }
      railFeet(feet);
    }
    return { steps, firstTop };
  };
  const first = flight(outerCol, layout.footAlong, layout.turnAlong, 0, layout.turnRise);
  const second = flight(inner, layout.turnAlong, layout.stairTopAlong, layout.turnRise, 1);
  // Wendepodest (Kehre) über beide Läufe, Geländer an der Stirn und außen.
  const turnY = heightAt(layout.turnRise);
  const turnS0 = inner - QUEUE_STAIR_WIDTH / 2;
  const turnS1 = outerCol + QUEUE_STAIR_WIDTH / 2;
  slab(turnS0, turnS1, layout.turnAlong, layout.turnEnd, turnY);
  railFeet([
    w(turnS0 + 0.05, layout.turnEnd - 0.05, turnY),
    w(turnS1 - 0.05, layout.turnEnd - 0.05, turnY),
    w(turnS1 - 0.05, layout.turnAlong, turnY),
  ]);

  // Podest vor der Wandöffnung: ein massiver Block auf Deckhöhe von der Wand bis zum inneren Lauf, über die ganze Öffnung.
  const wallHalf = STATION_SPECS[type].width / 2;
  const landingStart = wallHalf + 0.5;
  const landingEnd = inner + QUEUE_STAIR_WIDTH / 2;
  const [aOpen0, aOpen1] = layout.opening;
  slab(landingStart, landingEnd, aOpen0, aOpen1, deckY);
  const landingRail = landingEnd - 0.05;
  railFeet([w(landingRail, aOpen1, deckY), w(landingRail, (aOpen0 + aOpen1) / 2, deckY), w(landingRail, aOpen0, deckY), w(landingStart + 0.05, aOpen0, deckY)]);

  // Drehkreuze in der Wandöffnung: zwei Durchgänge, dazwischen und am Rand je ein Gehäuse, in jedem Durchgang ein Dreiarm.
  const gateSide = wallHalf - 0.2;
  for (const offset of [-0.9, QUEUE_GATE_SPACING / 2, QUEUE_GATE_SPACING + 0.9]) {
    solid.box(w(gateSide, layout.gateAlong + offset, deckY + 0.5), v(0.35, 1.0, offset === QUEUE_GATE_SPACING / 2 ? 0.5 : 0.3), yaw, STEEL_DARK);
    solid.box(w(gateSide, layout.gateAlong + offset, deckY + 1.03), v(0.25, 0.06, 0.2), yaw, LAMP);
  }
  for (const offset of [0, QUEUE_GATE_SPACING]) {
    const centre = w(gateSide, layout.gateAlong + offset, deckY + 0.95);
    solid.tube(w(gateSide, layout.gateAlong + offset, deckY), centre, 0.05, 0.05, STEEL, 3);
    for (const angle of [Math.PI / 2, Math.PI / 2 + (Math.PI * 2) / 3, Math.PI / 2 + (Math.PI * 4) / 3]) {
      solid.tube(centre, w(gateSide + Math.cos(angle) * 0.55, layout.gateAlong + offset + Math.sin(angle) * 0.55, deckY + 0.95), 0.03, 0.03, STEEL, 3);
    }
  }
  return { steps: first.steps + second.steps, stairFootY: first.firstTop, stairTopY: deckY };
}

/** Länge eines Rampenstücks (m, ungefähr). */
const EXIT_RAMP_SEGMENT = 1.6;
/** Alle so viele Rampenstücke steht ein Geländerpfosten. */
const EXIT_RAMP_POST_EVERY = 2;

/** Was `addExitRamp` meldet (für Tests): Zahl der Rampenstücke, Höhe (absolut) von Anfang und Fuß der Rampe. */
interface ExitRampBuilt {
  readonly segments: number;
  readonly startTopY: number | null;
  readonly footTopY: number | null;
}

/**
 * Ausstiegsrampe der Bergstation: außen an der rechten Wand (Bergfahrt-Seite) vor der Wandöffnung ein Podest auf
 * Deckhöhe (`deckY`, absolut), daran eine Rampe aus massiven Betonstücken parallel zur Wand nach vorn bis auf das Gelände
 * (inzwischen nicht mehr quer abstehend; Maße aus `exitRampLayout`), mit Geländer außen, an der Rampe auch innen und
 * hinter dem Podest. Die Oberseite jedes Stücks folgt `queueHeight` (Deckhöhe am Anfang, örtliches Gelände am Fuß), wie die
 * Ausstiegsfiguren; das Gelände selbst wird nicht verändert. `axis` ist die Stationsmitte, `dir` die Fahrtrichtung (bergauf).
 * Schlepplift: keine Rampe (die Aussteigenden gleiten ebenerdig).
 */
export function addExitRamp(
  solid: PartBuilder,
  type: LiftType,
  axis: Vec2,
  dir: Vec2,
  deckY: number,
  groundAt: (x: number, z: number) => number,
): ExitRampBuilt {
  const layout = exitRampLayout(type);
  if (!layout.hasRamp) return { segments: 0, startTopY: null, footTopY: null };
  const { yaw, w, gnd, railPost, slab } = createStationLocal(solid, axis, dir, groundAt, QUEUE_RAIL_HEIGHT);
  const { side0, side1, width } = layout;
  const mid = (side0 + side1) / 2;
  // Podest vor der Öffnung.
  const [a0, a1] = layout.opening;
  slab(side0, side1, a0, a1, deckY, width);
  // Rampe nach vorn.
  const segments = Math.max(2, Math.ceil(layout.rampRun / EXIT_RAMP_SEGMENT));
  const run = layout.rampRun / segments;
  const topAt = (index: number, side: number, along: number): number => queueHeight(1 - index / segments, gnd(side, along), deckY);
  let startTop = deckY;
  let footTop = deckY;
  for (let i = 1; i <= segments; i++) {
    const along = layout.rampStartAlong + run * (i - 0.5);
    const g = gnd(mid, along);
    const top = queueHeight(1 - (i - 0.5) / segments, g, deckY);
    if (i === 1) startTop = top;
    if (i === segments) footTop = top;
    const bottom = Math.min(g, top) - 0.3;
    solid.box(w(mid, along, (top + bottom) / 2), v(width, top - bottom, run + 0.03), yaw, CONCRETE_LIGHT);
  }
  // Geländer: außen über Podest und Rampe, innen nur an der Rampe (am Podest liegt die Öffnung), hinten am Podest.
  const nodes = Math.ceil(segments / EXIT_RAMP_POST_EVERY);
  for (const side of [side0 + 0.05, side1 - 0.05]) {
    const outer = side > mid;
    let prev: THREE.Vector3 | null = outer ? railPost(w(side, a0, deckY), railPost(w(side0 + 0.05, a0, deckY), null)) : null;
    for (let j = 0; j <= nodes; j++) {
      const index = Math.min(segments, j * EXIT_RAMP_POST_EVERY);
      const along = layout.rampStartAlong + run * index;
      prev = railPost(w(side, along, topAt(index, side, along)), prev);
    }
  }
  return { segments, startTopY: startTop, footTopY: footTop };
}
