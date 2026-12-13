// Mitfahren auf den Liften des Spielers (Fahrmodus), rein: kein three, kein DOM, keine Uhr, kein Zufall, keine
// Änderung des Spielzustands (der Fahrer ist reine Darstellung).
//
// Die Fahrt rechnet ausschließlich auf der ANZEIGEZEIT (`display.time`, `DisplayClock`): Fahrzeuge der Lifte
// (src/resort/lift-render.ts) und die eigene Figur laufen auf derselben Uhr, die Figur sitzt also exakt in einem gezeichneten
// Fahrzeug. Alle Ereigniszeiten (Einstieg, Ausstieg, Fenster der Mittelstation) werden bei `startRide` aus der virtuellen
// Umlaufstrecke von `core/carrier-motion.ts` berechnet; `stepRide` vergleicht nur noch die Anzeigezeit mit ihnen und rechnet
// jede Lage als reine Funktion der Zeit. Dadurch bleibt die Figur bei Zeitraffer (boost 20) und ausgelassenen Bildern genau auf dem
// Fahrzeug, und es gibt kein Abtasten von Durchgängen.
//
// Ablauf einer Fahrt: Angebot (`findBoardingOffer`, Spieler steht im Einstiegsbereich) → `startRide` → Phasen
//   waiting   die Figur geht kurz zur Ladeposition und steht dort (Sessel: auf dem Deck, Gondel: auf dem Kabinenboden),
//   boarding  die letzten Zehntelsekunden vor der Ankunft des Fahrzeugs: sie setzt sich hinein,
//   riding    sie hängt an dem Fahrzeug (Sessel sitzend, Gondel in der Kabine, Schlepplift stehend am Bügel),
//   exiting   sie gleitet aus dem Fahrzeug über Rampe bzw. Treppe auf den Boden (Bergstation: Ausstiegsrampe, Mittelstation und
//             Talstation der Talfahrt: Treppe der Anstell-Zone rückwärts),
//   done      `exit` nennt Ort, Blickrichtung (bergab) und Anfangstempo (3 m/s), ab dort fährt der Spieler selbst.
//
// Strecken des Lifts (echte Umlaufstrecke `s` ab der Talstation, bergauf zuerst, siehe `CarrierLayout`): Bergfahrt [0, L], Wende oben
// [L, L + turn], Talfahrt [L + turn, 2 L + turn], Wende unten. Einstieg unten bei `s = LOAD_ALONG`, Einstieg an der Mittelstation
// bei `middleAlong + LOAD_ALONG`, Ausstieg oben bei `L − LOAD_ALONG`, Einstieg der Talfahrt (nur Gondel, Bergstation) bei
// `L + turn + LOAD_ALONG`, Ausstieg der Talfahrt unten bei `2 L + turn − LOAD_ALONG`. Alle liegen außerhalb der Wenden, ein Fahrzeug
// bleibt dabei auf demselben Umlauf (`lap`).
//
// Richtungen: `heading` ist der Winkel in der x-z-Ebene wie in der Fahrphysik (0 = +x, π/2 = +z), nicht der Winkel `atan2(dx, dz)`
// der Gäste-Ansicht.
import { carrierPosition, liftCarrierSetup, virtualFromReal, type CarrierLayout } from '../core/carrier-motion';
import { isOpen, secondsOfDay } from '../core/day';
import { liftRidePath, rightOf, STATION_LENGTH, unitVec2, type RidePath } from '../core/geometry';
import { descentId, hasDescent, middleSectionId } from '../core/lift-ids';
import { clamp, clamp01, lerp, smoothstep } from '../core/math';
import {
  CABLE_OFFSET,
  EXIT_DRAG_GLIDE,
  EXIT_WALL_INSET,
  LOAD_ALONG,
  playerSeatIndex,
  SEAT_CUSHION_HEIGHT,
  SEAT_WIDTH,
  SEATS_PER_CARRIER,
  STATION_SPECS,
  exitLaneAlong,
  exitRampLayout,
  queueAccessBounds,
  queueStairFoot,
  queueStairHeight,
  queueZoneLayout,
  queueZonePath,
  stationFloorHeight,
  stationFrame,
  toWorld,
  type StationFrame,
} from '../core/station-layout';
import type { GameState, Id, Lift, LiftType, Vec2, Vec3 } from '../core/state';
import type { Terrain } from '../core/terrain';

// ---------------------------------------------------------------------------------------------------------------------
// Stellgrößen
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Einstiegsbereich ohne Rampe (Schlepplift, Talfahrt an der Bergstation): nur innerhalb dieses Abstands (m, waagerecht) zur
 * Ladeposition gibt es ein Angebot und wirkt die Taste E.
 */
export const BOARD_REACH = 2.5;
/**
 * Einstiegsbereich an Stationen mit Rampe (Talstation der Sessel und Gondeln, Mittelstation der Gondel):
 * Rampe und Podest vor der Wandöffnung (`queueAccessBounds`), um so viel (m) erweitert. Auf E wird der Fahrer über Rampe,
 * Podest und Drehkreuz zur Ladelinie gezogen (`APPROACH_SPEED`) und steigt ein.
 */
