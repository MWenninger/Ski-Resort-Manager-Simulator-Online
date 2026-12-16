// Feste Kamerapunkte für die Grafik-Messungen: aus dem Spielstand abgeleitet und deterministisch
// (immer die erste Piste bzw. der erste Lift nach Id-Nummer), damit Bilder und Zahlen vor und nach einer Änderung am selben Ort
// entstehen. Reine Rechnung ohne three.js und DOM; die Haken `window.__grafik` (`app/dev-hooks.ts`) stellen die Punkte ein.
import { STATION_SPECS } from '../core/station-specs';
import { clampRig } from '../camera/rig';
import { pointAlongPolyline, polylineLength, closestPointOnPolyline } from '../core/polyline';
import { rightOf } from '../core/geometry';
import { CONNECTION_RADIUS } from '../core/connect';
import { queueZoneBounds } from '../core/queue-zone';
import { stationFrame } from '../core/station-frame';
import type { Difficulty, GameState, Lift, Piste, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import type { CameraGoal, DriveStart } from './view';

export type DriveBaseName = 'drive-blue' | 'drive-red' | 'drive-offpiste' | 'drive-station';
/** Ich-Sicht-Varianten der vier Fahrmodus-Punkte (Plan plan-update-ipad.md): dieselbe Stelle, Kamera durch die Augen des Fahrers. */
export type DriveEyeName = `${DriveBaseName}-eye`;
export type GrafikPointName = DriveBaseName | DriveEyeName | 'strategy-near' | 'strategy-mid' | 'strategy-far';

/** Die vier Fahrmodus-Punkte (Verfolgersicht) in fester Reihenfolge. */
export const DRIVE_POINT_NAMES: readonly DriveBaseName[] = ['drive-blue', 'drive-red', 'drive-offpiste', 'drive-station'];
/** Ich-Sicht-Namen (gleiche Reihenfolge wie `DRIVE_POINT_NAMES`). */
export const DRIVE_EYE_POINT_NAMES: readonly DriveEyeName[] = ['drive-blue-eye', 'drive-red-eye', 'drive-offpiste-eye', 'drive-station-eye'];
/** Namen in fester Reihenfolge: Fahrmodus (Verfolger), Fahrmodus (Ich-Sicht), Strategie. */
export const GRAFIK_POINT_NAMES: readonly GrafikPointName[] = [...DRIVE_POINT_NAMES, ...DRIVE_EYE_POINT_NAMES, 'strategy-near', 'strategy-mid', 'strategy-far'];

/** Gehört der Punkt zur Ich-Sicht? */
export const isEyePoint = (name: string): name is DriveEyeName => name.endsWith('-eye');

/** Abstand der Kamera zur ersten Talstation in den Strategie-Punkten (m). */
export const STRATEGY_NEAR_DISTANCE = 80;
export const STRATEGY_MID_DISTANCE = 400;
/** Abstand der Fahrer-Stelle „neben der Piste“ vom Pistenrand (m). */
export const OFFPISTE_GAP = 30;

/** Ein Kamerapunkt; Fahrmodus-Punkte tragen `drive`, Strategie-Punkte `rig`. Fehlt die Grundlage im Spielstand, ist `ok` falsch. */
export interface GrafikPoint {
  readonly name: GrafikPointName;
  readonly mode: 'drive' | 'strategy';
  /** Nur Fahrmodus: Ich-Sicht (Taste C) statt Verfolgersicht. */
  readonly eye?: boolean;
  readonly ok: boolean;
  /** Warum der Punkt fehlt (nur bei `ok: false`). */
  readonly reason?: string;
  readonly drive?: DriveStart;
  readonly rig?: CameraGoal;
}

/** Zahl hinter dem Präfix der Id ('piste-12' → 12); ohne Zahl ans Ende. */
export function idNumber(id: string): number {
  const match = /(\d+)$/.exec(id);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

/** Erste Piste der Schwierigkeit nach Id-Nummer (bei gleicher Nummer nach Text). */
export function firstPiste(state: Pick<GameState, 'pistes'>, difficulty: Difficulty): Piste | null {
  const matching = state.pistes.filter((piste) => piste.difficulty === difficulty && piste.points.length >= 2);
  matching.sort((a, b) => idNumber(a.id) - idNumber(b.id) || a.id.localeCompare(b.id));
  return matching[0] ?? null;
}

/** Erster Sessellift nach Id-Nummer; gibt es keinen, der erste Lift beliebigen Typs. */
export function firstChairLift(state: Pick<GameState, 'lifts'>): Lift | null {
  const sorted = [...state.lifts].sort((a, b) => idNumber(a.id) - idNumber(b.id) || a.id.localeCompare(b.id));
  return sorted.find((lift) => lift.type === 'chair4' || lift.type === 'chair6' || lift.type === 'chair8') ?? sorted[0] ?? null;
}

/** Mitte der Piste (halbe Länge) mit Fahrtrichtung als Winkel in der x-z-Ebene (0 = +x, π/2 = +z); Pisten laufen von oben nach unten. */
export function pisteMiddle(piste: Piste): { point: Vec2; direction: Vec2; heading: number } {
  const hit = pointAlongPolyline(piste.points, polylineLength(piste.points) / 2);
  return { point: hit.point, direction: hit.direction, heading: Math.atan2(hit.direction.z, hit.direction.x) };
}

/** Kleinster Randabstand des Punkts zu den Pisten `pistes` (negativ = auf einer Piste); ohne Pisten unendlich. */
function clearanceToPistes(point: Vec2, pistes: readonly Piste[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (const piste of pistes) {
    const hit = closestPointOnPolyline(piste.points, point);
    if (hit) best = Math.min(best, hit.distance - piste.width / 2);
  }
  return best;
}

/** Fahrer-Stelle `OFFPISTE_GAP` Meter vom Rand der Piste, auf der Seite mit mehr Abstand zu den übrigen Pisten und im Kartenbereich; Blick in Pistenrichtung. */
function offPisteStart(piste: Piste, state: Pick<GameState, 'pistes'>, terrain: Pick<Terrain, 'contains'>): DriveStart | null {
  const middle = pisteMiddle(piste);
  const side = rightOf(middle.direction);
  const offset = piste.width / 2 + OFFPISTE_GAP;
  const candidates = [1, -1]
    .map((sign) => ({ x: middle.point.x + side.x * offset * sign, z: middle.point.z + side.z * offset * sign }))
    .filter((point) => terrain.contains(point.x, point.z));
  // Stabile Sortierung: bei gleichem (auch unendlichem) Abstand bleibt die rechte Seite vorn.
  const others = state.pistes.filter((other) => other.id !== piste.id);
  candidates.sort((a, b) => {
    const ca = clearanceToPistes(a, others);
    const cb = clearanceToPistes(b, others);
    return ca === cb ? 0 : cb > ca ? 1 : -1;
  });
  const best = candidates[0];
  return best ? { x: best.x, z: best.z, heading: middle.heading } : null;
}

/** Abstand (m), den der Fahrer vor der Talstation mindestens zur Anstell-Zone hält (Wartende stehen in der Zone, nicht davor). */
export const STATION_QUEUE_MARGIN = 6;
/** Schrittweite (m) der Suche entlang der Piste und längste Strecke (m) bergauf vom Pistenende. */
const STATION_SEARCH_STEP = 2;
const STATION_SEARCH_MAX = 120;

/** Liegt der Punkt in der Anstell-Zone der Talstation, um `margin` Meter erweitert? (Zone in Stationskoordinaten, siehe `queueZoneBounds`.) */
export function inQueueZone(lift: Lift, point: Vec2, margin = 0): boolean {
  const frame = stationFrame(lift, 'bottom');
  const dx = point.x - frame.center.x;
  const dz = point.z - frame.center.z;
  const side = dx * frame.right.x + dz * frame.right.z;
  const along = dx * frame.dir.x + dz * frame.dir.z;
  const b = queueZoneBounds(lift.type, 'bottom', margin);
  return side >= b.side0 && side <= b.side1 && along >= b.along0 && along <= b.along1;
}

/**
 * Fahrer kurz vor der Talstation: auf dem unteren Ende der Piste, die der Talstation am nächsten endet (Ende höchstens
 * `CONNECTION_RADIUS` entfernt), so weit bergauf, dass der Punkt `STATION_QUEUE_MARGIN` Meter außerhalb der Anstell-Zone liegt;
 * Blick zur Station. Gibt es keine solche Piste, steht der Fahrer talwärts hinter der Zone auf der Liftachse (ebenfalls mit dem Abstand).
 */
function stationStart(lift: Lift, state: Pick<GameState, 'pistes'>): DriveStart {
  const aim = (from: Vec2): DriveStart => ({ x: from.x, z: from.z, heading: Math.atan2(lift.bottom.z - from.z, lift.bottom.x - from.x) });
  let best: { piste: Piste; gap: number } | null = null;
  for (const piste of state.pistes) {
    const end = piste.points[piste.points.length - 1];
    if (!end || piste.points.length < 2) continue;
    const gap = Math.hypot(end.x - lift.bottom.x, end.z - lift.bottom.z);
    if (gap > CONNECTION_RADIUS) continue;
    if (!best || gap < best.gap || (gap === best.gap && idNumber(piste.id) < idNumber(best.piste.id))) best = { piste, gap };
  }
  if (best) {
    const length = polylineLength(best.piste.points);
    for (let back = 0; back <= Math.min(length, STATION_SEARCH_MAX); back += STATION_SEARCH_STEP) {
      const point = pointAlongPolyline(best.piste.points, length - back).point;
      if (!inQueueZone(lift, point, STATION_QUEUE_MARGIN)) return aim(point);
    }
  }
  // Ohne passende Piste: talwärts hinter Halle und Zone auf der Liftachse (die Zone liegt seit 2.5.31 neben der Halle, daher mindestens
  // halbe Hallenlänge plus Abstand).
  const frame = stationFrame(lift, 'bottom');
  const behind = Math.max(-queueZoneBounds(lift.type, 'bottom', STATION_QUEUE_MARGIN).along0, STATION_SPECS[lift.type].length / 2 + STATION_QUEUE_MARGIN) + 1;
  return aim({ x: frame.center.x - frame.dir.x * behind, z: frame.center.z - frame.dir.z * behind });
}

/** Sichtfeld-Annahme für „ganzes Gebiet“: Seitenverhältnis des Bildes und Platzbedarf je Meter Abstand (grobe Näherung, nur für den Messpunkt). */
const FAR_VIEW_WIDTH_PER_DISTANCE = 1.2;
const FAR_VIEW_DEPTH_PER_DISTANCE = 0.95;
const FAR_MARGIN = 1.15;
const FAR_PADDING = 150;

/** Umriss des bebauten Gebiets (alle Lifte, Pisten, Gebäude, Parkplatz); null ohne Anlagen. */
export function resortBounds(state: GameState): { x0: number; z0: number; x1: number; z1: number } | null {
  const points: Vec2[] = [];
  for (const lift of state.lifts) points.push(lift.bottom, lift.top, ...(lift.middle ? [lift.middle] : []));
  for (const piste of state.pistes) points.push(...piste.points);
  for (const hut of state.huts) points.push(hut.position);
  for (const garage of state.garages) points.push(garage.position);
  for (const hotel of state.hotels) points.push(hotel.position);
  if (state.parking) points.push(state.parking.position);
  if (points.length === 0) return null;
  return {
    x0: Math.min(...points.map((p) => p.x)),
    z0: Math.min(...points.map((p) => p.z)),
    x1: Math.max(...points.map((p) => p.x)),
    z1: Math.max(...points.map((p) => p.z)),
  };
}

const missing = (name: GrafikPointName, mode: 'drive' | 'strategy', reason: string): GrafikPoint => ({ name, mode, ok: false, reason, ...(isEyePoint(name) ? { eye: true } : {}) });

/** Alle Punkte für den Spielstand (immer in der Reihenfolge von `GRAFIK_POINT_NAMES`). Strategie-Punkte laufen durch `clampRig`; die Ich-Sicht-Punkte teilen Ort und Blickrichtung mit ihrem Verfolger-Punkt. */
export function grafikPoints(state: GameState, terrain: Terrain): GrafikPoint[] {
  const out: GrafikPoint[] = [];

  for (const [name, difficulty] of [['drive-blue', 'blue'], ['drive-red', 'red']] as const) {
    const piste = firstPiste(state, difficulty);
    if (!piste) {
      out.push(missing(name, 'drive', `keine ${difficulty === 'blue' ? 'blaue' : 'rote'} Piste`));
      continue;
    }
    const middle = pisteMiddle(piste);
    out.push({ name, mode: 'drive', ok: true, drive: { x: middle.point.x, z: middle.point.z, heading: middle.heading } });
  }

  const red = firstPiste(state, 'red');
  const offPiste = red ? offPisteStart(red, state, terrain) : null;
  out.push(offPiste ? { name: 'drive-offpiste', mode: 'drive', ok: true, drive: offPiste } : missing('drive-offpiste', 'drive', red ? 'kein Platz neben der roten Piste' : 'keine rote Piste'));

  const lift = firstChairLift(state);
  if (!lift) {
    out.push(missing('drive-station', 'drive', 'kein Lift'));
    for (const name of ['strategy-near', 'strategy-mid'] as const) out.push(missing(name, 'strategy', 'kein Lift'));
  } else {
    // Kurz vor der Talstation auf der Piste, außerhalb der Anstell-Zone, mit Blick zur Station (Halle und Schlange im Bild).
    out.push({ name: 'drive-station', mode: 'drive', ok: true, drive: stationStart(lift, state) });
    for (const [name, distance] of [['strategy-near', STRATEGY_NEAR_DISTANCE], ['strategy-mid', STRATEGY_MID_DISTANCE]] as const) {
      out.push({ name, mode: 'strategy', ok: true, rig: clampRig(terrain, { x: lift.bottom.x, z: lift.bottom.z, distance, yaw: 0, pitchBias: 0 }) });
    }
  }

  const bounds = resortBounds(state);
  if (!bounds) out.push(missing('strategy-far', 'strategy', 'keine Anlagen'));
  else {
    const width = bounds.x1 - bounds.x0 + FAR_PADDING;
    const depth = bounds.z1 - bounds.z0 + FAR_PADDING;
    const distance = Math.max(width / FAR_VIEW_WIDTH_PER_DISTANCE, depth / FAR_VIEW_DEPTH_PER_DISTANCE) * FAR_MARGIN;
    out.push({
      name: 'strategy-far',
      mode: 'strategy',
      ok: true,
      rig: clampRig(terrain, { x: (bounds.x0 + bounds.x1) / 2, z: (bounds.z0 + bounds.z1) / 2, distance, yaw: 0, pitchBias: 0 }),
    });
  }

  // Ich-Sicht-Varianten: gleicher Startpunkt wie der Verfolger-Punkt, nur die Sicht ist eine andere.
  for (const base of DRIVE_POINT_NAMES) {
    const chase = out.find((point) => point.name === base);
    const name: DriveEyeName = `${base}-eye`;
    out.push(chase?.ok ? { ...chase, name, eye: true } : missing(name, 'drive', chase?.reason ?? 'nicht berechnet'));
  }

  // Feste Reihenfolge unabhängig vom Ableitungsweg.
  return GRAFIK_POINT_NAMES.map((name) => out.find((point) => point.name === name) ?? missing(name, 'drive', 'nicht berechnet'));
}
