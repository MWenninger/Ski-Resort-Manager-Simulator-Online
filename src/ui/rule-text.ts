// Zahlen, die in Hilfe-, Hinweis- und Anzeige-Texten vorkommen, kommen hier aus den Spielwerten: ändert sich ein Wert,
// ändert sich der Text mit. Reine Funktionen und Konstanten, kein DOM.
import { CONNECTION_RADIUS, TRANSFER_MAX_GRADE, TRANSFER_MAX_UPHILL } from '../core/connect';
import { CLOSE_SECONDS, OPEN_SECONDS } from '../core/day';
import { GARAGE_CAPACITY, GARAGE_RADIUS_STEP_SHARE } from '../core/garage';
import { BLUE_MAX_SLOPE, RED_MAX_SLOPE } from '../core/geometry';
import { HOTEL_BED_STEP, HOTEL_MAX_BEDS, HOTEL_MAX_UPGRADES, HOTEL_NIGHT_PRICE, HOTEL_START_BEDS, LODGING_SHARE } from '../core/hotel';
import { HUT_TYPE_SPECS } from '../core/huts';
import { SEASON_DAYS, SEASON_LAST_DAY_OF_MONTH } from '../core/season';
import { DEMOLISH_REFUND_RATE } from '../resort/rules';

/** Anteil als ganze Prozent („30“). */
export function percentOf(share: number): number {
  return Math.round(share * 100);
}

/** Uhrzeit aus Sekunden seit Mitternacht als „8:30“. */
export function clockOf(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

export const OPENING_HOURS_TEXT = `${clockOf(OPEN_SECONDS)} bis ${clockOf(CLOSE_SECONDS)}`;
export const SEASON_RANGE_TEXT = `1. Januar bis ${SEASON_LAST_DAY_OF_MONTH}. Februar`;
export const SEASON_DAYS_TEXT = String(SEASON_DAYS);
export const LODGING_PERCENT = percentOf(LODGING_SHARE);
export const REFUND_PERCENT = percentOf(DEMOLISH_REFUND_RATE);
export const GARAGE_STEP_PERCENT = percentOf(GARAGE_RADIUS_STEP_SHARE);
export const BLUE_MAX_PERCENT = percentOf(BLUE_MAX_SLOPE);
export const RED_MAX_PERCENT = percentOf(RED_MAX_SLOPE);
export const CONNECTION_RADIUS_TEXT = String(CONNECTION_RADIUS);
/** Meter mit höchstens einer Nachkommastelle im deutschen Format: „12,6“, „11“. */
const METERS_FORMAT = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
export function metersText(meters: number): string {
  return METERS_FORMAT.format(meters);
}
/** Höhenregel des Fußwegs in Worten (Umstieg, Pistenanfang, Talfahrt): „10 m oder 30 % des Abstands“. */
export const WALK_UPHILL_TEXT = `${TRANSFER_MAX_UPHILL} m oder ${percentOf(TRANSFER_MAX_GRADE)} % des Abstands`;
export const LODGE_SEATS = HUT_TYPE_SPECS.lodge.seats;
export const SUMMIT_SEATS = HUT_TYPE_SPECS.summit.seats[0] ?? 0;
export { GARAGE_CAPACITY, HOTEL_BED_STEP, HOTEL_MAX_BEDS, HOTEL_MAX_UPGRADES, HOTEL_NIGHT_PRICE, HOTEL_START_BEDS };
