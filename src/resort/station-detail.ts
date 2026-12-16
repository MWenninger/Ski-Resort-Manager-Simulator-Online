// Kleinteile der Liftstationen (nur Darstellung, reine Rechnung ohne Three.js): Drehwinkel und Lage der Umlenkscheibe,
// Leuchten an den Drehkreuzen, Fensteröffnung im Technikraum der Talstation („Schalter“) und Standort des Liftwarts dahinter. Alle Lagen in
// Stationskoordinaten wie `core/queue-zone.ts` (`side` rechts positiv, zur Bergfahrt-Seite, `along` bergauf, Ursprung = Stationsmitte
// auf der Fahrlinie); die Zeichnung (`station-detail-render.ts`, `station-render.ts`) rechnet sie mit `toWorld` um.
import { stationFrame, toWorld } from '../core/station-frame';
import { QUEUE_GATE_LEAD, QUEUE_GATE_SPACING, queueZoneLayout } from '../core/queue-zone';
import { CABLE_OFFSET, STATION_SPECS, TECH_ROOM_LENGTH, TECH_ROOM_WIDTH, WHEEL_RISE, techRoomAlongMid } from '../core/station-specs';
import type { Lift, LiftType, Vec2 } from '../core/state';

/** Drehwinkel (rad, in [0, 2π)) der Umlenkscheibe vom Radius `radius` (m) nach `time` Anzeigesekunden bei Seilgeschwindigkeit `speed` (m/s). Positiv = um die Höhenachse (+y), siehe Test zum Drehsinn. */
export function wheelAngle(time: number, speed: number, radius: number): number {
  if (!(radius > 0) || !Number.isFinite(time) || !Number.isFinite(speed)) return 0;
  const turn = Math.PI * 2;
  const angle = (time * speed) / radius;
  return ((angle % turn) + turn) % turn;
}

/** Eine Umlenkscheibe: Station, Mitte auf der Fahrlinie (Weltkoordinaten x/z), Radius (= seitlicher Seilversatz) und Höhe über dem Gelände (Seilhöhe + `WHEEL_RISE`). */
export interface WheelSpot {
  readonly which: 'bottom' | 'top';
  readonly center: Vec2;
  readonly radius: number;
  readonly riseAboveGround: number;
}

/**
 * Umlenkscheiben eines Lifts: Tal- und Bergstation. Die Scheibe der Mittelstation fehlt: das Seil läuft dort durch, die Fahrzeuge wenden
 * nicht um sie.
 */
export function wheelSpots(lift: Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>): WheelSpot[] {
  const radius = CABLE_OFFSET[lift.type];
  const riseAboveGround = STATION_SPECS[lift.type].cableHeight + WHEEL_RISE;
  return (['bottom', 'top'] as const).map((which) => ({ which, center: stationFrame(lift, which).center, radius, riseAboveGround }));
}

/** Höhe der Leuchten über dem Deck (m): knapp über der Kappe der Drehkreuzgehäuse (Gehäuse 1,0 m, gelbe Kappe bis 1,06 m). */
export const GATE_LIGHT_RISE = 1.12;
/** Kantenlänge der Leuchten (m). */
export const GATE_LIGHT_SIZE = 0.14;

/** Lage der drei Gehäuse der Drehkreuze in der Wandöffnung (Randgehäuse und mittleres), `side` = Wandmitte außen minus Wandstärke/2. */
export function gateLightSpots(type: LiftType, which: 'bottom' | 'middle'): { side: number; along: number }[] {
  const layout = queueZoneLayout(type, which);
  if (!layout.hasStair) return [];
  const edge = QUEUE_GATE_LEAD - 0.15;
  const side = STATION_SPECS[type].width / 2 - GATE_WALL_HALF;
  return [-edge, QUEUE_GATE_SPACING / 2, QUEUE_GATE_SPACING + edge].map((offset) => ({ side, along: layout.gateAlong + offset }));
}

/** Halbe Wandstärke der Halle (m, = `WALL_THICKNESS / 2` in `station-kit-render.ts`; der Test vergleicht beide). */
export const GATE_WALL_HALF = 0.1;

