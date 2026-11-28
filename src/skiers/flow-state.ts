// Zustand der Ströme der Gäste-Ansicht: was die Ansicht von Bild zu Bild behält (geglättete Zahlen, zwischen-
// gespeicherte Lagen, gezeigte Positionen) und Schritt 2, der die Ströme dem gezählten Zustand nachführt. Rein, kein Three.js:
// die Glättungsfunktion (`smoothToward` der Anzeigeuhr, Vertrag in app/) bekommt `advanceFlows` als Parameter.
import { riderSlots } from '../core/carrier-motion';
import { polylineLength } from '../core/geometry';
import { SKILLS, type GameState, type Id } from '../core/state';
import { SEATS_PER_CARRIER } from '../core/station-layout';
import type { Terrain } from '../core/terrain';
import { FLOW_TAU, occupancyFraction, shownCount, skillTotal, type SkillCounts } from './display-flow';
import { emptyCounts, type GuestBins } from './flow-count';
import { boardingFor, liftFigureBound, liftFlowFor, type LiftFlow } from './lift-flow';
import { advanceShift, boardingInterval, displayedQueueCount, queueStep } from './queue-flow';
import { queueFlowFor, type QueueFlow, type StationResolver } from './queue-station';
import type { WalkRoute } from './walk-routes';

/** Geglättete Position eines Gastes mit fester Position (Hütte, Abreise …). */
export interface Shown {
  x: number;
  y: number;
  z: number;
  heading: number;
  seen: number;
}

/** Strom auf einer Piste: geglättete Anzahl, gezeigte Anzahl (mit Hysterese) und Können der Abfahrenden. */
export interface PisteFlow {
  smoothed: number;
  shown: number;
  skills: SkillCounts;
  seen: number;
}

/** Strom zu Fuß auf einem Weg (Parkplatz → Talstation, Pistenende → Lift, Hütte, Ausgang): Anzahl und Können der Gehenden. */
export interface WalkFlow {
  route: WalkRoute;
  length: number;
  smoothed: number;
  shown: number;
  skills: SkillCounts;
  seen: number;
}

/** Alles, was die Ansicht zwischen den Bildern behält; `frame` zählt die Bilder (Marke `seen` der Ströme). */
export interface FlowState {
  frame: number;
  readonly shown: Map<Id, Shown>;
  readonly liftFlows: Map<Id, LiftFlow>;
  readonly pisteFlows: Map<Id, PisteFlow>;
  readonly walkFlows: Map<string, WalkFlow>;
  readonly queueFlows: Map<Id, QueueFlow>;
}

export function createFlowState(): FlowState {
  return { frame: 0, shown: new Map(), liftFlows: new Map(), pisteFlows: new Map(), walkFlows: new Map(), queueFlows: new Map() };
}

/** Glättung `current → target` in `seconds` echten Sekunden mit Zeitkonstante `tau` (siehe `smoothToward` in app/display-clock.ts). */
export type Smooth = (current: number, target: number, seconds: number, tau: number) => number;

/** Obergrenze der Instanzen: `all` für alle Figuren und Punkte, `seated` für die sitzenden Figuren im Sessel. */
export interface FigureBound {
  all: number;
  seated: number;
}

function smoothSkills(smooth: Smooth, skills: SkillCounts, target: SkillCounts | undefined, seconds: number): void {
  for (const skill of SKILLS) skills[skill] = smooth(skills[skill], target?.[skill] ?? 0, seconds, FLOW_TAU);
}

/**
 * Schritt 2: Ströme dem Zustand nachführen (geglättet, in echten Sekunden) und dabei die Obergrenze der Figuren dieses Bildes
 * summieren. `flows.frame` ist schon für dieses Bild hochgezählt, `bins` die Zählung aus `countGuests`.
 */