export const BOARD_ZONE_MARGIN = 0.5;
/** Tempo (m/s), mit dem der Fahrer von der Rampe durch das Drehkreuz zur Ladeposition gezogen wird. */
export const APPROACH_SPEED = 2.5;
/** Ab dieser Uhrzeit (Sekunden seit Mitternacht, 16:20) meldet das Angebot `closingSoon`. */
export const CLOSING_SOON_FROM = 16 * 3600 + 20 * 60;
/** Ab dieser Uhrzeit (16:25) ist das Einsteigen gesperrt (`open` false, Grund `lastCall`). */
export const BOARDING_LOCK_FROM = 16 * 3600 + 25 * 60;
/** Mindestwartezeit (Anzeigesekunden) bis zum Fahrzeug, in das der Fahrer steigt: Zeit zum Hingehen. Ein längerer Weg von der Rampe verlängert sie (`startRide`). */
export const MIN_BOARD_WAIT = 1.8;
/** Kürzeste Dauer des Hingehens zur Ladeposition (Anzeigesekunden), sonst Weglänge / `APPROACH_SPEED`. */
export const APPROACH_TIME = 0.6;
/** Puffer (Anzeigesekunden) zwischen Ankunft an der Ladeposition und Beginn des Hinsetzens. */
const APPROACH_SLACK = 0.3;
/** So lange vor der Ankunft des Fahrzeugs setzt sich die Figur hinein (Anzeigesekunden). */
export const BOARD_BLEND = 0.6;
/** Gleittempo beim Aussteigen (m/s) und kürzeste Dauer (Anzeigesekunden). */
export const EXIT_GLIDE_SPEED = 4;
export const EXIT_MIN_DURATION = 1.5;
/** Anfangstempo nach dem Aussteigen, bergab (m/s). */
export const EXIT_SPEED = 3;
/** Mittelstation: das Fenster für den Ausstiegswunsch beginnt so viele Sekunden Fahrt vor der Hallenstirn (vorher fest 20 m Seillänge). */
export const MIDDLE_WINDOW_SECONDS = 4;
/**
 * Einsinken des Gesäßes ins Polster (m). Der Ursprung der sitzenden Fahrerfigur (rider-render.ts, `SEATED_HIP_HEIGHT` 0,1 im
 * Entwurfsmaß, Hüfte also 0,10 m über dem Ursprung bei Maßstab 1,03) liegt an der Unterkante des Gesäßes (Hüfthöhe minus
 * Oberschenkelradius); sie sitzt auf der Polsteroberkante `SEAT_CUSHION_HEIGHT` und sinkt dabei `RIDER_SEAT_SINK` ein.
 */
export const RIDER_SEAT_SINK = 0.03;
/** Schrittweite (m) der Gefällemessung für die Blickrichtung bergab und kleinstes Gefälle, ab dem sie gilt. */
const FALL_LINE_STEP = 2;
const FALL_LINE_MIN_SLOPE = 0.02;

// ---------------------------------------------------------------------------------------------------------------------
// Typen
// ---------------------------------------------------------------------------------------------------------------------

export type RideSection = 'main' | 'down';
export type RideStation = 'bottom' | 'middle' | 'top';
export type RidePhase = 'waiting' | 'boarding' | 'riding' | 'exiting' | 'done';
export type RidePose = 'waiting' | 'seated' | 'standing' | 'cabin';
/** Warum (nicht) eingestiegen werden darf. */
export type BoardingReason = 'ok' | 'closed' | 'lastCall';

/** Zeit und Anzeigezeit des Aufrufers. */
export interface BoardingContext {
  /** Spielzeit (`state.time`), nur für Betriebszeiten. */
  readonly time: number;
  /** Anzeigezeit (`display.time`): worauf die Fahrzeuge laufen. */
  readonly displayTime: number;
}

/** Kopie der Werte eines Lifts, die die Fahrt braucht (damit spätere Änderungen am Zustand die laufende Fahrt nicht verbiegen). */
export interface LiftSnapshot {
  readonly id: Id;
  readonly type: LiftType;
  readonly bottom: Vec2;
  readonly middle?: Vec2;
  readonly top: Vec2;
  readonly speed: number;
  readonly capacityPerMinute: number;
}

/** Lage eines Lifts, wie lift-render.ts sie zeichnet (Fahrlinie, Fahrzeug-Aufteilung, Seilstränge). Nur intern gedacht. */
export interface LiftSetup {
  readonly key: string;
  readonly lift: LiftSnapshot;
  readonly terrain: Terrain;
  readonly path: RidePath;
  readonly length: number;
  readonly middleAlong: number | null;
  readonly layout: CarrierLayout;
  /** Richtung der Fahrlinie je Punkt (an Ecken gemittelt, wie `pointDirections` in lift-render.ts). */
  readonly dirs: readonly Vec2[];
  /** Seilstränge: Bergfahrt rechts, Talfahrt links (Punkt der Fahrlinie ± Seilversatz); `y` = Höhe der Fahrlinie. */
  readonly up: readonly Vec3[];
  readonly down: readonly Vec3[];
  /** Seitlicher Versatz des Fahrers im Fahrzeug nach rechts (m): Sessel und Bügel: äußerster rechter Platz, Gondel: Mitte. */
  readonly seatLateral: number;
}

/** Angebot: Der Spieler steht im Einstiegsbereich einer Station. */
export interface BoardingOffer {
  /** Echter Lift. */
  readonly liftId: Id;
  /** Id der Schlange bzw. des Abschnitts im Netz der Gäste: `liftId`, `<id>:middle` (Mittelstation) oder `<id>:down` (Talfahrt). */
  readonly sectionId: Id;
  readonly section: RideSection;
  /** Station, an der eingestiegen wird (`'top'` nur bei der Talfahrt). */
  readonly station: RideStation;
  /** Einsteigen erlaubt: Betriebszeit (8:30 bis 16:25). Sonst `reason` ≠ `'ok'`. */
  readonly open: boolean;
  readonly reason: BoardingReason;
  /** Ab 16:20: Hinweis „Lift schließt gleich“. */
  readonly closingSoon: boolean;
  /** Ladeposition (Weltkoordinaten x, z) und waagerechter Abstand des Spielers dazu (m). */
  readonly spot: Vec2;
  readonly distance: number;
  /** Anzeigesekunden bis das nächste Fahrzeug an der Einstiegslinie ankommt (für die Anzeige „nächster Sessel in …“). */
  readonly nextIn: number;
  readonly setup: LiftSetup;
}

/** Aus- bzw. Absetzpunkt: Der Spieler fährt ab hier selbst (`createRider(env, x, z, heading)`, Anfangsgeschwindigkeit `vx`/`vz`). */
export interface RideExit {
  readonly kind: 'top' | 'middle' | 'bottom' | 'abort';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Blickrichtung (Bergstation mit Rampe: quer zur Wand nach außen, sonst bergab nach dem Gefälle des Geländes, sonst talwärts der Station), Winkel wie die Fahrphysik. */
  readonly heading: number;
  /** Anfangstempo (m/s) in Blickrichtung und seine Anteile. */
  readonly speed: number;
  readonly vx: number;
  readonly vz: number;
}

