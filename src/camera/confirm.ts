// Rückfragen der Bau-Werkzeuge vor Handlungen, die sich nicht umkehren lassen und viel Geld bewegen (Abreißen teurer
// Anlagen, Landkauf). Reine Entscheidungen und Texte, kein DOM; den Dialog selbst öffnet die Sitzung über `ViewContext.confirm`.
import { formatMoney } from '../app/format';
import type { ConfirmRequest } from '../app/view';
import { blockLabel, parseBlockId } from '../core/land';
import { DEMOLISH_REFUND_RATE } from '../resort/rules';
import type { DemolishTarget } from './picking';

/**
 * Ab dieser Erstattung (Euro) fragt das Abreißen nach. Bei 25 % Erstattung entspricht das einem Neuwert von 40.000 €:
 * Hütten, Garagen, Hotels und die meisten Lifte fragen nach, kurze Pisten und Kleinkram nicht (ein Klick wie bisher).
 */
export const DEMOLISH_CONFIRM_REFUND = 10_000;

/** Braucht der Abriss mit dieser Erstattung (≥ 0) eine Rückfrage? */
export function demolishNeedsConfirm(refund: number): boolean {
  return refund >= DEMOLISH_CONFIRM_REFUND;
}

/** Dialog zum Abriss: Name, Erstattung und der Hinweis, dass er sich nicht rückgängig machen lässt. */
export function demolishConfirmRequest(target: Pick<DemolishTarget, 'name'>, refund: number): ConfirmRequest {
  const percent = Math.round(DEMOLISH_REFUND_RATE * 100);
  return {
    title: `${target.name} abreißen?`,
    text: `Du bekommst ${formatMoney(refund)} zurück (${percent} % der Baukosten). Der Abriss lässt sich nicht rückgängig machen.`,
    confirmLabel: 'Abreißen',
    cancelLabel: 'Abbrechen',
    danger: true,
  };
}

/** Dialog zum Landkauf: Block und Preis, „nicht umkehrbar“. */
export function landConfirmRequest(blockIdText: string, cost: number): ConfirmRequest {
  const block = parseBlockId(blockIdText);
  const name = block ? blockLabel(block.cx, block.rz) : 'Land';
  return {
    title: 'Land kaufen?',
    text: `${name}: Block kaufen für ${formatMoney(cost)}? Nicht umkehrbar.`,
    confirmLabel: 'Kaufen',
    cancelLabel: 'Abbrechen',
    danger: false,
  };
}