export function advanceFlows(
  state: GameState,
  terrain: Terrain,
  flows: FlowState,
  bins: GuestBins,
  stationOf: StationResolver,
  displayTime: number,
  seconds: number,
  smooth: Smooth,
): FigureBound {
  const { frame, liftFlows, pisteFlows, walkFlows, queueFlows } = flows;
  const bound: FigureBound = { all: state.guests.length, seated: 0 };
  // Sitzende Fahrende (nur Sessel) zählen auch in `all` mit, weil ferne Fahrende als Punkt gezeigt werden.
  for (const lift of state.lifts) {
    const flow = liftFlowFor(terrain, lift, liftFlows.get(lift.id), frame);
    liftFlows.set(lift.id, flow);
    flow.seen = frame;
    const counts = bins.riders.get(lift.id);
    const target = occupancyFraction(counts ? skillTotal(counts) : 0, riderSlots(lift, flow.length));
    flow.fraction = smooth(flow.fraction, target, seconds, FLOW_TAU);
    smoothSkills(smooth, flow.skills, counts, seconds);
    const liftBound = liftFigureBound(lift, flow);
    bound.all += liftBound.all;
    bound.seated += liftBound.seated;
  }
  for (const [id, flow] of liftFlows) if (flow.seen !== frame) liftFlows.delete(id);
  for (const piste of state.pistes) {
    let flow = pisteFlows.get(piste.id);
    if (!flow) {
      flow = { smoothed: 0, shown: 0, skills: emptyCounts(), seen: frame };
      pisteFlows.set(piste.id, flow);
    }
    flow.seen = frame;
    const counts = bins.skiers.get(piste.id);
    flow.smoothed = smooth(flow.smoothed, counts ? skillTotal(counts) : 0, seconds, FLOW_TAU);
    flow.shown = shownCount(flow.shown, flow.smoothed);
    smoothSkills(smooth, flow.skills, counts, seconds);
    bound.all += flow.shown;
  }
  for (const [id, flow] of pisteFlows) if (flow.seen !== frame) pisteFlows.delete(id);
  for (const [key, entry] of bins.walkers) {
    let flow = walkFlows.get(key);
    if (!flow) {
      flow = { route: entry.route, length: polylineLength(entry.route.points), smoothed: 0, shown: 0, skills: emptyCounts(), seen: frame };
      walkFlows.set(key, flow);
    }
    flow.seen = frame;
    flow.smoothed = smooth(flow.smoothed, skillTotal(entry.counts), seconds, FLOW_TAU);
    flow.shown = shownCount(flow.shown, flow.smoothed);
    smoothSkills(smooth, flow.skills, entry.counts, seconds);
    bound.all += flow.shown;
  }
  for (const [key, flow] of walkFlows) {
    // Wege ohne Gehende laufen ruhig aus: die gezeigte Anzahl sinkt mit dem geglätteten Wert.
    if (flow.seen === frame) continue;
    flow.smoothed = smooth(flow.smoothed, 0, seconds, FLOW_TAU);
    flow.shown = shownCount(flow.shown, flow.smoothed);
    if (flow.shown <= 0) walkFlows.delete(key);
    else bound.all += flow.shown;
  }

  for (const [entryId, counts] of bins.queuers) {
    const station = stationOf(entryId);
    if (!station) continue;
    const flow = queueFlowFor(terrain, station, queueFlows.get(entryId), frame);
    queueFlows.set(entryId, flow);
    flow.seen = frame;
    flow.smoothed = smooth(flow.smoothed, skillTotal(counts), seconds, FLOW_TAU);
    smoothSkills(smooth, flow.skills, counts, seconds);
  }
  for (const [entryId, flow] of queueFlows) {
    const station = stationOf(entryId);
    if (!station) {
      queueFlows.delete(entryId);
      continue;
    }
    if (flow.seen !== frame) {
      // Schlangen ohne Wartende lösen sich ruhig auf.
      flow.lift = station.lift;
      flow.smoothed = smooth(flow.smoothed, 0, seconds, FLOW_TAU);
      smoothSkills(smooth, flow.skills, undefined, seconds);
    }
    flow.shown = shownCount(flow.shown, flow.smoothed);
    const seats = SEATS_PER_CARRIER[flow.lift.type];
    const shown = displayedQueueCount(flow.shown, flow.slots, seats);
    // Vorrücken: je Einstiegstakt um eine Gruppe, verdichtet, weich im Takt. Inzwischen im Takt der Fahrzeuge an der
    // Einstiegslinie (`nextBoarding`): Die Schlange rückt direkt nach jedem Einstieg nach, während die nächste Gruppe vortritt.
    const liftFlow = liftFlows.get(flow.lift.id);
    const boarding = liftFlow ? boardingFor(liftFlow, flow.lift.speed, flow.which, displayTime) : null;
    const interval = boarding ? boarding.interval : boardingInterval(seats, flow.lift.capacityPerMinute);
    const offset = boarding ? boarding.at - Math.floor(boarding.at / interval) * interval : 0;
    const occupancy = liftFlow?.fraction ?? 0;
    const step = queueStep(seats, occupancy, flow.shown, shown.zone);
    flow.shift = flow.shiftTime === null ? 0 : advanceShift(flow.shift, flow.shiftTime - offset, displayTime - offset, interval, step);
    flow.shiftTime = displayTime;
    if (flow.shown <= 0 && flow.seen !== frame) {
      queueFlows.delete(entryId);
      continue;
    }
    bound.all += shown.zone + shown.overflow;
  }
  return bound;
}
