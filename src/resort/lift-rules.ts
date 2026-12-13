// Regeln und Kosten für Lifte (Lifttyp-Tabelle, Preise, Prüfung von Bau, Ausbau und Mittelstation). Reine Funktionen
// ohne Three.js und DOM; die Handler in handlers.ts und die Tests rufen sie auf. Pisten: piste-rules.ts, Abriss: demolish.ts.
import type { Quote } from '../core/commands';
import {
  LIFT_LINE_SPECS,
  SUPPORT_SURCHARGE_FROM,
  distance,
  liftRidePath,
  liftStations,
  pointAlongPolyline,
  polylineLength,
  type LiftLine,
} from '../core/geometry';
import { LIFT_UPGRADE_TARGETS } from '../core/lifts';
import { distanceToParking } from '../core/parking';
import { HOTEL_STATION_CLEARANCE } from '../core/hotel';
import type { Garage, Hotel, Hut, Id, Lift, LiftType, ParkingLot, Vec2 } from '../core/state';
import { GARAGE_CLEARANCE } from './garage';
import { HUT_STATION_CLEARANCE } from './huts';
import { LAND_NOT_OWNED, ownsAll, ownsPoint, sampleLine, type LandState } from '../core/land';
import type { Terrain } from '../core/terrain';
import { NUMBER_FORMAT } from '../core/format';

// ---- Lifte ----

/** Werte eines Lifttyps. Längen sind waagerecht gemessen (Summe der Abschnitte), Kosten in Euro. */
export interface LiftTypeSpec {
  /** Anzeigename */
  readonly name: string;
  /** Beförderte Gäste pro Spielminute (× 60 = Personen pro Stunde). */
  readonly capacityPerMinute: number;
  /** Seilgeschwindigkeit in m/s. */
  readonly speed: number;
  readonly minLength: number;
  readonly maxLength: number;
  /** Grundpreis */
  readonly baseCost: number;
  /** Preis pro Meter Fahrlinie (räumlich, beim Schlepplift entlang des Geländes). */
  readonly costPerMeter: number;
  /** Luft zwischen Gelände und Seil (m); null = keine Seilprüfung (Schlepplift prüft stattdessen die Steigung). */
  readonly cableClearance: number | null;
  /** Größtes Gefälle des Geländes entlang der Trasse zwischen zwei Stichproben (0.9 = 90 %), inzwischen je Typ. */
  readonly maxTrackSlope: number;
}

/** Grundpreis eines 4er-Sessellifts in Euro. */
export const LIFT_BASE_COST = 100_000;
/** Preis pro Meter Seillänge eines 4er-Sessellifts in Euro. */
export const LIFT_COST_PER_METER = 350;

export const LIFT_TYPE_SPECS: Readonly<Record<LiftType, LiftTypeSpec>> = {
  drag: {
    name: 'Schlepplift',
    capacityPerMinute: 15,
    speed: 3,
    minLength: 100,
    maxLength: 800,
    baseCost: 40_000,
    costPerMeter: 120,
    cableClearance: null,
    maxTrackSlope: 0.8,
  },
  chair4: {
    name: '4er-Sessellift',
    capacityPerMinute: 40,
    speed: 5,
    minLength: 150,
    maxLength: 2500,
    baseCost: LIFT_BASE_COST,
    costPerMeter: LIFT_COST_PER_METER,
    cableClearance: LIFT_LINE_SPECS.chair4.clearance,
    maxTrackSlope: 0.9,
  },
  chair6: {
    name: '6er-Sessellift',
    capacityPerMinute: 60,
    speed: 5,
    minLength: 150,
    maxLength: 2500,
    baseCost: 130_000,
    costPerMeter: 450,
    cableClearance: LIFT_LINE_SPECS.chair6.clearance,
    maxTrackSlope: 0.9,
  },
  chair8: {
    name: '8er-Sessellift',
    capacityPerMinute: 80,
    speed: 5,
    minLength: 150,
    maxLength: 2500,
    baseCost: 170_000,
    costPerMeter: 550,
    cableClearance: LIFT_LINE_SPECS.chair8.clearance,
    maxTrackSlope: 0.9,
  },
  gondola: {
    name: 'Gondelbahn',
    capacityPerMinute: 100,
    speed: 6,
    minLength: 300,
    maxLength: 4000,
    baseCost: 300_000,
    costPerMeter: 600,
    // Die Kabinen hängen tiefer als Sessel (siehe LIFT_LINE_SPECS.gondola in core/geometry.ts).
    cableClearance: LIFT_LINE_SPECS.gondola.clearance,
    maxTrackSlope: 1.1,
  },
};

