// Pistenausstattung im Fahrmodus (Plan plan-update-ipad.md): reine Platzierungsregeln aus dem vorhandenen
// Zustand (Pisten, Lifte), ohne Three.js und DOM, kein Zustandsfeld. Die Darstellung (`piste-gear-render.ts`) und die Hindernisse des
// Fahrmodus (`rider/obstacle-source-render.ts`) lesen dieselbe Liste, damit Bild und Kollision zusammenpassen.
//
// Was es gibt:
// - Markierungsstangen in Pistenfarbe an beiden Rändern, alle `POLE_SPACING` m, die beiden Ränder um eine halbe Teilung versetzt.
// - Ein Schild am Pistenanfang (rechts der Fahrtrichtung, dem Ankommenden zugewandt).
// - Ein Wegweiser an jeder Bergstation mit einem Brett je Piste, die dort beginnt (Pfeil zur Pistenseite).
// - Polster an Liftstützen, die höchstens `PAD_PISTE_DISTANCE` m neben einer Piste stehen.
// - Rote Fangnetze außen an steilen Kurven (höchstens `NET_MAX_PER_PISTE` je Piste).
// Hindernisse sind Schilder, Wegweiser und Netze (`gearSolids`); Stangen biegen sich (keine Kollision), Polster liegen innerhalb
// des vorhandenen Stützenfundaments.
import { CONNECTION_RADIUS } from '../core/connect';
import { distance, leftOf, pointAlongPolyline, polylineLength, rightOf, unitVec2 } from '../core/geometry';
import { EXIT_DRAG_GLIDE, exitRampLayout } from '../core/exit-ramp';
import { pisteName } from '../core/names';
import { PISTE_COLORS } from '../core/piste-colors';
import { closestPointOnPolyline } from '../core/polyline';
import { pylonFoundationWidth } from '../core/pylon-dims';
import { pylonSpotsFor } from '../core/pylon-spots';
import { stationFrame, toWorld } from '../core/station-frame';
import { STATION_SPECS } from '../core/station-specs';
import type { GameState, Id, Lift, Piste, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';

/** Der Teil des Spielzustands, aus dem die Ausstattung entsteht. */
export type GearState = Pick<GameState, 'pistes' | 'lifts'>;

// ---------------------------------------------------------------------------------------------------------------------
// Maße und Regeln (Meter)

/** Abstand der Stangen je Rand; die beiden Ränder sind um die Hälfte versetzt. */
export const POLE_SPACING = 40;
/** Die Stangen stehen so weit (m) neben dem Pistenrand. */
export const POLE_OUTSET = 0.5;
/** Höhe der Stangen über dem Schnee (m). */
export const POLE_HEIGHT = 2;
/** Die erste Stange liegt so weit (m) hinter dem Pistenanfang, die letzte so weit vor dem Ende. */
export const POLE_START_MARGIN = 14;
export const POLE_END_MARGIN = 8;
/** Obergrenze aller Stangen (bei sehr vielen Pisten wird die Teilung gestreckt). */
export const MAX_POLES = 4000;

/** Pistenschild: Brettbreite und -höhe, Höhe der Unterkante, Pfostenhöhe, Abstand der Mitte vom Pistenrand. */
export const SIGN_WIDTH = 2;
export const SIGN_HEIGHT = 0.5;
export const SIGN_BOTTOM = 1.9;
export const SIGN_POST_HEIGHT = 2.5;
export const SIGN_OUTSET = 1.6;
/** Das Schild steht so weit (m) hinter dem Pistenanfang. */
export const SIGN_ALONG = 4;

/** Wegweiser: Brettbreite und -höhe, Abstand der Bretter, Mastoberkante, höchstens so viele Bretter. */
export const DIRECTION_WIDTH = 1.7;
export const DIRECTION_HEIGHT = 0.42;
export const DIRECTION_GAP = 0.05;
export const DIRECTION_TOP = 2.9;
export const DIRECTION_MAX_BOARDS = 4;
/** Der Mast steht am linken Ende der Bretter (vom Betrachter aus), die Brettmitte liegt so weit (m) seitlich von ihm. */
export const DIRECTION_BOARD_OFFSET = DIRECTION_WIDTH / 2 + 0.1;
/** Der Wegweiser steht so weit (m) hinter dem Rampenfuß und so weit (m) bergauf neben der Ausstiegslinie. */
export const DIRECTION_SIDE_EXTRA = 3;
export const DIRECTION_ALONG = 5.5;

/** Polster: Stützen bis so weit (m) vom Pistenrand, Überstand über das Fundament (m je Seite), Höhe (m). */
export const PAD_PISTE_DISTANCE = 15;
export const PAD_EXTRA = 0.15;
export const PAD_HEIGHT = 2;

/** Fangnetz: Länge je Feld, Felder je Netz, Höhe, Abstand zum Pistenrand, Mindestkurve (rad), Mindestgefälle, Anzahl je Piste. */
export const NET_PANEL_LENGTH = 6;
export const NET_PANELS = 5;
export const NET_HEIGHT = 1.5;
export const NET_OUTSET = 1.8;
export const NET_MIN_TURN = 0.26;
export const NET_MIN_GRADE = 0.25;
export const NET_MAX_PER_PISTE = 2;
/** Zwei Netze einer Piste liegen mindestens so weit (m) auseinander; sie beginnen nicht in der Nähe von Anfang und Ende. */
export const NET_MIN_SPACING = 120;
export const NET_END_MARGIN = 30;
/** Dicke der Kollisionsform von Schild, Wegweiser und Netz (halbe Tiefe, m). */
export const SOLID_HALF_DEPTH = 0.12;

/** Rund um die Stationen bleibt es frei: Rand (m) um die Halle und Länge (m) der Zone seitlich für Rampe und Ausfahrt. */
const STATION_MARGIN = 2;
const STATION_RAMP_ZONE = 6;
/** Mindestabstand der Ausstattung zur Mittellinie einer fremden Piste über deren halbe Breite hinaus (m). */
const PISTE_SLACK = 1;

// ---------------------------------------------------------------------------------------------------------------------
// Ergebnis

export interface MarkerPole {
  readonly x: number;
  readonly z: number;
  /** Pistenfarbe (Hex). */
  readonly color: number;
}

export interface PisteSign {
  readonly pisteId: Id;
  readonly label: string;
  readonly color: number;
  readonly x: number;
  readonly z: number;
  /** Einheitsvektor, in den die Schauseite zeigt (bergauf). */
  readonly nx: number;
  readonly nz: number;
}

export interface DirectionBoard {
  readonly pisteId: Id;
  readonly label: string;
  readonly color: number;
  /** Zur Seite der Piste, gesehen von der Ausstiegsrichtung. */
  readonly arrow: 'left' | 'right';
}

export interface DirectionSign {
  readonly liftId: Id;
  readonly x: number;
  readonly z: number;
  readonly nx: number;
  readonly nz: number;
  readonly boards: readonly DirectionBoard[];
}

export interface PylonPad {
  readonly liftId: Id;
  readonly x: number;
  readonly z: number;
  /** Seilrichtung (Einheitsvektor): Achse des quadratischen Polsters, wie das Fundament. */
  readonly dirX: number;
  readonly dirZ: number;
  /** Kantenlänge des Polsters. */
  readonly width: number;
}

/** Ein Netzfeld zwischen zwei Pfosten (Fußpunkte in der Karten-Ebene). */
export interface NetPanel {
  readonly pisteId: Id;
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

export interface PisteGear {
  readonly poles: readonly MarkerPole[];
  readonly signs: readonly PisteSign[];
  readonly directions: readonly DirectionSign[];
  readonly pads: readonly PylonPad[];
  readonly nets: readonly NetPanel[];
}

/** Kollisionsform (gedrehtes Rechteck, dieselben Felder wie `rider/obstacles.ts` `RectObstacle`). */
export interface GearSolid {
  readonly kind: 'rect';
  readonly x: number;
  readonly z: number;
  readonly ux: number;
  readonly uz: number;
  readonly hu: number;
  readonly hv: number;
  readonly tag: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// Hilfen

/** Punkt bei Strecke `s` auf der Mittellinie, versetzt um `offset` m nach links (negativ: rechts), mit Fahrtrichtung. */
function offsetPoint(points: readonly Vec2[], s: number, offset: number): { x: number; z: number; dx: number; dz: number } {
  const { point, direction } = pointAlongPolyline(points, s);
  const left = leftOf(direction);
  return { x: point.x + left.x * offset, z: point.z + left.z * offset, dx: direction.x, dz: direction.z };
}

/** Liegt (x, z) im Körper einer anderen Piste (halbe Breite plus `PISTE_SLACK`)? */
function insideOtherPiste(pistes: readonly Piste[], own: Id, x: number, z: number): boolean {
  for (const other of pistes) {
    if (other.id === own || other.points.length < 2) continue;
    const hit = closestPointOnPolyline(other.points, { x, z });
    if (hit && hit.distance < other.width / 2 + PISTE_SLACK) return true;
  }
  return false;
}

/** Liegt (x, z) in der Freihaltezone einer Station (Halle mit Rand, auf der rechten Seite zusätzlich Rampe und Ausfahrt)? */
function inStationZone(lifts: readonly Lift[], x: number, z: number, ignoreLift?: Id): boolean {
  for (const lift of lifts) {
    if (lift.id === ignoreLift) continue;
    const spec = STATION_SPECS[lift.type];
    const stations: ('bottom' | 'middle' | 'top')[] = lift.middle ? ['bottom', 'middle', 'top'] : ['bottom', 'top'];
    for (const which of stations) {
      const frame = stationFrame(lift, which);
      const dx = x - frame.center.x;
      const dz = z - frame.center.z;
      const along = dx * frame.dir.x + dz * frame.dir.z;
      const side = dx * frame.right.x + dz * frame.right.z;
      const reach = spec.length / 2 + STATION_MARGIN;
      const half = spec.width / 2 + STATION_MARGIN;
      if (Math.abs(along) <= reach && side >= -half && side <= half + STATION_RAMP_ZONE + exitRampLayout(lift.type).side1 - spec.width / 2) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------------------------
// Stangen

function polesOf(state: GearState, stride: number): MarkerPole[] {
  const poles: MarkerPole[] = [];
  for (const piste of state.pistes) {
    if (piste.points.length < 2) continue;
    const length = polylineLength(piste.points);
    const color = PISTE_COLORS[piste.difficulty];
    const spacing = POLE_SPACING * stride;
    const out = piste.width / 2 + POLE_OUTSET;
    // Linker Rand bei 0, 1, 2 … Teilungen, rechter Rand um eine halbe Teilung versetzt.
    for (const [side, first] of [[1, POLE_START_MARGIN], [-1, POLE_START_MARGIN + spacing / 2]] as const) {
      for (let s = first; s <= length - POLE_END_MARGIN; s += spacing) {
        const p = offsetPoint(piste.points, s, side * out);
        if (insideOtherPiste(state.pistes, piste.id, p.x, p.z)) continue;
        if (inStationZone(state.lifts, p.x, p.z)) continue;
        poles.push({ x: p.x, z: p.z, color });
      }
    }
  }
  return poles;
}

// ---------------------------------------------------------------------------------------------------------------------
// Schilder und Wegweiser

function signsOf(state: GearState): PisteSign[] {
  const signs: PisteSign[] = [];
  for (const piste of state.pistes) {
    if (piste.points.length < 2) continue;
    const label = pisteName(piste);
    const color = PISTE_COLORS[piste.difficulty];
    const out = piste.width / 2 + SIGN_OUTSET;
    // Erst rechts der Fahrtrichtung, dann links; geht es nicht, ein Stück weiter unten.
    let placed: PisteSign | null = null;
    for (let step = 0; step < 4 && !placed; step++) {
      for (const side of [-1, 1]) {
        const p = offsetPoint(piste.points, SIGN_ALONG + step * 6, side * out);
        if (insideOtherPiste(state.pistes, piste.id, p.x, p.z) || inStationZone(state.lifts, p.x, p.z)) continue;
        placed = { pisteId: piste.id, label, color, x: p.x, z: p.z, nx: -p.dx, nz: -p.dz };
        break;
      }
    }
    if (placed) signs.push(placed);
  }
  return signs;
}

function directionsOf(state: GearState): DirectionSign[] {
  const signs: DirectionSign[] = [];
  for (const lift of state.lifts) {
    const starting = state.pistes.filter((piste) => piste.points.length >= 2 && distance(lift.top, piste.points[0] as Vec2) <= CONNECTION_RADIUS);
    if (starting.length === 0) continue;
    const frame = stationFrame(lift, 'top');
    const layout = exitRampLayout(lift.type);
    const half = STATION_SPECS[lift.type].width / 2;
    // Wer aussteigt, fährt nach rechts hinaus: der Wegweiser steht neben dieser Bahn, die Schauseite zur Station.
    const baseSide = (layout.hasRamp ? layout.side1 : half + EXIT_DRAG_GLIDE) + DIRECTION_SIDE_EXTRA;
    let spot: Vec2 | null = null;
    for (let step = 0; step < 4 && !spot; step++) {
      const candidate = toWorld(frame, baseSide + step * 3, layout.gateAlong + DIRECTION_ALONG);
      const blocked = state.pistes.some((piste) => {
        const hit = closestPointOnPolyline(piste.points, candidate);
        return hit !== null && hit.distance < piste.width / 2 + PISTE_SLACK;
      });
      if (!blocked && !inStationZone(state.lifts, candidate.x, candidate.z, lift.id)) spot = candidate;
    }
    if (!spot) continue;
    const heading = frame.right;
    const riderRight = rightOf(heading);
    const boards: DirectionBoard[] = starting.slice(0, DIRECTION_MAX_BOARDS).map((piste) => {
      const start = piste.points[0] as Vec2;
      const side = (start.x - spot.x) * riderRight.x + (start.z - spot.z) * riderRight.z;
      return { pisteId: piste.id, label: pisteName(piste), color: PISTE_COLORS[piste.difficulty], arrow: side >= 0 ? 'right' : 'left' };
    });
    signs.push({ liftId: lift.id, x: spot.x, z: spot.z, nx: -heading.x, nz: -heading.z, boards });
  }
  return signs;
}

// ---------------------------------------------------------------------------------------------------------------------
// Polster an Stützen

function padsOf(state: GearState, terrain: Terrain): PylonPad[] {
  const pads: PylonPad[] = [];
  for (const lift of state.lifts) {
    const width = pylonFoundationWidth(lift.type) + 2 * PAD_EXTRA;
    for (const spot of pylonSpotsFor(terrain, lift)) {
      const near = state.pistes.some((piste) => {
        if (piste.points.length < 2) return false;
        const hit = closestPointOnPolyline(piste.points, spot);
        return hit !== null && hit.distance - piste.width / 2 <= PAD_PISTE_DISTANCE;
      });
      if (near) pads.push({ liftId: lift.id, x: spot.x, z: spot.z, dirX: spot.dir.x, dirZ: spot.dir.z, width });
    }
  }
  return pads;
}

// ---------------------------------------------------------------------------------------------------------------------
// Fangnetze

function netsOf(state: GearState, terrain: Terrain): NetPanel[] {
  const panels: NetPanel[] = [];
  for (const piste of state.pistes) {
    const pts = piste.points;
    if (pts.length < 3) continue;
    const length = polylineLength(pts);
    const out = piste.width / 2 + NET_OUTSET;
    const heightAt = (s: number): number => {
      const { point } = pointAlongPolyline(pts, s);
      return terrain.heightAt(point.x, point.z);
    };
    // Kurven suchen: Ecken des Linienzugs mit genug Richtungswechsel und Gefälle.
    const candidates: { s: number; outer: 1 | -1; score: number }[] = [];
    let walked = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1] as Vec2;
      const b = pts[i] as Vec2;
      const c = pts[i + 1] as Vec2;
      walked += distance(a, b);
      const d0 = unitVec2(b.x - a.x, b.z - a.z);
      const d1 = unitVec2(c.x - b.x, c.z - b.z);
      const cross = d0.x * d1.z - d0.z * d1.x;
      const turn = Math.atan2(Math.abs(cross), d0.x * d1.x + d0.z * d1.z);
      if (turn < NET_MIN_TURN || walked < NET_END_MARGIN || walked > length - NET_END_MARGIN) continue;
      const grade = (heightAt(Math.max(0, walked - 20)) - heightAt(Math.min(length, walked + 20))) / (Math.min(length, walked + 20) - Math.max(0, walked - 20));
      if (grade < NET_MIN_GRADE) continue;
      // Biegt die Piste nach rechts (cross > 0), liegt die Außenseite links.
      candidates.push({ s: walked, outer: cross > 0 ? 1 : -1, score: turn * grade });
    }
    candidates.sort((p, q) => q.score - p.score || p.s - q.s);
    const chosen: typeof candidates = [];
    for (const candidate of candidates) {
      if (chosen.length >= NET_MAX_PER_PISTE) break;
      if (chosen.every((other) => Math.abs(other.s - candidate.s) >= NET_MIN_SPACING)) chosen.push(candidate);
    }
    for (const net of chosen) {
      const start = net.s - (NET_PANELS * NET_PANEL_LENGTH) / 2;
      for (let k = 0; k < NET_PANELS; k++) {
        const sa = Math.max(0, start + k * NET_PANEL_LENGTH);
        const sb = Math.min(length, start + (k + 1) * NET_PANEL_LENGTH);
        if (sb - sa < 1) continue;
        const a = offsetPoint(pts, sa, net.outer * out);
        const b = offsetPoint(pts, sb, net.outer * out);
        if (insideOtherPiste(state.pistes, piste.id, a.x, a.z) || insideOtherPiste(state.pistes, piste.id, b.x, b.z)) continue;
        if (inStationZone(state.lifts, a.x, a.z) || inStationZone(state.lifts, b.x, b.z)) continue;
        panels.push({ pisteId: piste.id, x0: a.x, z0: a.z, x1: b.x, z1: b.z });
      }
    }
  }
  return panels;
}

// ---------------------------------------------------------------------------------------------------------------------
// Gesamtergebnis, Kennung, Hindernisse, Stufen

/** Kennung der Eingaben (Pisten, Lifte, Gelände): ändert sie sich, wird die Ausstattung neu berechnet. Billig, ohne Zeichenketten je Punkt. */
export function gearSignature(state: GearState, terrain: Pick<Terrain, 'revision'>): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const mix = (n: number): void => {
    const v = Math.round(n * 10) | 0;
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = Math.imul(h2 + v, 0x85ebca6b) ^ (h2 >>> 13);
  };
  const mixText = (text: string): void => {
    for (let i = 0; i < text.length; i++) mix(text.charCodeAt(i));
  };
  mix(terrain.revision);
  for (const piste of state.pistes) {
    mixText(piste.id);
    mixText(piste.difficulty);
    mixText(piste.name ?? '');
    mix(piste.width);
    for (const p of piste.points) {
      mix(p.x);
      mix(p.z);
    }
  }
  mix(-1);
  for (const lift of state.lifts) {
    mixText(lift.id);
    mixText(lift.type);
    mix(lift.bottom.x);
    mix(lift.bottom.z);
    mix(lift.top.x);
    mix(lift.top.z);
    if (lift.middle) {
      mix(lift.middle.x);
      mix(lift.middle.z);
    }
  }
  return `${state.pistes.length}/${state.lifts.length}/${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

let cache: { terrain: Pick<Terrain, 'revision'>; signature: string; gear: PisteGear } | null = null;

/**
 * Ausstattung aller Pisten und Lifte. Ein Eintrag wird zwischengespeichert (Darstellung und Hindernisse rechnen mit derselben
 * Eingabe, die zweite Anfrage kostet nichts); das Ergebnis ist unveränderlich, gemeinsam nutzbar.
 */
export function pisteGear(state: GearState, terrain: Terrain, signature: string = gearSignature(state, terrain)): PisteGear {
  if (cache && cache.terrain === terrain && cache.signature === signature) return cache.gear;
  // Zu viele Stangen: Teilung strecken (rechnet vorab grob, bis es passt).
  let stride = 1;
  let poles = polesOf(state, stride);
  while (poles.length > MAX_POLES && stride < 8) {
    stride += 1;
    poles = polesOf(state, stride);
  }
  const gear: PisteGear = {
    poles,
    signs: signsOf(state),
    directions: directionsOf(state),
    pads: padsOf(state, terrain),
    nets: netsOf(state, terrain),
  };
  cache = { terrain, signature, gear };
  return gear;
}

/** Kollisionsformen der Ausstattung: Schilder, Wegweiser und Netzfelder (Stangen und Polster nicht, siehe Dateikopf). */
export function gearSolids(gear: PisteGear): GearSolid[] {
  const solids: GearSolid[] = [];
  for (const sign of gear.signs) {
    const axis = leftOf({ x: sign.nx, z: sign.nz });
    solids.push({ kind: 'rect', x: sign.x, z: sign.z, ux: axis.x, uz: axis.z, hu: SIGN_WIDTH / 2, hv: SOLID_HALF_DEPTH, tag: `gear:sign:${sign.pisteId}` });
  }
  for (const sign of gear.directions) {
    const axis = leftOf({ x: sign.nx, z: sign.nz });
    // Mast und Bretter zusammen: von knapp hinter dem Mast bis zum Brettende.
    const reach = DIRECTION_BOARD_OFFSET + DIRECTION_WIDTH / 2 + 0.06;
    const shift = (reach - 0.12) / 2;
    solids.push({ kind: 'rect', x: sign.x + axis.x * shift, z: sign.z + axis.z * shift, ux: axis.x, uz: axis.z, hu: reach / 2, hv: SOLID_HALF_DEPTH, tag: `gear:direction:${sign.liftId}` });
  }
  for (const net of gear.nets) {
    const length = Math.hypot(net.x1 - net.x0, net.z1 - net.z0);
    if (length < 1e-6) continue;
    solids.push({
      kind: 'rect',
      x: (net.x0 + net.x1) / 2,
      z: (net.z0 + net.z1) / 2,
      ux: (net.x1 - net.x0) / length,
      uz: (net.z1 - net.z0) / length,
      hu: length / 2,
      hv: SOLID_HALF_DEPTH,
      tag: `gear:net:${net.pisteId}`,
    });
  }
  return solids;
}

/** Reichweiten und Grenzen der Ausstattung je Grafikstufe (Meter bzw. Anzahl); „niedrig“ zeichnet keine Stangen. */
export interface GearLimits {
  /** Stangen bis so weit (m) von der Kamera; 0 = keine. */
  readonly poleRange: number;
  /** Höchste Zahl gleichzeitig gezeichneter Stangen (Instanzen). */
  readonly poleCap: number;
  /** Schilder, Wegweiser, Polster und Netze bis so weit (m) von der Kamera. */
  readonly staticRange: number;
}

export const GEAR_LIMITS: Readonly<Record<'low' | 'medium' | 'high', GearLimits>> = {
  low: { poleRange: 0, poleCap: 0, staticRange: 120 },
  medium: { poleRange: 220, poleCap: 320, staticRange: 250 },
  high: { poleRange: 350, poleCap: 512, staticRange: 400 },
};
