// Info-Kasten der großen Karte (rein, kein DOM): Zeilen zu einem angeklickten Lift oder einer Piste. Nur `core` und `rider`;
// Live-Werte (Wartende, Wartezeit, Auslastung der Piste) kommen als Eingabe, ihre Berechnung liegt in `skiers/` bzw. `inspect.ts`
// (dieselben Funktionen wie die Inspektionszeile des Fahr-HUD und das Info-Fenster der Bauansicht).
import { NUMBER_FORMAT } from '../core/format';
import { liftStations } from '../core/geometry';
import { usageLevel, maxPerHour } from '../core/lift-usage';
import { liftName, pisteName } from '../core/names';
import { conditionLabel, conditionLevel, pisteCondition } from '../core/piste-condition';
import { polylineLength } from '../core/polyline';
import type { Difficulty, Lift, Piste } from '../core/state';
import type { Terrain } from '../core/terrain';
import { liftUtilization, NO_QUEUE_SECONDS } from './inspect';

/** Farbstufe eines Werts im Kasten (Ampel): gut, Vorsicht, schlecht. */
export type MapInfoLevel = 'good' | 'warn' | 'bad';

export interface MapInfoRow {
  readonly label: string;
  readonly value: string;
  readonly level?: MapInfoLevel;
}

export interface MapInfo {
  readonly kind: 'lift' | 'piste';
  readonly id: string;
  readonly title: string;
  readonly rows: readonly MapInfoRow[];
}

/** Gelände nur zum Höhenlesen. */
export type HeightSource = Pick<Terrain, 'heightAt'>;

/** Schwierigkeit als Farbwort (wie im Info-Fenster der Bauansicht). */
const DIFFICULTY_WORDS: Readonly<Record<Difficulty, string>> = { blue: 'blau', red: 'rot', black: 'schwarz' };

const LEVELS = { low: 'good', mid: 'warn', high: 'bad' } as const;

function percent(fraction: number): string {
  return `${NUMBER_FORMAT.format(Math.round(fraction * 100))} %`;
}

function meters(value: number): string {
  return `${NUMBER_FORMAT.format(Math.round(value))} m`;
}

function levelOf(fraction: number): MapInfoLevel {
  return LEVELS[usageLevel(fraction, 1)];
}

/** Wartezeit als Text: „kaum Wartezeit“, „ca. 3 Min.“ oder „unbegrenzt“ (Lift ohne Kapazität). */
function waitText(seconds: number): string {
  if (!Number.isFinite(seconds)) return 'Wartezeit unbegrenzt';
  if (seconds < NO_QUEUE_SECONDS) return 'kaum Wartezeit';
  return `ca. ${Math.max(1, Math.round(seconds / 60))} Min.`;
}

/** Zeile „Schlange“: keine, sonst Zahl der Wartenden und erwartete Wartezeit. */
export function queueRow(waiting: number, waitSeconds: number): MapInfoRow {
  if (waiting <= 0) return { label: 'Schlange', value: 'keine', level: 'good' };
  const level: MapInfoLevel = !Number.isFinite(waitSeconds) || waitSeconds >= 600 ? 'bad' : waitSeconds >= 180 ? 'warn' : 'good';
  return { label: 'Schlange', value: `${NUMBER_FORMAT.format(waiting)} ${waiting === 1 ? 'Wartender' : 'Wartende'}, ${waitText(waitSeconds)}`, level };
}

export interface LiftMapInput {
  readonly lift: Pick<Lift, 'id' | 'type' | 'name' | 'bottom' | 'top' | 'middle' | 'capacityPerMinute' | 'usage'>;
  /** Typname („Sessellift“, „Gondel“ …, `LIFT_TYPE_SPECS` in `resort/`). */
  readonly typeName: string;
  /** Spielzeit (s) für die Auslastung. */
  readonly time: number;
  /** Wartende am Lift (`waitingAtLift`) und erwartete Wartezeit in Sekunden (`expectedWait`). */
  readonly waiting: number;
  readonly waitSeconds: number;
}

/** Info-Kasten eines Lifts: Name, Typ, Länge (waagerecht wie die Bauregeln), Höhenunterschied, Förderleistung, Auslastung, Schlange. */
export function liftMapInfo(terrain: HeightSource, input: LiftMapInput): MapInfo {
  const { lift } = input;
  const stations = liftStations(lift);
  const rise = terrain.heightAt(lift.top.x, lift.top.z) - terrain.heightAt(lift.bottom.x, lift.bottom.z);
  const utilization = liftUtilization(lift, input.time);
  return {
    kind: 'lift',
    id: lift.id,
    title: liftName(lift),
    rows: [
      { label: 'Typ', value: input.typeName },
      { label: 'Länge', value: meters(polylineLength(stations)) },
      { label: 'Höhenunterschied', value: meters(Math.abs(rise)) },
      { label: 'Förderleistung', value: `${NUMBER_FORMAT.format(maxPerHour(lift))} P/h` },
      { label: 'Auslastung', value: percent(utilization), level: levelOf(utilization) },
      queueRow(input.waiting, input.waitSeconds),
    ],
  };
}

export interface PisteMapInput {
  readonly piste: Pick<Piste, 'id' | 'name' | 'difficulty' | 'points' | 'condition'>;
  /** Belegung der Piste als Bruchteil (`pisteLoads`, 1 = voll); fehlt sie, bleibt die Zeile weg. */
  readonly load?: number;
}

/** Info-Kasten einer Piste: Name, Schwierigkeit, Länge, Höhenunterschied, mittleres Gefälle, Auslastung, Pistenzustand. */
export function pisteMapInfo(terrain: HeightSource, input: PisteMapInput): MapInfo {
  const { piste } = input;
  const length = polylineLength(piste.points);
  const first = piste.points[0];
  const last = piste.points[piste.points.length - 1];
  const drop = first && last ? terrain.heightAt(first.x, first.z) - terrain.heightAt(last.x, last.z) : 0;
  const condition = pisteCondition(piste);
  const rows: MapInfoRow[] = [
    { label: 'Schwierigkeit', value: DIFFICULTY_WORDS[piste.difficulty] },
    { label: 'Länge', value: meters(length) },
    { label: 'Höhenunterschied', value: meters(Math.abs(drop)) },
    { label: 'Mittleres Gefälle', value: length > 0 ? percent(Math.abs(drop) / length) : '–' },
  ];
  if (input.load !== undefined && Number.isFinite(input.load)) rows.push({ label: 'Auslastung', value: percent(input.load), level: levelOf(input.load) });
  const level = conditionLevel(condition);
  rows.push({ label: 'Pistenzustand', value: `${NUMBER_FORMAT.format(Math.round(condition))} % (${conditionLabel(level)})`, level: level === 'good' ? 'good' : level === 'worn' ? 'warn' : 'bad' });
  return { kind: 'piste', id: piste.id, title: pisteName(piste), rows };
}