/** Lifttypen in der Reihenfolge des Auswahlfensters (nur direkt baubare). */
export const BUILDABLE_LIFT_TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];

/** Aufpreis für eine Mittelstation (nur Gondel). */
export const MIDDLE_STATION_COST = 80_000;
/** Jeder Abschnitt (Tal–Mitte, Mitte–Berg) muss mindestens so lang sein (m, waagerecht). */
export const MIDDLE_STATION_MIN_SEGMENT = 100;
/** Ausbau: so viel vom Neupreis des Ziel-Typs (gleiche Strecke) wird berechnet ... */
export const UPGRADE_COST_RATE = 0.6;
/** ... abzüglich dieses Anteils vom Neupreis des alten Typs (Erlös der alten Anlage). */
export const UPGRADE_TRADE_IN_RATE = 0.4;
/** Die Bergstation muss mindestens so viel höher liegen als die Talstation (m); inzwischen 10 m statt 50 m. */
export const LIFT_MIN_HEIGHT_DIFF = 10;
/** Größtes Gefälle am Standort einer Station (0.6 = 60 %). Das Gelände ist steil; bei 35 % gab es kaum Bauplätze. */
export const LIFT_MAX_STATION_SLOPE = 0.6;
/**
 * Herrichtung der Seilbahnstationen (`station-leveling.ts`): höchste Aufschüttung (m) auf der ebenen
 * Fläche unter Halle, Anstell-Zone und Rampe. Würde der Ausgleich mehr verlangen, rückt die Ebene tiefer (mehr Einschnitt):
 * auf steilen Hängen ein Einschnitt bergseitig und nur ein kleiner Damm talseitig.
 */
export const STATION_MAX_FILL = 5;
/** Tiefster Einschnitt (m) auf der ebenen Fläche; verlangt der Hang mehr, wird die Station nicht hergerichtet. */
export const STATION_MAX_CUT = 30;
/** Steilheitsaufschlag (nur Sessel und Gondel): ab dieser Trassensteigung ... */
export const STEEP_SURCHARGE_FROM = 0.6;
/** ... steigt der Seilanteil des Preises um diesen Anteil je 0.1 Steigung (0.1 = 10 %). */
export const STEEP_SURCHARGE_PER_TENTH = 0.1;
/** Stützenzuschlag in Euro je Meter Stützenhöhe über SUPPORT_SURCHARGE_FROM (15 m) und Stütze. */
export const SUPPORT_SURCHARGE_PER_METER = 1200;
/** Mindestabstand zwischen Stationen verschiedener Lifte (m, waagerecht). */
export const LIFT_STATION_MIN_DISTANCE = 40;
/** Abstand der Stichproben entlang des Seils (m). */
export const LIFT_SAMPLE_SPACING = 15;

const rejected = (reason: string): Quote => ({ ok: false, cost: 0, reason });

/** Ein Lift, wie ihn buildLift beschreibt (noch ohne Id). */
export interface LiftRequest {
  type: LiftType;
  bottom: Vec2;
  top: Vec2;
  middle?: Vec2;
}

/** Preis eines Lifts in Teilen, damit die Vorschau Stützen und Steilheit benennen kann. */
export interface LiftCostDetails {
  readonly total: number;
  /** Zuschlag für hohe Stützen (€), nur bei Seilen mit vom Spiel gesetzten Stützen. */
  readonly supportSurcharge: number;
  /** Aufschlag auf den Seilanteil durch steiles Gelände (€), nur Sessel und Gondel. */
  readonly steepSurcharge: number;
  /** Größte Trassensteigung (0.9 = 90 %). */
  readonly trackSlope: number;
}

