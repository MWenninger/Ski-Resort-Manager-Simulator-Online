// Lage und Strom eines Lifts für die Gäste-Ansicht: Fahrlinie, Fahrzeug-Anordnung, Einstiegs- und Ausstiegslinie
// mit Höhen, dazu die Obergrenze der Figuren des Lifts. Rein bis auf `terrain.heightAt`, kein Three.js.
import { liftRidePath, rightOf, riderPoint, type RidePath } from '../core/geometry';
import { liftCarrierSetup, nextBoarding, type CarrierLayout, type NextBoarding } from '../core/carrier-motion';
import type { Lift } from '../core/state';
import {
  CABLE_OFFSET,
  LOAD_ALONG,
  queueSlot,
  queueZonePath,
  SEATS_PER_CARRIER,
  stationFloorHeight,
  stationFrame,
  type StationFrame,
  type StationKind,
} from '../core/station-layout';
import type { Terrain } from '../core/terrain';
import { emptyCounts } from './flow-count';
import { EXIT_DURATION, exitLine } from './exit-flow';
import type { SkillCounts } from './display-flow';

/** Einstieg an einer Station: Lage der Einstiegslinie, Wartelinie und Höhen, je Lift zwischengespeichert. */
export interface BoardingStation {
  which: StationKind;
  frame: StationFrame;
  /** Einstiegslinie auf der Fahrlinie (m ab der Talstation) und in Stationskoordinaten (`LOAD_ALONG`). */
  loadLine: number;
  loadAlong: number;
  /** Strecke der Stationsmitte auf der Fahrlinie (m): Talstation 0, Mittelstation ihre Lage. */
  centerAlong: number;
  /** Wartelinie (Platz 0 der Zone) in Stationskoordinaten. */
  waitSide: number;
  waitAlong: number;
  /** Absolute Höhe des Decks (Sammelstelle) und des Standorts an der Einstiegslinie (m; Sessel: Deck, Gondel: Kabinenboden). */
  deckY: number;
  boardY: number;
}

/** Ausstieg an der Bergstation: Lage der Station, Ausstiegslinie auf der Fahrlinie (m ab der Talstation) und Deckhöhe. */
export interface ExitStation {
  frame: StationFrame;
  line: number;
  /** Absolute Höhe des Decks (m); beim Schlepplift der Sockel, die Figuren gleiten dort am Boden. */
  deckY: number;
}

/** Strom im Lift: Fahrlinie wie in lift-render.ts, geglättete Belegung und Können der Fahrenden. */
export interface LiftFlow {
  key: string;
  path: RidePath;
  length: number;
  layout: CarrierLayout;
  /** Blickrichtung Tal → Berg und Querrichtung (rechts) für die Plätze nebeneinander. */
  heading: number;
  rightX: number;
  rightZ: number;
  /** Seitlicher Versatz des Bergfahrt-Strangs von der Liftmitte (m, rechts in Fahrtrichtung). */
  cableOffset: number;
  /** Einstieg an Tal- und (Gondel) Mittelstation. */
  boarding: BoardingStation[];
  /** Ausstieg an der Bergstation. */
  exit: ExitStation;
  fraction: number;
  skills: SkillCounts;
  seen: number;
}

/** Ab diesem Anteil der Plätze zählt der Strom in einem Lift als sichtbar (kleinere Werte werden übersprungen). */
export const VISIBLE_FRACTION = 0.001;

/** Sessellifte: Fahrende sitzen (Schlepplift: stehen am Bügel; Gondel: in der Kabine nicht gezeigt). */
export const isChair = (type: Lift['type']): boolean => type === 'chair4' || type === 'chair6' || type === 'chair8';

/**
 * Schlüssel der Lage eines Lifts. Neben Typ, Stationen und Gelände-Revision gehören Tempo und Kapazität dazu: Sie bestimmen
 * Zahl und Abstand der Fahrzeuge (`chairLayout`), auch wenn der Typ gleich bleibt.
 */
export function liftFlowKey(lift: Lift, terrainRevision: number): string {
  const middle = lift.middle ? `${lift.middle.x},${lift.middle.z}` : '';
  return `${lift.type}:${lift.speed}:${lift.capacityPerMinute}:${lift.bottom.x},${lift.bottom.z}:${lift.top.x},${lift.top.z}:${middle}:${terrainRevision}`;
}

