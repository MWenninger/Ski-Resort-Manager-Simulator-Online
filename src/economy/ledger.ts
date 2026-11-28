// Buchführung: jede Buchung ändert Kontostand und Summen, landet in der Historie
// und wird als Ereignis gemeldet. Die Historie wird auf die letzten Spielstunden gekürzt.
import type { SimContext } from '../core/game';
import type { MoneyEntry, MoneyKind, MoneyReason } from '../core/state';

/** So lange (Spielsekunden) bleiben Buchungen in der Historie. */
export const HISTORY_SECONDS = 2 * 3600;
/** Ticketeinnahmen derselben Spielminute werden zu einem Eintrag zusammengefasst. */
const MERGE_BUCKET_SECONDS = 60;

/** Entfernt Einträge, die älter als HISTORY_SECONDS sind. */
export function pruneHistory(history: MoneyEntry[], now: number): void {
  let old = 0;
  while (old < history.length && (history[old]?.time ?? Infinity) < now - HISTORY_SECONDS) old++;
  if (old > 0) history.splice(0, old);
}

/** Hängt eine Buchung an; Tickets und Hütteneinnahmen in derselben Spielminute werden addiert. */
function addEntry(history: MoneyEntry[], entry: MoneyEntry): void {
  if (entry.reason === 'tickets' || entry.reason === 'huts' || entry.reason === 'parking') {
    const bucket = Math.floor(entry.time / MERGE_BUCKET_SECONDS);
    for (let i = history.length - 1; i >= 0; i--) {
      const other = history[i];
      if (!other || Math.floor(other.time / MERGE_BUCKET_SECONDS) !== bucket) break;
      if (other.reason === entry.reason) {
        other.amount += entry.amount;
        return;
      }
    }
  }
  history.push(entry);
}

/** Bucht einen Betrag (positiv = Einnahme, negativ = Ausgabe). */
export function book(ctx: SimContext, amount: number, reason: MoneyReason, kind?: MoneyKind): void {
  if (amount === 0 || !Number.isFinite(amount)) return;
  const economy = ctx.state.economy;
  economy.balance += amount;
  if (amount > 0) economy.totalIncome += amount;
  else economy.totalExpenses -= amount;
  addEntry(economy.history, { time: ctx.state.time, amount, reason });
  pruneHistory(economy.history, ctx.state.time);
  ctx.events.emit({ type: 'moneyChanged', balance: economy.balance, delta: amount, reason, ...(kind ? { kind } : {}) });
}