/** Größtes Gefälle des Geländes entlang der Trasse (waagerechter Linienzug durch die Stationen), Stichprobe alle ~15 m. */
export function maxTrackSlope(terrain: Terrain, stations: readonly Vec2[]): number {
  const length = polylineLength(stations);
  const n = Math.max(1, Math.ceil(length / LIFT_SAMPLE_SPACING));
  const step = length / n;
  let previous: number | null = null;
  let steepest = 0;
  for (let i = 0; i <= n; i++) {
    const { point } = pointAlongPolyline(stations, i * step);
    const h = terrain.heightAt(point.x, point.z);
    if (previous !== null && step > 0) steepest = Math.max(steepest, Math.abs(h - previous) / step);
    previous = h;
  }
  return steepest;
}

/** Neupreis nach Typ in Teilen: Grundpreis + Meterpreis × Länge der Fahrlinie (+ Steilheit, Stützen, Mittelstation). Ohne Prüfung. */
export function liftCostDetails(terrain: Terrain, lift: LiftLine): LiftCostDetails {
  const spec = LIFT_TYPE_SPECS[lift.type];
  const path = liftRidePath(terrain, lift);
  const slope = maxTrackSlope(terrain, liftStations(lift));
  const ropeCost = spec.costPerMeter * path.length;
  // 10 % je 0.1 Steigung über 0.6, stufenlos; der Schlepplift hat keinen Aufschlag.
  const steepFactor = spec.cableClearance === null ? 0 : Math.max(0, slope - STEEP_SURCHARGE_FROM) * STEEP_SURCHARGE_PER_TENTH * 10;
  const steepSurcharge = ropeCost * steepFactor;
  let supportSurcharge = 0;
  const free = Math.max(SUPPORT_SURCHARGE_FROM, LIFT_LINE_SPECS[lift.type].lineHeight);
  for (const support of path.supports) supportSurcharge += SUPPORT_SURCHARGE_PER_METER * Math.max(0, support.height - free);
  const total = Math.round(spec.baseCost + ropeCost + steepSurcharge + supportSurcharge + (lift.middle ? MIDDLE_STATION_COST : 0));
  return { total, supportSurcharge: Math.round(supportSurcharge), steepSurcharge: Math.round(steepSurcharge), trackSlope: slope };
}

/** Neupreis nach Typ (siehe liftCostDetails). Ohne Prüfung. */
export function liftCost(terrain: Terrain, lift: LiftLine): number {
  return liftCostDetails(terrain, lift).total;
}

/**
 * Kosten des Ausbaus auf `toType` bei gleicher Strecke:
 * UPGRADE_COST_RATE (60 %) × Neupreis des Ziel-Typs − UPGRADE_TRADE_IN_RATE (40 %) × Neupreis des alten Typs,
 * nie unter 0 und nie über dem Neupreis des Ziel-Typs (ein Ausbau ist nie teurer als ein Neubau).
 */
export function liftUpgradeCost(terrain: Terrain, lift: LiftLine, toType: LiftType): number {
  const target = liftCost(terrain, { ...lift, type: toType });
  const old = liftCost(terrain, lift);
  const cost = Math.round(UPGRADE_COST_RATE * target - UPGRADE_TRADE_IN_RATE * old);
  return Math.min(target, Math.max(0, cost));
}

/** Wert eines bestehenden Lifts (Grundlage der Erstattung): Neupreis des aktuellen Typs bei dieser Strecke (auch nach einem Ausbau). */
export function liftValue(terrain: Terrain, lift: LiftLine): number {
  return liftCost(terrain, lift);
}

/**
 * Prüft die Mittelstation einer Gondel schon vor dem Setzen der Bergstation (für die Bau-Vorschau): Gelände,
 * Abstand zu anderen Stationen, höher als die Talstation und genug Abstand zu ihr. Dass sie auch tiefer als die
 * Bergstation liegen muss, prüft erst `evaluateLift`.
 */
