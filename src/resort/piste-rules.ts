// Regeln und Kosten für Pisten (Einrasten, Stichproben, Schwierigkeit, Prüfung und Preis). Reine Funktionen ohne
// Three.js und DOM; die Handler in handlers.ts und die Tests rufen sie auf. Lifte: lift-rules.ts, Abriss: demolish.ts.
import type { PisteSegment, Quote } from '../core/commands';
import { DEFAULT_PISTE_WIDTH } from '../core/tool-defaults';
import { BRANCH_SNAP_RADIUS, CONNECTION_RADIUS, STATION_GAP } from '../core/connect';
import { difficultyForSlope, distance, pointAlongPolyline, polylineLength } from '../core/geometry';
import { closestPointOnPolyline } from '../core/polyline';
import { HOTEL_PISTE_MARGIN } from '../core/hotel';
import type { Difficulty, Lift, Piste, Vec2 } from '../core/state';
import { GARAGE_PISTE_MARGIN } from './garage';
import { HUT_PISTE_MARGIN } from './huts';
import { LAND_NOT_OWNED, ownsPoint, type LandState } from '../core/land';
import type { Terrain } from '../core/terrain';
import type { BuildingsWorld } from './lift-rules';

// ---- Pisten ----

/** Standardbreite einer Piste (m); Basis der Flächenpreise. */
export const PISTE_WIDTH = DEFAULT_PISTE_WIDTH;
/** Wählbare Pistenbreiten (m). Die Kosten wachsen mit der Fläche: Preis × Breite / PISTE_WIDTH. */
export const PISTE_WIDTHS: readonly number[] = [20, 30, 45, 60];
// Ziehwege (schmale, flache Verbindungen) entfielen: Pisten dürfen seitdem fast waagerecht sein.
/** Steilstes erlaubtes Gefälle einer Piste, über PISTE_SLOPE_WINDOW gemittelt (0.7 = 70 %). */
export const PISTE_MAX_SLOPE = 0.7;
/** Baukosten pro Meter Piste in Euro. */
export const PISTE_COST_PER_METER = 60;
/** Zuschlag pro Meter Piste im Wald (Rodung) in Euro. */
export const PISTE_FOREST_SURCHARGE = 40;
/** Mindestlänge einer Piste (m, waagerecht); inzwischen 30 m statt 100 m. */
export const PISTE_MIN_LENGTH = 30;
/** Mindest-Höhenunterschied zwischen Anfang und Ende (m); inzwischen 2 m statt 30 m, blaue Pisten dürfen fast eben sein. */
export const PISTE_MIN_DROP = 2;
/** Erlaubter Gegenanstieg zwischen Stichproben (m). */
export const PISTE_MAX_CLIMB = 5;
/** Abstand der Stichproben entlang der Piste (m). */
export const PISTE_SAMPLE_SPACING = 10;
/** Länge, über die das Gefälle für die Schwierigkeit gemittelt wird (m). */
export const PISTE_SLOPE_WINDOW = 50;

/** Prüfergebnis für Pisten; Schwierigkeit, eingerastete Punkte und Länge stehen seit Version 0.3 im gemeinsamen `Quote`. */
export type PisteQuote = Quote;

const rejected = (reason: string): Quote => ({ ok: false, cost: 0, reason });

/**
 * Setzt Anfang und Ende auf die nächste Station im Verbindungsradius CONNECTION_RADIUS (falls vorhanden, Abstand
 * waagerecht in x/z: der Mausstrahl trifft das Gelände neben der erhöhten Station): den Anfang auf eine
 * Bergstation oder Mittelstation (Ausstieg in der Mitte einer Gondel), das Ende auf eine Talstation oder
 * Mittelstation (Einstieg in der Mitte). Mit `pistes`: ohne Station rastet der Anfang auf der nächsten
 * Pistenmittellinie in BRANCH_SNAP_RADIUS ein (Abzweig), das Ende ebenso (Einmündung).
 */
