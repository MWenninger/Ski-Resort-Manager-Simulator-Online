// Zusatzzeile des Lift-Bau-Labels: Länge und Leistung der geplanten Anlage (reine Funktion, kein DOM).
import { NUMBER_FORMAT } from '../core/format';
import { polylineLength } from '../core/polyline';
import type { LiftType, Vec2 } from '../core/state';
import { LIFT_TYPE_SPECS } from '../resort/lift-rules';

/** „640 m · 2.400 P/h“: waagerechte Länge der Stationsfolge (wie die Längenprüfung des Baus) und Höchstleistung des Typs. */
export function liftStatsText(type: LiftType, stations: readonly Vec2[]): string {
  const length = Math.round(polylineLength(stations));
  const perHour = LIFT_TYPE_SPECS[type].capacityPerMinute * 60;
  return `${NUMBER_FORMAT.format(length)} m · ${NUMBER_FORMAT.format(perHour)} P/h`;
}