export function evaluateMiddleStation(terrain: Terrain, lifts: readonly Lift[], bottom: Vec2, middle: Vec2, land?: LandState): Quote {
  if (!terrain.contains(middle.x, middle.z)) return rejected('Außerhalb der Karte');
  if (land && !ownsPoint(land, middle.x, middle.z)) return rejected(LAND_NOT_OWNED);
  if (terrain.zoneAt(middle.x, middle.z) === 'highAlpine') return rejected('Station auf Fels');
  if (!terrain.isBuildable(middle.x, middle.z)) return rejected('Hier kann nicht gebaut werden');
  if (terrain.slopeAt(middle.x, middle.z) > LIFT_MAX_STATION_SLOPE) return rejected('Station zu steil');
  if (terrain.heightAt(middle.x, middle.z) <= terrain.heightAt(bottom.x, bottom.z)) return rejected('Die Mittelstation muss höher als die Talstation liegen');
  if (distance(bottom, middle) < MIDDLE_STATION_MIN_SEGMENT) return rejected(`Mittelstation zu nah an der Talstation (mind. ${MIDDLE_STATION_MIN_SEGMENT} m)`);
  for (const lift of lifts) {
    for (const station of liftStations(lift)) {
      if (distance(station, middle) < LIFT_STATION_MIN_DISTANCE) return rejected('Zu nah an einer anderen Station');
    }
  }
  return { ok: true, cost: MIDDLE_STATION_COST };
}

/** Bestehende Gebäude, gegen die neue Stationen und Pisten geprüft werden (so gelten die Abstände von beiden Seiten). */
export interface BuildingsWorld {
  huts?: readonly Pick<Hut, 'position'>[];
  garages?: readonly Pick<Garage, 'position'>[];
  hotels?: readonly Pick<Hotel, 'position'>[];
  parking?: ParkingLot | undefined;
  /** Gekaufter Landbesitz: Stationen und Seillinie müssen auf eigenem Land liegen. Fehlt = keine Prüfung (nur Regel-Tests). */
  land?: LandState | undefined;
}

/** Grund, warum eine Station an `point` nicht zu Hütten, Garagen und Parkplatz passt; sonst null. */
function stationBuildingConflict(point: Vec2, world: BuildingsWorld): string | null {
  if ((world.huts ?? []).some((hut) => distance(hut.position, point) < HUT_STATION_CLEARANCE)) return 'Zu nah an einer Hütte';
  if ((world.garages ?? []).some((garage) => distance(garage.position, point) < GARAGE_CLEARANCE)) return 'Zu nah an einer Garage';
  if ((world.hotels ?? []).some((hotel) => distance(hotel.position, point) < HOTEL_STATION_CLEARANCE)) return 'Zu nah an einem Hotel';
  if (world.parking && distanceToParking(world.parking, point) <= 0) return 'Nicht auf dem Parkplatz';
  return null;
}

/** Typabhängige Trassenregel (Steigung je Typ), gemeinsam für Neubau und Ausbau: Ablehnungsgrund oder `null`. */
function trackRejection(terrain: Terrain, type: LiftType, stations: readonly Vec2[]): string | null {
  const spec = LIFT_TYPE_SPECS[type];
  if (maxTrackSlope(terrain, stations) <= spec.maxTrackSlope + 1e-9) return null;
  const limit = Math.round(spec.maxTrackSlope * 100);
  return type === 'drag' ? `Gelände zu steil für einen Schlepplift (max. ${limit} %)` : `Gelände zu steil für ${spec.name} (max. ${limit} %)`;
}