export function snapPisteEndpoints(lifts: readonly Lift[], points: readonly Vec2[], pistes: readonly Piste[] = [], snap = true): Vec2[] {
  const result = points.map((p) => ({ x: p.x, z: p.z }));
  if (!snap) return result;
  const first = result[0];
  const last = result[result.length - 1];
  const middles = lifts.flatMap((lift) => (lift.middle ? [lift.middle] : []));
  if (first) {
    const station = nearest(first, [...lifts.map((lift) => lift.top), ...middles]);
    if (station) result[0] = withStationGap(station, result[1]);
    else {
      const hit = nearestOnPistes(first, pistes);
      if (hit) result[0] = hit;
    }
  }
  if (last && result.length > 1) {
    const station = nearest(last, [...lifts.map((lift) => lift.bottom), ...middles]);
    if (station) result[result.length - 1] = withStationGap(station, result[result.length - 2]);
    else {
      const hit = nearestOnPistes(last, pistes);
      if (hit) result[result.length - 1] = hit;
    }
  }
  return result;
}

/**
 * Punkt auf dem Weg von der Station zum nächsten Pistenpunkt, STATION_GAP Meter von der Station entfernt (höchstens
 * die halbe Strecke bis dorthin), damit die Piste nicht direkt am Gebäude beginnt oder endet.
 */
function withStationGap(station: Vec2, next: Vec2 | undefined): Vec2 {
  if (!next) return { x: station.x, z: station.z };
  const d = distance(station, next);
  if (d < 1e-6) return { x: station.x, z: station.z };
  const gap = Math.min(STATION_GAP, d / 2);
  return { x: station.x + ((next.x - station.x) / d) * gap, z: station.z + ((next.z - station.z) / d) * gap };
}

/** Nächster Punkt auf der Mittellinie einer Piste innerhalb BRANCH_SNAP_RADIUS. */
function nearestOnPistes(point: Vec2, pistes: readonly Piste[]): Vec2 | null {
  let best: Vec2 | null = null;
  let bestDistance = BRANCH_SNAP_RADIUS;
  for (const piste of pistes) {
    const hit = closestPointOnPolyline(piste.points, point);
    if (hit && hit.distance <= bestDistance) {
      best = hit.point;
      bestDistance = hit.distance;
    }
  }
  return best;
}