/** Ein Bild der Fahrt. */
export interface RideFrame {
  /** Ursprung der Fahrerfigur: stehend am Fußpunkt, sitzend am Ursprung der sitzenden Figur (Gesäß auf dem Polster). */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly pose: RidePose;
  readonly phase: RidePhase;
  readonly done: boolean;
  /** Nur bei `done`. */
  readonly exit?: RideExit;
  /** Ausstiegswunsch an der Mittelstation (`requestExit`) ist jetzt möglich. */
  readonly canExitMiddle: boolean;
  /** Zeitraffer ist nur während der Fahrt (`riding`) sinnvoll; sonst Tempo 1. */
  readonly boostAllowed: boolean;
}

/** Weg des Aussteigens: Linienzug in der Welt mit Dauer und Zielpunkt. */
interface ExitRoute {
  readonly kind: 'top' | 'middle' | 'bottom';
  readonly points: readonly Vec3[];
  readonly cumulative: readonly number[];
  readonly length: number;
  readonly duration: number;
  readonly end: RideExit;
}

interface ExitPlan {
  /** Anzeigezeit, zu der das Fahrzeug die Ausstiegslinie erreicht. */
  readonly at: number;
  readonly route: ExitRoute;
}

/** Eine laufende Fahrt. Nur `exitPlan` ändert sich (durch `requestExit`); alles andere steht ab `startRide` fest. */
export interface Ride {
  readonly offer: BoardingOffer;
  readonly setup: LiftSetup;
  readonly section: RideSection;
  readonly station: RideStation;
  /** Fahrzeug (Nummer wie in `carrierPosition`) und sein Umlauf. */
  readonly index: number;
  readonly lap: number;
  readonly startedAt: number;
  readonly from: Vec3;
  /** Weg zur Ladeposition (Linienzug ab `from`, letzter Punkt = `spot`) und seine Dauer (Anzeigesekunden). */
  readonly approach: { readonly points: readonly Vec3[]; readonly cumulative: readonly number[]; readonly length: number; readonly duration: number };
  /** Anzeigezeit, zu der das Fahrzeug die Einstiegslinie erreicht. */
  readonly boardAt: number;
  readonly spot: { readonly x: number; readonly y: number; readonly z: number; readonly heading: number };
  /** Fenster für den Ausstieg an der Mittelstation (Anzeigezeit von … bis …), sonst null. */
  readonly middle: { readonly from: number; readonly at: number } | null;
  exitPlan: ExitPlan;
}

// ---------------------------------------------------------------------------------------------------------------------
// Allgemeine Hilfen
// ---------------------------------------------------------------------------------------------------------------------

const TAU = Math.PI * 2;