export function evaluateLift(terrain: Terrain, lifts: readonly Lift[], request: LiftRequest, buildings: BuildingsWorld = {}): Quote {
  const spec = LIFT_TYPE_SPECS[request.type];
  if (!spec) return rejected('Unbekannter Lifttyp');
  if (request.middle && request.type !== 'gondola') return rejected('Nur Gondelbahnen haben eine Mittelstation');
  const { bottom, top, middle } = request;
  const stations = liftStations(request);
  for (const point of stations) {
    if (!terrain.contains(point.x, point.z)) return rejected('Außerhalb der Karte');
    if (buildings.land && !ownsPoint(buildings.land, point.x, point.z)) return rejected(LAND_NOT_OWNED);
    if (terrain.zoneAt(point.x, point.z) === 'highAlpine') return rejected('Station auf Fels');
    if (!terrain.isBuildable(point.x, point.z)) return rejected('Hier kann nicht gebaut werden');
    if (terrain.slopeAt(point.x, point.z) > LIFT_MAX_STATION_SLOPE) return rejected('Station zu steil');
  }
  // Auch die Seillinie zwischen den Stationen darf nicht über fremdes Land führen (zwei Blöcke können dazwischen liegen).
  if (buildings.land && !ownsAll(buildings.land, sampleLine(stations))) return rejected(LAND_NOT_OWNED);
  const bottomHeight = terrain.heightAt(bottom.x, bottom.z);
  const topHeight = terrain.heightAt(top.x, top.z);
  if (topHeight <= bottomHeight) return rejected('Die Bergstation muss höher liegen');
  const length = polylineLength(stations);
  if (length < spec.minLength) return rejected(`Lift zu kurz (mind. ${spec.minLength} m)`);
  if (length > spec.maxLength) return rejected(`Lift zu lang (max. ${spec.maxLength} m)`);
  if (topHeight - bottomHeight < LIFT_MIN_HEIGHT_DIFF) {
    return rejected(`Die Bergstation muss höher liegen (mind. ${LIFT_MIN_HEIGHT_DIFF} m)`);
  }
  if (middle) {
    const middleHeight = terrain.heightAt(middle.x, middle.z);
    if (middleHeight <= bottomHeight || middleHeight >= topHeight) {
      return rejected('Die Mittelstation muss höher als die Tal- und tiefer als die Bergstation liegen');
    }
    if (distance(bottom, middle) < MIDDLE_STATION_MIN_SEGMENT || distance(middle, top) < MIDDLE_STATION_MIN_SEGMENT) {
      return rejected(`Mittelstation zu nah an einer Endstation (mind. ${MIDDLE_STATION_MIN_SEGMENT} m)`);
    }
  }
  for (const lift of lifts) {
    for (const station of liftStations(lift)) {
      for (const point of stations) {
        if (distance(station, point) < LIFT_STATION_MIN_DISTANCE) return rejected('Zu nah an einer anderen Station');
      }
    }
  }
  for (const point of stations) {
    const conflict = stationBuildingConflict(point, buildings);
    if (conflict) return rejected(conflict);
  }
  // Trasse (Fels und nicht bebaubares Gelände darf sie überqueren): Steigung je Typ, dann das Seil samt Stützen.
  const trackReason = trackRejection(terrain, request.type, stations);
  if (trackReason) return rejected(trackReason);
  const details = liftCostDetails(terrain, request);
  const quote: Quote = { ok: true, cost: details.total };
  const notes: string[] = [];
  if (details.supportSurcharge > 0) notes.push(`Stützen +${NUMBER_FORMAT.format(details.supportSurcharge)} €`);
  if (details.steepSurcharge > 0) notes.push(`Steilheit +${NUMBER_FORMAT.format(details.steepSurcharge)} €`);
  if (notes.length > 0) quote.costNote = `inkl. ${notes.join(', ')}`;
  return quote;
}

/** Prüft den Ausbau eines Lifts auf `toType` (erlaubt: LIFT_UPGRADE_TARGETS). */
export function evaluateUpgrade(terrain: Terrain, lifts: readonly Lift[], liftId: Id, toType: LiftType): Quote {
  const lift = lifts.find((l) => l.id === liftId);
  if (!lift) return rejected('Lift nicht gefunden');
  if (!LIFT_UPGRADE_TARGETS[lift.type].includes(toType)) {
    const spec = LIFT_TYPE_SPECS[toType];
    return rejected(
      LIFT_UPGRADE_TARGETS[lift.type].length === 0
        ? `${LIFT_TYPE_SPECS[lift.type].name} kann nicht ausgebaut werden`
        : `Ausbau zum ${spec ? spec.name : 'unbekannten Typ'} nicht möglich`,
    );
  }
  const trackReason = trackRejection(terrain, toType, liftStations(lift));
  if (trackReason) return rejected(trackReason);
  return { ok: true, cost: liftUpgradeCost(terrain, lift, toType) };
}
