// Anstell-Zone und Ausstiegsrampe der Stationen als Geometrie (Darstellung): Drehkreuze und Podest mit
// kurzer Schneerampe quer zur Wand an der Talstation (inzwischen ohne Treppe, die Station liegt am Boden; inzwischen ohne Gassen und Geländer),
// Schneerampe an der Bergstation. Alle Maße kommen aus core/station-layout.ts. (Aufgeteilt aus lift-stations.ts.)
import {
  QUEUE_GATE_LEAD,
  QUEUE_GATE_SPACING,
  QUEUE_RAIL_HEIGHT,
  exitRampLayout,
  queueHeight,
  queueStairFoot,
  queueStairHeight,
  queueRampParts,
  queueZoneLayout,
  STATION_SPECS,
  type StationKind,
} from '../core/station-layout';
import type { LiftType, Vec2 } from '../core/state';
import { PartBuilder } from '../render/parts-render';
import { LAMP, SNOW, STEEL, STEEL_DARK, WALL_THICKNESS, createStationLocal, stationWallMid, v } from './station-kit-render';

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

/** Stützstellen der Schneerampe je Meter Länge (glatte Fläche, folgt dem Gelände). */
const RAMP_SAMPLES_PER_METER = 2;
/** Dreiarm der Drehkreuze: Armlänge (m); der Durchgang ist 0,75 m breit. */
const GATE_ARM = 0.4;
/** Was `addQueueZone` über die Rampe meldet (für Tests): Zahl der Stützstellen, Höhe (absolut) von Fuß und Oberkante. */
interface QueueZoneBuilt {
  readonly samples: number;
  readonly rampFootY: number | null;
  readonly rampTopY: number | null;
}

/**
 * Zugang der Anstell-Zone: bei Seilbahnen an der rechten Seite (Bergfahrt) eine kurze Schneerampe quer zur Wand (seit
 * Paket Z4, vorher Treppe) vom Gelände hinauf aufs Deck, ein schneebedecktes Podest vor der Wandöffnung und zwei Drehkreuze in der
 * Wand. Inzwischen ohne Serpentinen-Gassen und Geländer: die Wartenden stehen in einer Reihe auf dem Schnee.
 * Beim Schlepplift wird nichts gebaut. Alle Maße kommen aus `queueZoneLayout` (core/station-layout.ts), derselbe Aufbau wie der Weg
 * der Wartenden (`queueZonePath`).
 *
 * `axis` ist die Stationsmitte auf der Fahrlinie, `dir` die Fahrtrichtung (bergauf), `deckY` die absolute Höhe des
 * Decks. Das Gelände wird hier nicht verändert (die Herrichtung macht `station-leveling.ts`): die Rampe folgt `groundAt`; weicht
 * das Gelände ab, wird sie steiler bzw. flacher, sie bleibt gleich lang (Maße aus `queueZoneLayout`).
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
  // Stationskoordinaten (rechts positiv, Bergfahrt-Seite): Seitenumrechnung, Gelände und Podestblöcke (gemeinsam mit der Rampe).
  const { yaw, w, gnd, slab, snowRamp } = createStationLocal(solid, axis, dir, groundAt, QUEUE_RAIL_HEIGHT);

  const parts = queueRampParts(layout);
  if (!layout.hasStair || !parts) return { samples: 0, rampFootY: null, rampTopY: null };

  // Schneerampe quer zur rechten Wand: Höhe linear vom Gelände am Rampenfuß (außen, `queueStairHeight`, wie die Figuren in
  // src/skiers/view.ts) bis zur Deckhöhe am Podest (innen); Unterseite unter dem Gelände, damit keine Lücken bleiben.
  // Die Stützstellen laufen von innen (`rampS0`, Deck) nach außen (`rampS1`, Gelände).
  const footAt = queueStairFoot(layout);
  const footY = gnd(footAt.side, footAt.along);
  const { side0: rampS0, side1: rampS1, along0: rampA0, along1: rampA1 } = parts.ramp;
  const samples = Math.max(2, Math.ceil((rampS1 - rampS0) * RAMP_SAMPLES_PER_METER) + 1);
  const tops: number[] = [];
  const bottoms: number[] = [];
  for (let i = 0; i < samples; i++) {
    const t = i / (samples - 1);
    const side = rampS0 + (rampS1 - rampS0) * t;
    const top = queueStairHeight(1 - t, footY, deckY);
    const lowest = Math.min(gnd(side, rampA0), gnd(side, rampA1), top - 0.1);
    tops.push(top);
    bottoms.push(lowest - 0.3);
  }
  snowRamp(rampS0, rampS1, rampA0, rampA1, tops, bottoms, true);

  // Podest vor der Wandöffnung: ein massiver, verschneiter Block auf Deckhöhe von der Wand bis zur Rampe, über die ganze Öffnung.
  const wallHalf = STATION_SPECS[type].width / 2;
  const { side0: landingStart, side1: landingEnd, along0: aOpen0, along1: aOpen1 } = parts.landing;
  slab(landingStart, landingEnd, aOpen0, aOpen1, deckY, landingEnd - landingStart, SNOW);

  // Drehkreuze in der Wandöffnung (Mitte der Wand, `stationWallMid`): zwei Durchgänge, dazwischen und am Rand je ein Gehäuse
  // (Rand 0,15 m innerhalb der Öffnung), in jedem Durchgang ein Dreiarm mit Armlänge `GATE_ARM`.
  const gateSide = stationWallMid(wallHalf);
  const edge = QUEUE_GATE_LEAD - 0.15;
  for (const offset of [-edge, QUEUE_GATE_SPACING / 2, QUEUE_GATE_SPACING + edge]) {
    solid.box(w(gateSide, layout.gateAlong + offset, deckY + 0.5), v(WALL_THICKNESS + 0.05, 1.0, offset === QUEUE_GATE_SPACING / 2 ? 0.3 : 0.3), yaw, STEEL_DARK);
    solid.box(w(gateSide, layout.gateAlong + offset, deckY + 1.03), v(0.2, 0.06, 0.2), yaw, LAMP);
  }
  for (const offset of [0, QUEUE_GATE_SPACING]) {
    const centre = w(gateSide, layout.gateAlong + offset, deckY + 0.95);
    solid.tube(w(gateSide, layout.gateAlong + offset, deckY), centre, 0.04, 0.04, STEEL, 3);
    for (const angle of [Math.PI / 2, Math.PI / 2 + (Math.PI * 2) / 3, Math.PI / 2 + (Math.PI * 4) / 3]) {
      solid.tube(centre, w(gateSide + Math.cos(angle) * GATE_ARM, layout.gateAlong + offset + Math.sin(angle) * GATE_ARM, deckY + 0.95), 0.02, 0.02, STEEL, 3);
    }
  }
  return { samples, rampFootY: tops[samples - 1] ?? footY, rampTopY: deckY };
}

/** Was `addExitRamp` meldet (für Tests): Zahl der Stützstellen, Höhe (absolut) von Anfang und Fuß der Rampe. */
interface ExitRampBuilt {
  readonly samples: number;
  readonly startTopY: number | null;
  readonly footTopY: number | null;
}

