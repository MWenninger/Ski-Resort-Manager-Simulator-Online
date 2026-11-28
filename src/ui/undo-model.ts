// Rückgängig-Knopf (rein): Sichtbarkeit, Tooltip, Meldung und Tastenkürzel aus dem Prüfergebnis `game.quote({ type: 'undoLastBuild' })`.
// Kein DOM; der Knopf selbst steht in `undo-button.ts`.
import type { Quote } from '../core/commands';
import { formatMoney } from '../core/format';

/** Was der Knopf anzeigt: sichtbar nur, solange Rückgängig möglich ist. */
export interface UndoButtonModel {
  visible: boolean;
  title: string;
  /** Erstattung in Euro (0 bei unsichtbar). */
  refund: number;
}

/** Knopfzustand aus der Prüfung: `cost` ist bei einer Erstattung negativ. */
export function undoButtonModel(quote: Quote): UndoButtonModel {
  if (!quote.ok) return { visible: false, title: '', refund: 0 };
  const refund = Math.max(0, -quote.cost);
  const money = refund > 0 ? `${formatMoney(refund)} werden voll erstattet` : 'nichts zu erstatten';
  return { visible: true, title: `Letzten Bau rückgängig machen: ${money} (Strg+Z oder Cmd+Z)`, refund };
}

/** Meldung nach dem Rückgängig: „Rückgängig: +130.000 € zurück“. */
export function undoToastText(refund: number): string {
  return refund > 0 ? `Rückgängig: +${formatMoney(refund)} zurück` : 'Rückgängig';
}

/** Ist das Tastenereignis Strg+Z bzw. Cmd+Z (ohne Umschalt und Alt)? */
export function isUndoKey(event: { code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return event.code === 'KeyZ' && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
}