function lerpAngle(a: number, b: number, t: number): number {
  const d = ((((b - a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
  return a + d * t;
}

function headingOf(x: number, z: number): number {
  return Math.atan2(z, x);
}

/** Ist der Lifttyp ein Sessellift (Fahrer sitzt)? */
function isChairType(type: LiftType): boolean {
  return type === 'chair4' || type === 'chair6' || type === 'chair8';
}

function snapshotOf(lift: Lift): LiftSnapshot {
  return {
    id: lift.id,
    type: lift.type,
    bottom: { x: lift.bottom.x, z: lift.bottom.z },
    ...(lift.middle ? { middle: { x: lift.middle.x, z: lift.middle.z } } : {}),
    top: { x: lift.top.x, z: lift.top.z },
    speed: lift.speed,
    capacityPerMinute: lift.capacityPerMinute,
  };
}

function setupKey(lift: LiftSnapshot, terrain: Terrain): string {
  const m = lift.middle ? `${lift.middle.x},${lift.middle.z}` : '';
  return `${lift.id}|${lift.type}|${lift.speed}|${lift.capacityPerMinute}|${lift.bottom.x},${lift.bottom.z}|${m}|${lift.top.x},${lift.top.z}|${terrain.revision}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Fahrzeuge: Lage wie in der Darstellung der Lifte
// ---------------------------------------------------------------------------------------------------------------------

function pointDirections(path: RidePath): Vec2[] {
  const dir = (a: Vec3, b: Vec3): Vec2 => unitVec2(b.x - a.x, b.z - a.z);
  return path.points.map((p, i) => {
    const prev = path.points[i - 1];
    const next = path.points[i + 1];
    const a = prev ? dir(prev, p) : null;
    const b = next ? dir(p, next) : null;
    if (a && b) return unitVec2(a.x + b.x, a.z + b.z);
    return a ?? b ?? { x: 0, z: 1 };
  });
}

/** Zwischenspeicher je Gelände und Revision (die Fahrlinie selbst steckt schon im Speicher von `liftRidePath`). */
const setupCache = new WeakMap<Terrain, { revision: number; entries: Map<string, LiftSetup> }>();
const SETUP_CACHE_SIZE = 16;

function liftSetupFor(terrain: Terrain, lift: Lift | LiftSnapshot): LiftSetup {
  const snap: LiftSnapshot = 'usage' in lift ? snapshotOf(lift) : lift;
  const key = setupKey(snap, terrain);
  let cache = setupCache.get(terrain);
  if (!cache || cache.revision !== terrain.revision) {
    cache = { revision: terrain.revision, entries: new Map() };
    setupCache.set(terrain, cache);
  }
  const hit = cache.entries.get(key);
  if (hit) return hit;
  const path = liftRidePath(terrain, snap);
  const { length, middleAlong, layout } = liftCarrierSetup(snap, path);
  const dirs = pointDirections(path);
  const offset = CABLE_OFFSET[snap.type];
  const line = (side: 1 | -1): Vec3[] =>
    path.points.map((p, i) => {
      const right = rightOf(dirs[i] ?? { x: 0, z: 1 });
      return { x: p.x + right.x * offset * side, y: p.y, z: p.z + right.z * offset * side };
    });
  const seats = SEATS_PER_CARRIER[snap.type];
  const setup: LiftSetup = {
    key,
    lift: snap,
    terrain,
    path,
    length,
    middleAlong,
    layout,
    dirs,
    up: line(1),
    down: line(-1),
    seatLateral: snap.type === 'gondola' ? 0 : (playerSeatIndex(snap.type) - (seats - 1) / 2) * SEAT_WIDTH,
  };
  if (cache.entries.size >= SETUP_CACHE_SIZE) {
    const oldest = cache.entries.keys().next().value;
    if (oldest !== undefined) cache.entries.delete(oldest);
  }
  cache.entries.set(key, setup);
  return setup;
}

interface Anchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Fahrtrichtung des Fahrzeugs (Einheitsvektor waagerecht). */
  readonly hx: number;
  readonly hz: number;
}

/** Abschnitt (Index des Anfangspunkts) und Anteil darin für die Strecke `along` ab der Talstation (wie `locate` in lift-render.ts). */
function locate(path: RidePath, along: number): { index: number; t: number } {
  const last = path.points.length - 1;
  let lo = 0;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((path.cumulative[mid] ?? Infinity) <= along) lo = mid;
    else hi = mid - 1;
  }
  const index = Math.min(lo, Math.max(0, last - 1));
  const start = path.cumulative[index] ?? 0;
  const segment = (path.cumulative[index + 1] ?? start) - start;
  return { index, t: segment > 0 ? Math.min(1, Math.max(0, (along - start) / segment)) : 0 };
}

/** Aufhängepunkt des Fahrzeugs `index` zur Anzeigezeit `time` auf dem Seil (wie die gezeichnete Instanz in lift-render.ts, ohne Seilhöhe des Schleppliftes). */
function anchorAt(setup: LiftSetup, time: number, index: number): Anchor {
  const { lift, path, layout, length, dirs } = setup;
  const { along, goingUp, turning } = carrierPosition(time, lift.speed, layout, length, index);
  const last = path.points.length - 1;
  if (turning) {
    const top = turning.end === 'top';
    const c = path.points[top ? last : 0] ?? { x: 0, y: 0, z: 0 };
    const d = dirs[top ? last : 0] ?? { x: 0, z: 1 };
    const phi = turning.t * Math.PI;
    const off = CABLE_OFFSET[lift.type];
    const right = rightOf(d);
    const sign = top ? 1 : -1;
    const lateral = off * Math.cos(phi) * sign;
    const forward = off * Math.sin(phi) * sign;
    return {
      x: c.x + right.x * lateral + d.x * forward,
      y: c.y,
      z: c.z + right.z * lateral + d.z * forward,
      hx: sign * (d.x * Math.cos(phi) - right.x * Math.sin(phi)),
      hz: sign * (d.z * Math.cos(phi) - right.z * Math.sin(phi)),
    };
  }
  const { index: i, t } = locate(path, along);
  const lineSide = goingUp ? setup.up : setup.down;
  const a = lineSide[i];
  const b = lineSide[i + 1] ?? a;
  const dir = dirs[i] ?? { x: 0, z: 1 };
  if (!a || !b) return { x: 0, y: 0, z: 0, hx: dir.x, hz: dir.z };
  const sign = goingUp ? 1 : -1;
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), hx: dir.x * sign, hz: dir.z * sign };
}

/** Ursprung der Fahrerfigur im Fahrzeug (Sessel: Sitzpunkt plus Polster, Gondel: Kabinenboden, Schlepplift: am Boden). */
function seatPoint(setup: LiftSetup, a: Anchor): { x: number; y: number; z: number; heading: number } {
  const len = Math.hypot(a.hx, a.hz) || 1;
  const hx = a.hx / len;
  const hz = a.hz / len;
  const right = rightOf({ x: hx, z: hz });
  const chair = isChairType(setup.lift.type);
  return {
    x: a.x + right.x * setup.seatLateral,
    y: a.y - setup.path.riderOffset + (chair ? SEAT_CUSHION_HEIGHT - RIDER_SEAT_SINK : 0),
    z: a.z + right.z * setup.seatLateral,
    heading: headingOf(hx, hz),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Ankunftszeiten (auf dem virtuellen Umlauf, wie `nextBoarding`)
// ---------------------------------------------------------------------------------------------------------------------

export interface Arrival {
  /** Fahrzeug (wie in `carrierPosition`) und sein Umlauf. */
  readonly index: number;
  readonly lap: number;
  /** Anzeigezeit, zu der es die echte Umlaufstrecke `s` erreicht (nach `displayTime`). */
  readonly at: number;
}

/**
 * Nächstes Fahrzeug, das nach `displayTime` die echte Umlaufstrecke `s` (m, 0 bis `layout.loop`) erreicht. Dieselbe Rechnung und
 * Rundung wie `nextBoarding` (core/carrier-motion.ts), aber für jede Stelle des Umlaufs, auch die Talfahrt (`nextBoarding` klemmt
 * auf die Bergfahrt). Null, wenn der Lift steht.
 */
export function nextArrival(displayTime: number, speed: number, layout: CarrierLayout, s: number): Arrival | null {
  if (!(speed > 0) || !(layout.spacing > 0)) return null;
  const line = virtualFromReal(layout, clamp(s, 0, layout.loop));
  const time = Math.max(0, displayTime);
  const x = (time * speed - line) / layout.spacing;
  let n = Math.floor(x) + 1;
  if (n - x < 1e-9) n++;
  const index = (((-n) % layout.count) + layout.count) % layout.count;
  const lap = Math.round((n + index) / layout.count);
  return { index, lap, at: (line + n * layout.spacing) / speed };
}

/** Anzeigezeit, zu der Fahrzeug `index` auf Umlauf `lap` die echte Umlaufstrecke `s` erreicht. */
export function arrivalTime(layout: CarrierLayout, speed: number, index: number, lap: number, s: number): number {
  const line = virtualFromReal(layout, clamp(s, 0, layout.loop));
  return (line + lap * layout.virtualLoop - index * layout.spacing) / speed;
}

// ---------------------------------------------------------------------------------------------------------------------
// Angebot
// ---------------------------------------------------------------------------------------------------------------------

/** Einstiegsstelle: Station des Rahmens, Lage der Ladeposition in Stationskoordinaten. */
interface Candidate {
  readonly frame: StationKindForFrame;
  readonly station: RideStation;
  readonly section: RideSection;
  readonly side: number;
  readonly along: number;
}
type StationKindForFrame = 'bottom' | 'middle' | 'top';

function candidatesOf(lift: Lift): Candidate[] {
  const type = lift.type;
  const out: Candidate[] = [{ frame: 'bottom', station: 'bottom', section: 'main', side: CABLE_OFFSET[type], along: LOAD_ALONG[type] }];
  if (lift.middle && type === 'gondola') out.push({ frame: 'middle', station: 'middle', section: 'main', side: CABLE_OFFSET[type], along: LOAD_ALONG[type] });
  // Talfahrt: Einstieg an der Bergstation auf dem Talfahrt-Strang (links), spiegelbildlich zur Ausstiegslinie der Bergfahrt.
  if (hasDescent(lift)) out.push({ frame: 'top', station: 'top', section: 'down', side: -CABLE_OFFSET[type], along: -LOAD_ALONG[type] });
  return out;
}

/** Echte Umlaufstrecken der Einstiegs- und Ausstiegslinie einer Fahrt. */
function legLines(setup: LiftSetup, station: RideStation, section: RideSection): { boardS: number; exitS: number } {
  const { length, layout, lift } = setup;
  const load = LOAD_ALONG[lift.type];
  if (section === 'down') return { boardS: length + layout.turn + load, exitS: 2 * length + layout.turn - load };
  const centerAlong = station === 'middle' ? (setup.middleAlong ?? 0) : 0;
  const boardS = Math.min(length, centerAlong + load);
  return { boardS, exitS: Math.min(length, Math.max(boardS + 0.5, length - load)) };
}

function sectionIdOf(liftId: Id, station: RideStation, section: RideSection): Id {
  if (section === 'down') return descentId(liftId);
  return station === 'middle' ? middleSectionId(liftId) : liftId;
}

/**
 * Einstiegsangebot an der Position `pos` des Spielers (x, z): Steht er auf Rampe oder Podest einer Talstation (bei der Gondel mit
 * Mittelstation auch dort; `queueAccessBounds` plus `BOARD_ZONE_MARGIN`) bzw. ohne Rampe (Schlepplift, Talfahrt an der
 * Bergstation) höchstens `BOARD_REACH` von der Ladeposition, kommt das Angebot der nächstgelegenen Ladeposition zurück, sonst null.
 * Kein Angebot bei stehendem Lift. `open` false außerhalb 8:30 bis 16:25 (Spielzeit `ctx.time`), `closingSoon` ab 16:20.
 * Liest nur; die Berechnung der Lage (Fahrlinie, Fahrzeuge) geschieht erst bei einem Treffer und ist zwischengespeichert.
 */
export function findBoardingOffer(state: GameState, terrain: Terrain, pos: Vec2, ctx: BoardingContext): BoardingOffer | null {
  let best: { lift: Lift; cand: Candidate; spot: Vec2; distance: number } | null = null;
  for (const lift of state.lifts) {
    if (!(lift.speed > 0) || !(lift.capacityPerMinute > 0)) continue;
    for (const cand of candidatesOf(lift)) {
      const frame = stationFrame(lift, cand.frame);
      const spot = toWorld(frame, cand.side, cand.along);
      const distance = Math.hypot(pos.x - spot.x, pos.z - spot.z);
      const zone = cand.section === 'main' && cand.frame !== 'top' ? queueAccessBounds(lift.type, cand.frame, BOARD_ZONE_MARGIN) : null;
      if (zone) {
        // Mit Rampe: nur auf Rampe und Podest (Stationskoordinaten, nie gespiegelt).
        const dx = pos.x - frame.center.x;
        const dz = pos.z - frame.center.z;
        const side = dx * frame.right.x + dz * frame.right.z;
        const along = dx * frame.dir.x + dz * frame.dir.z;
        if (side < zone.side0 || side > zone.side1 || along < zone.along0 || along > zone.along1) continue;
      } else if (distance > BOARD_REACH) continue;
      if (!best || distance < best.distance) best = { lift, cand, spot, distance };
    }
  }
  if (!best) return null;
  const { lift, cand, spot, distance } = best;
  const setup = liftSetupFor(terrain, lift);
  const { boardS } = legLines(setup, cand.station, cand.section);
  const next = nextArrival(ctx.displayTime, lift.speed, setup.layout, boardS);
  if (!next) return null;
  const open = isOpen(ctx.time);
  const s = secondsOfDay(ctx.time);
  const locked = !open || s >= BOARDING_LOCK_FROM;
  return {
    liftId: lift.id,
    sectionId: sectionIdOf(lift.id, cand.station, cand.section),
    section: cand.section,
    station: cand.station,
    open: !locked,
    reason: !open ? 'closed' : locked ? 'lastCall' : 'ok',
    closingSoon: open && s >= CLOSING_SOON_FROM,
    spot,
    distance,
    nextIn: Math.max(0, next.at - ctx.displayTime),
    setup,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Ausstieg: Wege
// ---------------------------------------------------------------------------------------------------------------------

/** Blickrichtung bergab bei (x, z): Falllinie des Geländes, bei flachem Gelände `fallback` (waagerechter Vektor). */
function downhillHeading(terrain: Terrain, x: number, z: number, fallback: Vec2): number {
  const e = FALL_LINE_STEP;
  const gx = (terrain.heightAt(x + e, z) - terrain.heightAt(x - e, z)) / (2 * e);
  const gz = (terrain.heightAt(x, z + e) - terrain.heightAt(x, z - e)) / (2 * e);
  if (Math.hypot(gx, gz) < FALL_LINE_MIN_SLOPE) return headingOf(fallback.x, fallback.z);
  return headingOf(-gx, -gz);
}

/** Punkt der Stationskoordinaten (Seite, Länge, Anteil der Höhe: 1 = Deck, 0 = Boden) in der Welt. */
interface StationPoint {
  readonly side: number;
  readonly along: number;
  readonly rise: number;
}

/** Auslauf (m) hinter dem Treppenfuß beim Aussteigen an Mittel- und Talstation: der fertige Absetzpunkt liegt so weit vom Fuß entfernt. */
const EXIT_STAIR_RUNOUT = 1.5;

/** Wegpunkte (nach dem Fahrzeug) des Aussteigens in Stationskoordinaten. */
function exitTail(type: LiftType, kind: 'top' | 'middle' | 'bottom', frameKind: StationKindForFrame): StationPoint[] {
  if (kind === 'top') {
    const ramp = exitRampLayout(type);
    const lane = exitLaneAlong(type, 0);
    if (!ramp.hasRamp) return [{ side: CABLE_OFFSET[type] + EXIT_DRAG_GLIDE, along: lane, rise: 0 }];
    const half = STATION_SPECS[type].width / 2;
    // Quer zur Wand geradeaus (kein Abbiegen): durch die Öffnung über das Podest und die Schneerampe (kein
    // Hindernis) bis zum Fuß, auf Schneehöhe; `along` bleibt auf der Spur, der Fahrer fährt dort in Richtung +side los.
    return [
      { side: half - EXIT_WALL_INSET, along: lane, rise: 1 },
      { side: ramp.rampTopSide, along: lane, rise: 1 },
      { side: ramp.side1, along: lane, rise: 0 },
    ];
  }
  // Mittelstation und Talstation (Talfahrt): die Treppe der Anstell-Zone rückwärts, von der Wartelinie auf dem Deck bis zum Treppenfuß.
  const path = queueZonePath(type, frameKind === 'middle' ? 'middle' : 'bottom');
  const stair = path.sections.find((section) => section.kind === 'stair');
  const first = stair ? path.cumulative.findIndex((c) => c >= stair.from - 1e-9) : path.points.length - 1;
  const tail = path.points.slice(Math.max(0, first)).map((p) => ({ side: p.side, along: p.along, rise: p.rise })).reverse();
  // Der Treppenfuß liegt genau an der Kante des ersten Laufs (Hindernis): der Fahrer läuft noch `EXIT_STAIR_RUNOUT` Meter den
  // Gehweg entlang (bergab, zum vorigen Wegpunkt hin) und steht dort frei.
  const footPoint = path.points[first];
  const before = stair ? path.points[first - 1] : undefined;
  if (footPoint && before) {
    const gap = Math.hypot(before.side - footPoint.side, before.along - footPoint.along);
    const t = gap > 1e-9 ? Math.min(1, EXIT_STAIR_RUNOUT / gap) : 0;
    tail.push({ side: footPoint.side + (before.side - footPoint.side) * t, along: footPoint.along + (before.along - footPoint.along) * t, rise: 0 });
  }
  return tail;
}

/** Baut den Ausstiegsweg ab `start` (Ursprung der sitzenden Figur im Fahrzeug) zur Station `frameKind`. */
function buildExitRoute(setup: LiftSetup, kind: 'top' | 'middle' | 'bottom', start: Vec3): ExitRoute {
  const { lift, terrain } = setup;
  const frameKind: StationKindForFrame = kind;
  const frame: StationFrame = stationFrame(lift, frameKind);
  const tail = exitTail(lift.type, kind, frameKind);
  const world = tail.map((p) => ({ ...toWorld(frame, p.side, p.along), rise: p.rise }));
  const foot = world[world.length - 1] ?? { x: start.x, z: start.z, rise: 0 };
  const footY = terrain.heightAt(foot.x, foot.z);
  const deckY = terrain.heightAt(frame.center.x, frame.center.z) + stationFloorHeight(lift.type);
  const points: Vec3[] = [start];
  for (const p of world) points.push({ x: p.x, y: p.rise <= 0 ? terrain.heightAt(p.x, p.z) : footY + (deckY - footY) * p.rise, z: p.z });
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Vec3;
    const b = points[i] as Vec3;
    cumulative.push((cumulative[i - 1] ?? 0) + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const length = cumulative[cumulative.length - 1] ?? 0;
  const end = points[points.length - 1] as Vec3;
  // Bergstation mit Rampe: geradeaus weiter quer zur Wand nach außen (Richtung +side, wie die Rampe), sonst bergab.
  const straightOut = kind === 'top' && exitRampLayout(lift.type).hasRamp;
  const heading = straightOut ? headingOf(frame.right.x, frame.right.z) : downhillHeading(terrain, end.x, end.z, { x: -frame.dir.x, z: -frame.dir.z });
  return {
    kind,
    points,
    cumulative,
    length,
    duration: Math.max(EXIT_MIN_DURATION, length / EXIT_GLIDE_SPEED),
    end: {
      kind,
      x: end.x,
      y: terrain.heightAt(end.x, end.z),
      z: end.z,
      heading,
      speed: EXIT_SPEED,
      vx: Math.cos(heading) * EXIT_SPEED,
      vz: Math.sin(heading) * EXIT_SPEED,
    },
  };
}

/** Punkt eines Linienzugs bei der Strecke `d` (m, geklemmt) mit der Laufrichtung des Teilstücks (null bei Teilstücken ohne Länge). */
function polylineAt(points: readonly Vec3[], cumulative: readonly number[], d: number): { x: number; y: number; z: number; heading: number | null } {
  const last = points.length - 1;
  const total = cumulative[last] ?? 0;
  const dist = clamp(d, 0, total);
  let i = 0;
  while (i < last - 1 && (cumulative[i + 1] ?? Infinity) <= dist) i++;
  const a = points[i] as Vec3;
  const b = points[Math.min(last, i + 1)] as Vec3;
  const seg = (cumulative[i + 1] ?? 0) - (cumulative[i] ?? 0);
  const t = seg > 1e-9 ? clamp01((dist - (cumulative[i] ?? 0)) / seg) : 1;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), heading: Math.hypot(dx, dz) > 1e-9 ? headingOf(dx, dz) : null };
}

/** Punkt des Weges bei der Strecke `d` (m, geklemmt) mit der Laufrichtung des Teilstücks. */
function routeAt(route: ExitRoute, d: number): { x: number; y: number; z: number; heading: number } {
  const { points, cumulative } = route;
  const dist = clamp(d, 0, route.length);
  const last = points.length - 1;
  let i = 0;
  while (i < last - 1 && (cumulative[i + 1] ?? Infinity) <= dist) i++;
  const a = points[i] as Vec3;
  const b = points[Math.min(last, i + 1)] as Vec3;
  const seg = (cumulative[i + 1] ?? 0) - (cumulative[i] ?? 0);
  const t = seg > 1e-9 ? clamp01((dist - (cumulative[i] ?? 0)) / seg) : 1;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), heading: Math.hypot(dx, dz) > 1e-9 ? headingOf(dx, dz) : route.end.heading };
}

// ---------------------------------------------------------------------------------------------------------------------
// Fahrt
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Weg zur Ladeposition `spot` ab `start`. An Stationen mit Rampe (Bergfahrt ab Tal- bzw. Mittelstation) wird der Fahrer über die
 * Rampe hinauf, über das Podest und durch das Drehkreuz zur Wartelinie gezogen (Punkte des Weges der Wartenden, `queueZonePath`,
 * soweit sie noch vor ihm liegen), dann zur Ladeposition; sonst geradewegs. Höhen wie Modell und Gäste (`queueStairHeight`).
 */
function approachRoute(setup: LiftSetup, offer: BoardingOffer, start: Vec3, spot: Vec3, deckY: number): Ride['approach'] {
  const { lift, terrain } = setup;
  const points: Vec3[] = [start];
  const layout = offer.section === 'main' ? queueZoneLayout(lift.type, offer.station === 'middle' ? 'middle' : 'bottom') : null;
  if (layout && layout.hasStair) {
    const frame = stationFrame(lift, offer.station);
    const dx = start.x - frame.center.x;
    const dz = start.z - frame.center.z;
    const side = dx * frame.right.x + dz * frame.right.z;
    const foot = queueStairFoot(layout);
    const footAt = toWorld(frame, foot.side, foot.along);
    const footY = terrain.heightAt(footAt.x, footAt.z);
    const path = queueZonePath(lift.type, layout.which);
    const stair = path.sections.find((section) => section.kind === 'stair');
    for (let i = 0; i < path.points.length; i++) {
      const p = path.points[i];
      if (!p || (stair && (path.cumulative[i] ?? 0) < stair.to - 1e-9) || p.side >= side - 0.1) continue;
      const w = toWorld(frame, p.side, p.along);
      points.push({ x: w.x, y: queueStairHeight(p.rise, footY, deckY), z: w.z });
    }
  }
  points.push(spot);
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Vec3;
    const b = points[i] as Vec3;
    cumulative.push((cumulative[i - 1] ?? 0) + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const length = cumulative[cumulative.length - 1] ?? 0;
  return { points, cumulative, length, duration: Math.max(APPROACH_TIME, length / APPROACH_SPEED) };
}

/**
 * Beginnt eine Fahrt: Der Fahrer steigt ohne Schlange in das erste Fahrzeug, das nach `MIN_BOARD_WAIT` Sekunden die Einstiegslinie
 * erreicht. `from` ist seine Position (Standard: die Ladeposition), `displayTime` die aktuelle Anzeigezeit. Null, wenn nicht
 * eingestiegen werden darf (`offer.open` false) oder der Lift steht. Alle Ereigniszeiten stehen danach fest.
 */
export function startRide(offer: BoardingOffer, displayTime: number, from?: { x: number; z: number; y?: number }): Ride | null {
  if (!offer.open) return null;
  const setup = offer.setup;
  const { lift, layout, terrain } = setup;
  const { section, station } = offer;
  const { boardS, exitS } = legLines(setup, station, section);
  // Die Einstiegslinie liegt für jedes Fahrzeug an derselben Stelle: Sitzpunkt und Weg dorthin aus dem ersten möglichen Fahrzeug.
  const first = nextArrival(displayTime + MIN_BOARD_WAIT, lift.speed, layout, boardS);
  if (!first) return null;
  const frameKind: StationKindForFrame = station;
  const boardFrame = stationFrame(lift, frameKind);
  const firstSeat = seatPoint(setup, anchorAt(setup, first.at, first.index));
  // Sessel: Die Figur wartet auf dem Deck; Gondel und Bügel: am Boden der Kabine bzw. auf dem Gelände (= Sitzpunkt, ohne Polster).
  const deckY = terrain.heightAt(boardFrame.center.x, boardFrame.center.z) + stationFloorHeight(lift.type);
  const spotY = isChairType(lift.type) ? deckY : firstSeat.y;
  const start: Vec3 = { x: from?.x ?? offer.spot.x, y: from?.y ?? terrain.heightAt(from?.x ?? offer.spot.x, from?.z ?? offer.spot.z), z: from?.z ?? offer.spot.z };
  const approach = approachRoute(setup, offer, start, { x: firstSeat.x, y: spotY, z: firstSeat.z }, deckY);
  // Längerer Weg (von der Rampe durch das Drehkreuz): ein späteres Fahrzeug, damit die Figur vor dem Hinsetzen ankommt.
  const lead = Math.max(MIN_BOARD_WAIT, approach.duration + BOARD_BLEND + APPROACH_SLACK);
  const next = lead > MIN_BOARD_WAIT ? nextArrival(displayTime + lead, lift.speed, layout, boardS) : first;
  if (!next) return null;
  const { index, lap } = next;
  const boardAt = next.at;
  const exitAt = arrivalTime(layout, lift.speed, index, lap, exitS);
  if (!(exitAt > boardAt)) return null;
  const seat = seatPoint(setup, anchorAt(setup, boardAt, index));

  const exitKind = section === 'down' ? 'bottom' : 'top';
  const exitSeat = seatPoint(setup, anchorAt(setup, exitAt, index));
  const exitPlan: ExitPlan = { at: exitAt, route: buildExitRoute(setup, exitKind, { x: exitSeat.x, y: exitSeat.y, z: exitSeat.z }) };

  // Fenster für den Ausstiegswunsch an der Mittelstation: nur Gondel-Bergfahrt ab der Talstation.
  let middle: Ride['middle'] = null;
  if (section === 'main' && station === 'bottom' && setup.middleAlong !== null && lift.type === 'gondola') {
    const half = STATION_LENGTH[lift.type] / 2;
    const midExitS = setup.middleAlong - LOAD_ALONG[lift.type];
    if (midExitS > boardS + 1 && midExitS < exitS) {
      const fromS = Math.max(boardS + 0.5, setup.middleAlong - half - lift.speed * MIDDLE_WINDOW_SECONDS);
      middle = { from: arrivalTime(layout, lift.speed, index, lap, Math.min(fromS, midExitS - 0.1)), at: arrivalTime(layout, lift.speed, index, lap, midExitS) };
    }
  }

  return {
    offer,
    setup,
    section,
    station,
    index,
    lap,
    startedAt: displayTime,
    from: start,
    approach,
    boardAt,
    spot: { x: seat.x, y: spotY, z: seat.z, heading: seat.heading },
    middle,
    exitPlan,
  };
}

/**
 * Ausstiegswunsch an der Mittelstation einer Gondel (Taste E während der Fahrt): gilt, solange das Fenster offen ist
 * (`RideFrame.canExitMiddle`). Danach steigt der Fahrer an der Mittelstation aus statt an der Bergstation. Gibt zurück, ob der
 * Wunsch angenommen wurde.
 */
export function requestExit(ride: Ride, displayTime: number): boolean {
  const mid = ride.middle;
  if (!mid || ride.exitPlan.route.kind === 'middle') return false;
  if (displayTime < Math.max(ride.boardAt, mid.from) || displayTime >= mid.at) return false;
  const seat = seatPoint(ride.setup, anchorAt(ride.setup, mid.at, ride.index));
  ride.exitPlan = { at: mid.at, route: buildExitRoute(ride.setup, 'middle', { x: seat.x, y: seat.y, z: seat.z }) };
  return true;
}

/** Passt die Fahrt noch zum Zustand? Falsch, wenn der Lift abgerissen, umgebaut oder ausgebaut wurde oder sich das Gelände änderte. */
export function isRideValid(ride: Ride, state: GameState, terrain: Terrain): boolean {
  const lift = state.lifts.find((l) => l.id === ride.setup.lift.id);
  if (!lift) return false;
  if (ride.section === 'down' && !hasDescent(lift)) return false;
  return setupKey(snapshotOf(lift), terrain) === ride.setup.key;
}

/** Bricht die Fahrt ab (z. B. weil der Lift abgerissen wurde): Absetzpunkt an der aktuellen Stelle auf dem Boden, Tempo 0. */
export function abortRide(ride: Ride, displayTime: number): RideExit {
  const frame = stepRide(ride, displayTime);
  const y = ride.setup.terrain.heightAt(frame.x, frame.z);
  return { kind: 'abort', x: frame.x, y, z: frame.z, heading: frame.heading, speed: 0, vx: 0, vz: 0 };
}

/**
 * Lage der Figur zur Anzeigezeit `displayTime`: reine Funktion von Fahrt und Zeit (keine Abtastung, kein `dt`), deshalb bei
 * Zeitraffer und ausgelassenen Bildern genau auf dem gezeichneten Fahrzeug. Nach dem Aussteigen (`done`) bleibt der Rahmen gleich.
 */
export function stepRide(ride: Ride, displayTime: number): RideFrame {
  const t = Math.max(displayTime, ride.startedAt);
  const setup = ride.setup;
  const type = setup.lift.type;
  const plan = ride.exitPlan;
  const mid = ride.middle;
  const canExitMiddle = mid !== null && plan.route.kind !== 'middle' && t >= Math.max(ride.boardAt, mid.from) && t < mid.at;
  const ridingPose: RidePose = type === 'gondola' ? 'cabin' : isChairType(type) ? 'seated' : 'standing';

  if (t >= plan.at + plan.route.duration) {
    const end = plan.route.end;
    return { x: end.x, y: end.y, z: end.z, heading: end.heading, pose: 'standing', phase: 'done', done: true, exit: end, canExitMiddle: false, boostAllowed: false };
  }

  if (t >= plan.at) {
    const route = plan.route;
    const f = (t - plan.at) / route.duration;
    const p = routeAt(route, f * route.length);
    // Gleiten: bewegt sich in Laufrichtung; auf den letzten 25 % dreht die Figur bergab (Blickrichtung des Absetzpunkts).
    const heading = lerpAngle(p.heading, route.end.heading, smoothstep(0.75, 1, f));
    return { x: p.x, y: p.y, z: p.z, heading, pose: 'standing', phase: 'exiting', done: false, canExitMiddle: false, boostAllowed: false };
  }

  if (t >= ride.boardAt) {
    const seat = seatPoint(setup, anchorAt(setup, t, ride.index));
    return { x: seat.x, y: seat.y, z: seat.z, heading: seat.heading, pose: ridingPose, phase: 'riding', done: false, canExitMiddle, boostAllowed: true };
  }

  const spot = ride.spot;
  if (t >= ride.boardAt - BOARD_BLEND) {
    // Hineinsetzen: von der Ladeposition zum Platz im herankommenden Fahrzeug (bei der Ankunft deckungsgleich).
    const s = smoothstep(0, 1, (t - (ride.boardAt - BOARD_BLEND)) / BOARD_BLEND);
    const seat = seatPoint(setup, anchorAt(setup, t, ride.index));
    return {
      x: lerp(spot.x, seat.x, s),
      y: lerp(spot.y, seat.y, s),
      z: lerp(spot.z, seat.z, s),
      heading: spot.heading,
      pose: s >= 0.5 ? ridingPose : 'waiting',
      phase: 'boarding',
      done: false,
      canExitMiddle: false,
      boostAllowed: false,
    };
  }

  // Warten: erst hingehen bzw. von der Rampe durch das Drehkreuz gezogen werden (weich), dann an der Ladeposition stehen, Blick in
  // Fahrtrichtung. Der letzte Punkt des Weges ist der Sitzpunkt des ersten möglichen Fahrzeugs; er weicht vom gewählten nicht ab.
  const approach = ride.approach;
  const f = smoothstep(0, 1, (t - ride.startedAt) / approach.duration);
  const p = polylineAt(approach.points, approach.cumulative, f * approach.length);
  const done = f >= 1;
  const walkHeading = p.heading ?? spot.heading;
  return {
    x: done ? spot.x : p.x,
    y: done ? spot.y : p.y,
    z: done ? spot.z : p.z,
    heading: lerpAngle(walkHeading, spot.heading, smoothstep(0.8, 1, f)),
    pose: 'waiting',
    phase: 'waiting',
    done: false,
    canExitMiddle: false,
    boostAllowed: false,
  };
}