/**
 * Lage des Lifts `lift`: bleibt `existing` gültig (gleicher Schlüssel), kommt es unverändert zurück; sonst wird neu gerechnet,
 * Belegung und Können (`fraction`, `skills`) bleiben erhalten.
 */
export function liftFlowFor(terrain: Terrain, lift: Lift, existing: LiftFlow | undefined, frame: number): LiftFlow {
  const key = liftFlowKey(lift, terrain.revision);
  if (existing && existing.key === key) return existing;
  const path = liftRidePath(terrain, lift);
  // Dieselbe Länge und Aufteilung wie lift-render.ts, damit die Figuren in den gezeichneten Sesseln sitzen.
  const { length, middleAlong, layout } = liftCarrierSetup(lift, path);
  const dx = lift.top.x - lift.bottom.x;
  const dz = lift.top.z - lift.bottom.z;
  const d = Math.hypot(dx, dz) || 1;
  const boarding: BoardingStation[] = [];
  const addBoarding = (which: StationKind, centerAlong: number): void => {
    const origin = stationFrame(lift, which);
    const wait = queueSlot(queueZonePath(lift.type, which), 0);
    const loadAlong = LOAD_ALONG[lift.type];
    const loadLine = Math.min(length, centerAlong + loadAlong);
    const deckY = terrain.heightAt(origin.center.x, origin.center.z) + stationFloorHeight(lift.type);
    boarding.push({
      which,
      frame: origin,
      loadLine,
      loadAlong,
      centerAlong,
      waitSide: wait.side,
      waitAlong: wait.along,
      deckY,
      // Die Gruppe bleibt bis zum Einsteigen auf dem Deck stehen: Sessellifte hängen den Sitz `CHAIR_DECK_DROP` über dem
      // Deck (sonst stiege die Gruppe beim Vortreten in die Luft), Gondel: Kabinenboden auf Deckhöhe.
      boardY: lift.type === 'gondola' ? riderPoint(path, loadLine / length).y : deckY,
    });
  };
  addBoarding('bottom', 0);
  if (lift.middle && middleAlong !== null) addBoarding('middle', middleAlong);
  const topFrame = stationFrame(lift, 'top');
  const right = rightOf({ x: dx / d, z: dz / d });
  return {
    key,
    path,
    length,
    // Dieselbe Aufteilung wie lift-render.ts (kuppelbare Lifte bremsen auch an der Mittelstation).
    layout,
    heading: Math.atan2(dx, dz),
    rightX: right.x,
    rightZ: right.z,
    cableOffset: CABLE_OFFSET[lift.type],
    boarding,
    exit: {
      frame: topFrame,
      line: exitLine(lift.type, length),
      deckY: terrain.heightAt(topFrame.center.x, topFrame.center.z) + stationFloorHeight(lift.type),
    },
    fraction: existing?.fraction ?? 0,
    skills: existing?.skills ?? emptyCounts(),
    seen: frame,
  };
}

/** Nächstes Fahrzeug an der Einstiegslinie der Station `which` (Tal- oder Mittelstation). */
export function boardingFor(flow: LiftFlow, speed: number, which: StationKind, displayTime: number): NextBoarding | null {
  const station = flow.boarding.find((b) => b.which === which);
  return station ? nextBoarding(displayTime, speed, flow.layout, flow.length, station.loadLine) : null;
}

/**
 * Obergrenze der Figuren dieses Lifts: `all` für alle Instanzen (Fahrende, Einstiegsgruppen, Ausstiegsfiguren; ferne Fahrende
 * erscheinen als Punkt), `seated` für die sitzenden Figuren im Sessel.
 */
export function liftFigureBound(lift: Lift, flow: LiftFlow): { all: number; seated: number } {
  const seats = SEATS_PER_CARRIER[lift.type];
  let all = 0;
  let seated = 0;
  if (lift.type !== 'gondola') all += flow.layout.count * seats;
  if (isChair(lift.type)) seated += flow.layout.count * seats;
  // Einstiegsgruppen (Schritt 3c): höchstens ein Fahrzeug voll je Station.
  all += flow.boarding.length * seats;
  // Ausstiegsfiguren (Schritt 3d): alle Fahrzeuge, die in den letzten `EXIT_DURATION` Sekunden die Ausstiegslinie erreicht haben.
  if (lift.speed > 0 && flow.layout.spacing > 0) {
    all += seats * (Math.ceil((EXIT_DURATION * lift.speed) / flow.layout.spacing) + 1);
  }
  return { all, seated };
}