function nearest(point: Vec2, candidates: readonly Vec2[]): Vec2 | null {
  let best: Vec2 | null = null;
  let bestDistance = CONNECTION_RADIUS;
  for (const candidate of candidates) {
    const d = distance(point, candidate);
    if (d <= bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }
  return best;
}

export interface PisteSamples {
  /** Stichproben von oben nach unten (n + 1 Punkte). */
  points: Vec2[];
  heights: number[];
  /** Abstand zwischen zwei Stichproben entlang der Piste. */
  step: number;
  length: number;
}

/** Gleichmäßig verteilte Stichproben (ca. alle PISTE_SAMPLE_SPACING Meter) mit Geländehöhe. */
export function samplePiste(terrain: Terrain, points: readonly Vec2[]): PisteSamples {
  const length = polylineLength(points);
  const n = Math.max(1, Math.ceil(length / PISTE_SAMPLE_SPACING));
  const step = length / n;
  const samples: Vec2[] = [];
  const heights: number[] = [];
  for (let i = 0; i <= n; i++) {
    const { point } = pointAlongPolyline(points, i * step);
    samples.push(point);
    heights.push(terrain.heightAt(point.x, point.z));
  }
  return { points: samples, heights, step, length };
}

/** Steilster über PISTE_SLOPE_WINDOW Meter gemittelter Abschnitt (0.3 = 30 %). */
export function steepestSlope(samples: PisteSamples): number {
  const n = samples.heights.length - 1;
  const window = Math.min(n, Math.max(1, Math.round(PISTE_SLOPE_WINDOW / samples.step)));
  let steepest = 0;
  for (let i = 0; i + window <= n; i++) {
    const top = samples.heights[i];
    const bottom = samples.heights[i + window];
    if (top === undefined || bottom === undefined) continue;
    steepest = Math.max(steepest, (top - bottom) / (window * samples.step));
  }
  return steepest;
}

/** Schwierigkeit einer Piste aus ihrem steilsten Abschnitt. */
export function pisteDifficulty(terrain: Terrain, points: readonly Vec2[]): Difficulty {
  return difficultyForSlope(steepestSlope(samplePiste(terrain, points)));
}

/**
 * Baukosten einer Piste (ohne Prüfung): Länge plus Rodungszuschlag für Waldabschnitte, nach Fläche
 * (Breite / PISTE_WIDTH).
 */
export function pisteCost(terrain: Terrain, points: readonly Vec2[], width: number = PISTE_WIDTH): number {
  const samples = samplePiste(terrain, points);
  let forestLength = 0;
  for (let i = 0; i + 1 < samples.points.length; i++) {
    const a = samples.points[i];
    const b = samples.points[i + 1];
    if (!a || !b) continue;
    if (terrain.zoneAt((a.x + b.x) / 2, (a.z + b.z) / 2) === 'forest') forestLength += samples.step;
  }
  const base = PISTE_COST_PER_METER * samples.length + PISTE_FOREST_SURCHARGE * forestLength;
  return Math.round(base * (width / PISTE_WIDTH));
}

/**
 * Prüfung je Abschnitt zwischen zwei Klickpunkten: nicht bebaubar, außerhalb, zu steil, bergauf.
 * `points` sind die (eingerasteten) Klickpunkte. Gibt je Abschnitt Gefälle und Schwierigkeit an.
 */
export function pisteSegments(terrain: Terrain, points: readonly Vec2[], land?: LandState): PisteSegment[] {
  if (points.length < 2) return [];
  const samples = samplePiste(terrain, points);
  const n = samples.heights.length - 1;
  const window = Math.min(n, Math.max(1, Math.round(PISTE_SLOPE_WINDOW / samples.step)));
  const reasons: (string | undefined)[] = new Array<string | undefined>(n + 1).fill(undefined);
  const mark = (i: number, reason: string): void => {
    if (reasons[i] === undefined) reasons[i] = reason;
  };
  let lowest = Infinity;
  for (let i = 0; i <= n; i++) {
    const point = samples.points[i];
    const h = samples.heights[i];
    if (!point || h === undefined) continue;
    if (!terrain.contains(point.x, point.z)) mark(i, 'Außerhalb der Karte');
    else if (land && !ownsPoint(land, point.x, point.z)) mark(i, LAND_NOT_OWNED);
    else if (terrain.zoneAt(point.x, point.z) === 'highAlpine') mark(i, 'Piste quert Fels');
    else if (!terrain.isBuildable(point.x, point.z)) mark(i, 'Gelände nicht bebaubar');
    lowest = Math.min(lowest, h);
    if (h - lowest > PISTE_MAX_CLIMB) mark(i, 'Die Piste führt bergauf');
  }
  const windowSlope: number[] = [];
  for (let i = 0; i + window <= n; i++) {
    const top = samples.heights[i];
    const bottom = samples.heights[i + window];
    const slope = top === undefined || bottom === undefined ? 0 : (top - bottom) / (window * samples.step);
    windowSlope.push(slope);
    if (slope > PISTE_MAX_SLOPE) for (let k = i; k <= i + window; k++) mark(k, 'Zu steil');
  }
  const result: PisteSegment[] = [];
  let walked = 0;
  for (let k = 1; k < points.length; k++) {
    const from = points[k - 1];
    const to = points[k];
    if (!from || !to) continue;
    const length = distance(from, to);
    const start = walked;
    const end = walked + length;
    walked = end;
    let reason: string | undefined;
    let slope = -Infinity;
    for (let i = 0; i <= n; i++) {
      const along = i * samples.step;
      if (along < start - 1e-6 || along > end + 1e-6) continue;
      reason ??= reasons[i];
      const w = windowSlope[i];
      if (w !== undefined) slope = Math.max(slope, w);
    }
    if (!Number.isFinite(slope) || length < samples.step * 2) {
      const ha = terrain.heightAt(from.x, from.z);
      const hb = terrain.heightAt(to.x, to.z);
      const direct = length > 0 ? (ha - hb) / length : 0;
      slope = Number.isFinite(slope) ? Math.max(slope, direct) : direct;
    }
    slope = Math.max(0, slope);
    const segment: PisteSegment = { from, to, ok: reason === undefined, slope, difficulty: difficultyForSlope(slope) };
    if (reason !== undefined) segment.reason = reason;
    result.push(segment);
  }
  return result;
}

export interface PisteOptions {
  /** Gewählte Breite in Metern; Standard PISTE_WIDTH. */
  width?: number;
  /** Bestehende Pisten für Abzweige und Einmündungen (beim Ändern ohne die Piste selbst). */
  pistes?: readonly Piste[];
  /** Beim Ändern: die bestehende Piste; die Kosten sind dann nur der Mehrpreis gegenüber dem alten Stand (≥ 0). */
  editing?: Piste;
  /** false: kein automatisches Andocken an Stationen und Pisten (Standard: an). */
  snap?: boolean;
  /** Bestehende Hütten und Garagen: die Piste darf nicht durch sie führen (derselbe Abstand wie beim Bau der Gebäude). */
  buildings?: BuildingsWorld;
  /** Gekaufter Landbesitz: jeder Punkt der Piste muss auf eigenem Land liegen. Fehlt = keine Prüfung (nur Regel-Tests). */
  land?: LandState;
}

/** Prüft eine Piste (nach dem Einrasten) und nennt Kosten und Schwierigkeit. Ändert nichts. */
export function evaluatePiste(
  terrain: Terrain,
  lifts: readonly Lift[],
  rawPoints: readonly Vec2[],
  options: PisteOptions = {},
): PisteQuote {
  const width = options.width ?? options.editing?.width ?? PISTE_WIDTH;
  if (rawPoints.length < 2) return rejected('Eine Piste braucht mindestens 2 Punkte');
  if (!PISTE_WIDTHS.includes(width)) return rejected('Ungültige Pistenbreite');
  const points = snapPisteEndpoints(lifts, rawPoints, options.pistes ?? [], options.snap ?? true);
  const segments = pisteSegments(terrain, points, options.land);
  const reject = (reason: string): PisteQuote => ({ ok: false, cost: 0, reason, segments });
  for (const point of points) {
    if (!terrain.contains(point.x, point.z)) return reject('Außerhalb der Karte');
    if (options.land && !ownsPoint(options.land, point.x, point.z)) return reject(LAND_NOT_OWNED);
    if (terrain.zoneAt(point.x, point.z) === 'highAlpine') return reject('Piste quert Fels');
    if (!terrain.isBuildable(point.x, point.z)) return reject('Hier kann nicht gebaut werden');
  }
  for (const hut of options.buildings?.huts ?? []) {
    const hit = closestPointOnPolyline(points, hut.position);
    if (hit && hit.distance < width / 2 + HUT_PISTE_MARGIN) return reject('Piste führt durch eine Hütte');
  }
  for (const garage of options.buildings?.garages ?? []) {
    const hit = closestPointOnPolyline(points, garage.position);
    if (hit && hit.distance < width / 2 + GARAGE_PISTE_MARGIN) return reject('Piste führt durch eine Garage');
  }
  for (const hotel of options.buildings?.hotels ?? []) {
    const hit = closestPointOnPolyline(points, hotel.position);
    if (hit && hit.distance < width / 2 + HOTEL_PISTE_MARGIN) return reject('Piste führt durch ein Hotel');
  }
  const samples = samplePiste(terrain, points);
  if (samples.length < PISTE_MIN_LENGTH) return reject(`Piste zu kurz (mind. ${PISTE_MIN_LENGTH} m)`);
  const startHeight = samples.heights[0] ?? 0;
  const endHeight = samples.heights[samples.heights.length - 1] ?? 0;
  if (startHeight - endHeight < PISTE_MIN_DROP) {
    return reject(`Die Piste muss mind. ${PISTE_MIN_DROP} m bergab führen`);
  }
  const bad = segments.find((segment) => !segment.ok);
  if (bad) return reject(bad.reason ?? 'Gelände nicht bebaubar');
  let cost = pisteCost(terrain, points, width);
  if (options.editing) {
    const old = options.editing;
    cost = Math.max(0, cost - pisteCost(terrain, old.points, old.width));
  }
  return {
    ok: true,
    cost,
    difficulty: difficultyForSlope(steepestSlope(samples)),
    points,
    length: samples.length,
    width,
    segments,
  };
}
