// Reine Hilfen für die Anzeige: Summen der Historie und Geldtexte. Kein DOM.
import { formatMoney } from '../app/format';
import type { MoneyEntry } from '../core/state';

/** Zeitraum für „Einnahmen/Ausgaben pro Stunde“ in Spielsekunden. */
export const LAST_HOUR_SECONDS = 3600;

export interface MoneyFlow {
  /** Ticket-, Hütten- und Parkplatzeinnahmen, hochgerechnet auf eine Spielstunde (≥ 0) */
  income: number;
  /** Betriebskosten (alle Buchungen „operation“) pro Spielstunde als positive Zahl (≥ 0) */
  expenses: number;
}

/** Mindestlänge des Zeitfensters für die Hochrechnung auf eine Stunde (Spielsekunden). */
const MIN_WINDOW_SECONDS = 600;

/**
 * Laufende Einnahmen (Tickets) und Ausgaben (Betrieb der Lifte) pro Spielstunde, gerechnet über die
 * letzte Spielstunde bis `now`. Bau und Abriss zählen nicht mit, sie stehen im Kontostand. Beginnt die
 * Einnahme erst vor kurzem, gilt nur die Zeit seit der ersten Buchung (hochgerechnet auf eine Stunde).
 */
export function summarizeLastHour(history: readonly MoneyEntry[], now: number): MoneyFlow {
  let income = 0;
  let expenses = 0;
  let firstIncome = now;
  let firstExpense = now;
  for (const entry of history) {
    if (entry.time < now - LAST_HOUR_SECONDS || entry.time > now) continue;
    if (entry.reason === 'tickets' || entry.reason === 'huts' || entry.reason === 'parking') {
      income += entry.amount;
      firstIncome = Math.min(firstIncome, entry.time);
    } else if (entry.reason === 'operation') {
      expenses -= entry.amount;
      firstExpense = Math.min(firstExpense, entry.time);
    }
  }
  return { income: perHour(income, now - firstIncome), expenses: perHour(expenses, now - firstExpense) };
}

function perHour(sum: number, elapsed: number): number {
  return (sum * LAST_HOUR_SECONDS) / Math.min(LAST_HOUR_SECONDS, Math.max(MIN_WINDOW_SECONDS, elapsed));
}

/** Betrag mit Vorzeichen und echtem Minuszeichen: „+1.200 €“, „−612.000 €“. */
export function formatSignedMoney(euro: number): string {
  const rounded = Math.round(euro);
  if (rounded === 0) return formatMoney(0);
  return `${rounded < 0 ? '−' : '+'}${formatMoney(Math.abs(rounded))}`;
}