/** Grundriss, Höhen und Wandstärke der Fensteröffnung („Schalter“) im Technikraum der Talstation (m). */
export const TECH_BAY_WIDTH = 1.2;
/** Brüstung und Sturz der Öffnung über dem Fußboden des Raums (m). */
export const TECH_BAY_SILL = 0.95;
export const TECH_BAY_HEAD = 1.85;
/** Tiefe des Tresens innen vor der Außenwand (m). */
export const TECH_COUNTER_DEPTH = 0.5;
/** Dicke der Außenwand im Bereich der Öffnung (m). */
export const TECH_BAY_WALL = 0.15;
/** Der Boden des Raums liegt so weit (m) über dem Gelände in Hallenmitte (Oberkante des Betonsockels). */
export const TECH_ROOM_FLOOR = 0.2;
/** Die Mitte der Öffnung liegt so weit (m) in Fahrtrichtung hinter der Raummitte (wie das frühere Schalterfenster: `roomL · 0,22`). */
const TECH_BAY_ALONG_SHIFT = TECH_ROOM_LENGTH * 0.22;

/** Höhe (m) der Außenwand des Technikraums über dem Gelände in Hallenmitte, bei Deckhöhe `rise` über dem Gelände. */
export function techRoomHeight(rise: number): number {
  return Math.max(2.6, Math.min(2.8, rise + 0.6));
}

/** Öffnung im Technikraum: Lage in Stationskoordinaten. */
export interface TechBay {
  readonly along0: number;
  readonly along1: number;
  readonly alongMid: number;
  /** Außenfläche der Außenwand (`side`, rechts positiv) und Innenfläche der Außenwand. */
  readonly outerSide: number;
  readonly innerSide: number;
  /** Innenseite des Raums zur Halle hin (`side` der Hallenwand). */
  readonly hallSide: number;
  /** Mitte des Raums in `side`. */
  readonly roomSide: number;
  /** Hier steht der Liftwart (`side`): hinter dem Tresen (Tresen 0,5 m tief an der Innenseite der Außenwand, davor 0,45 m Luft). */
  readonly standSide: number;
}

/** Fensteröffnung des Technikraums, null bei der kleinen Bauart (Schlepplift: kein Technikraum). */
export function techBay(type: LiftType): TechBay | null {
  const spec = STATION_SPECS[type];
  if (spec.compact) return null;
  const half = spec.width / 2;
  const alongMid = techRoomAlongMid(spec.length) + TECH_BAY_ALONG_SHIFT;
  return {
    along0: alongMid - TECH_BAY_WIDTH / 2,
    along1: alongMid + TECH_BAY_WIDTH / 2,
    alongMid,
    outerSide: half + TECH_ROOM_WIDTH,
    innerSide: half + TECH_ROOM_WIDTH - TECH_BAY_WALL,
    hallSide: half,
    roomSide: half + TECH_ROOM_WIDTH / 2,
    standSide: half + TECH_ROOM_WIDTH - TECH_BAY_WALL - TECH_COUNTER_DEPTH - 0.45,
  };
}

/** Standort des Liftwarts (Stationskoordinaten) und Blickrichtung (`facing`: +1 = nach rechts/außen, in `side`). */
export interface OperatorSpot {
  readonly side: number;
  readonly along: number;
  /** `bay`: hinter der Öffnung im Technikraum (Boden `TECH_ROOM_FLOOR` über dem Gelände); `house`: im Häuschen des Schlepplifts (Sockel `MIN_PLINTH`). */
  readonly place: 'bay' | 'house';
}

/** Liftwart der Talstation: Seilbahnen hinter der Öffnung im Technikraum, Schlepplift im Häuschen links neben dem Portal. */
export function operatorSpot(type: LiftType): OperatorSpot {
  const bay = techBay(type);
  if (bay) return { side: bay.standSide, along: bay.alongMid, place: 'bay' };
  return { side: -STATION_SPECS[type].houseOffset, along: 0, place: 'house' };
}

/** Weltpunkt (x, z) einer Stationslage `side`/`along` für Station `which` des Lifts. */
export function stationPoint(lift: Pick<Lift, 'bottom' | 'top' | 'middle'>, which: 'bottom' | 'middle' | 'top', side: number, along: number): Vec2 {
  return toWorld(stationFrame(lift, which), side, along);
}
