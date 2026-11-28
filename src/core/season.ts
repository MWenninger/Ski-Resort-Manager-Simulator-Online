// Wintersaison: Kalender (1. Januar bis 29. Februar), Saisontag, Saisonbilanz. Reine Funktionen, kein DOM.
// Der Kalender hat feste Monatslängen und keine Jahreszahl; der 1. Januar ist ein Montag.
import { dayNumber } from './day';
import type { GameState } from './state';

/** Monate der Saison mit Länge (seit 0.9.29 Januar mit 31 und Februar mit 29 Tagen, 60 Tage; 0.9.26 bis 0.9.28 nur der Januar mit 30 Tagen; vorher Dezember bis 5. April mit 126 Tagen). */
const MONTHS: readonly { name: string; days: number }[] = [
  { name: 'Jan', days: 31 },
  { name: 'Feb', days: 29 },
];

/** Letzter Tag des letzten Saisonmonats (29. Februar). */
export const SEASON_LAST_DAY_OF_MONTH = MONTHS[MONTHS.length - 1]?.days ?? 0;

/** Skitage einer Saison: 1. Januar bis 29. Februar (60 Tage). */
export const SEASON_DAYS = MONTHS.reduce((sum, month) => sum + month.days, 0);

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as const;

/** Saisontag (1 = 1. Januar) zur Spielzeit; kann über SEASON_DAYS hinauslaufen, wenn niemand ihn begrenzt. */
export function seasonDay(time: number, startDay: number): number {
  return dayNumber(time) - startDay + 1;
}

/** Saisontag (1 bis SEASON_DAYS) zu einer beliebigen Tagesnummer, auch aus früheren Saisons (alle gleich lang). */
export function seasonDayOfDay(day: number, startDay: number): number {
  const offset = (((day - startDay) % SEASON_DAYS) + SEASON_DAYS) % SEASON_DAYS;
  return offset + 1;
}

export interface CalendarDate {
  weekday: string;
  /** Tag im Monat, 1 bis 31 */
  day: number;
  month: string;
}

/** Datum zum Saisontag (1 = 1. Januar); Werte außerhalb 1 bis SEASON_DAYS werden auf den Rand gesetzt. */
export function dateOfSeasonDay(day: number): CalendarDate {
  const clamped = Math.min(Math.max(Math.floor(day), 1), SEASON_DAYS);
  let rest = clamped;
  for (const month of MONTHS) {
    if (rest <= month.days) {
      return { weekday: WEEKDAYS[(clamped - 1) % 7] ?? 'Mo', day: rest, month: month.name };
    }
    rest -= month.days;
  }
  return { weekday: 'Mo', day: 1, month: 'Jan' };
}

/** „Mi 3. Jan“ */
export function formatDate(day: number): string {
  const date = dateOfSeasonDay(day);
  return `${date.weekday} ${date.day}. ${date.month}`;
}

/** Saisontag des Spielstands, auf 1 bis SEASON_DAYS begrenzt. */
export function currentSeasonDay(state: Pick<GameState, 'time' | 'season'>): number {
  return Math.min(Math.max(seasonDay(state.time, state.season.startDay), 1), SEASON_DAYS);
}

/** Bilanz einer Saison (aus den Saisonsummen und dem aktuellen Stand). */
export interface SeasonSummary {
  number: number;
  days: number;
  guests: number;
  ticketIncome: number;
  hutIncome: number;
  parkingIncome: number;
  hotelIncome: number;
  operationCost: number;
  interest: number;
  /** Einnahmen − Betrieb − Zinsen (Bau zählt nicht mit) */
  profit: number;
  balance: number;
  loan: number;
  /** Geld − Restschuld */
  finalCapital: number;
  /** Mittlere Zufriedenheit der Saison, 0 bis 100 */
  satisfaction: number;
  lifts: number;
  pistes: number;
}

export function buildSeasonSummary(state: GameState): SeasonSummary {
  const t = state.season.totals;
  const { balance, loan } = state.economy;
  return {
    number: state.season.number,
    days: t.days,
    guests: t.guests,
    ticketIncome: t.ticketIncome,
    hutIncome: t.hutIncome,
    parkingIncome: t.parkingIncome ?? 0,
    hotelIncome: t.hotelIncome ?? 0,
    operationCost: t.operationCost,
    interest: t.interest,
    profit: t.ticketIncome + t.hutIncome + (t.parkingIncome ?? 0) + (t.hotelIncome ?? 0) - t.operationCost - t.interest,
    balance,
    loan,
    finalCapital: balance - loan,
    satisfaction: t.days > 0 ? Math.round(t.satisfactionSum / t.days) : Math.round(state.satisfaction),
    lifts: state.lifts.length,
    pistes: state.pistes.length,
  };
}