/**
 * Ausstiegsrampe der Bergstation (inzwischen schneebedeckt und ohne Geländer): außen an der rechten Wand
 * (Bergfahrt-Seite) vor der Wandöffnung ein Podest auf Deckhöhe (`deckY`, absolut), daran eine kurze Schneerampe quer zur
 * Wand nach außen bis auf das Gelände (Maße aus `exitRampLayout`, inzwischen wie die Rampe der Anstell-Zone). Die Oberseite
 * folgt `queueHeight` (Deckhöhe innen, örtliches Gelände am Fuß), wie die Ausstiegsfiguren; das Gelände selbst wird nicht
 * verändert. `axis` ist die Stationsmitte, `dir` die Fahrtrichtung (bergauf). Schlepplift: keine Rampe (die Aussteigenden gleiten ebenerdig).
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
  if (!layout.hasRamp) return { samples: 0, startTopY: null, footTopY: null };
  const { gnd, slab, snowRamp } = createStationLocal(solid, axis, dir, groundAt, QUEUE_RAIL_HEIGHT);
  const { side0, rampTopSide, side1 } = layout;
  const [a0, a1] = layout.opening;
  const mid = (a0 + a1) / 2;
  // Podest vor der Öffnung.
  slab(side0, rampTopSide, a0, a1, deckY, rampTopSide - side0, SNOW);
  // Rampe nach außen: glatte Fläche vom Deck (innen) zum Gelände (außen); Stützstellen von innen nach außen.
  const samples = Math.max(2, Math.ceil(layout.rampRun * RAMP_SAMPLES_PER_METER) + 1);
  const tops: number[] = [];
  const bottoms: number[] = [];
  for (let i = 0; i < samples; i++) {
    const t = i / (samples - 1);
    const side = rampTopSide + layout.rampRun * t;
    const top = queueHeight(1 - t, gnd(side1, mid), deckY);
    tops.push(top);
    bottoms.push(Math.min(gnd(side, a0), gnd(side, a1), top - 0.1) - 0.3);
  }
  snowRamp(rampTopSide, side1, a0, a1, tops, bottoms, true);
  return { samples, startTopY: tops[0] ?? deckY, footTopY: tops[samples - 1] ?? deckY };
}
