// Auswahlfenster nach Geld: Optionen, deren Kaufpreis das Konto übersteigt, werden ausgegraut
// (Klasse `is-unaffordable`, `aria-disabled`, Tooltip „Nicht genug Geld“). Sie bleiben wählbar: der Spieler soll Preis und
// Bauplatz sehen; abgelehnt wird erst beim Bau (Guard der Wirtschaft, src/economy/index.ts).
import type { Game } from '../core/game';

export const UNAFFORDABLE_TEXT = 'Nicht genug Geld';

/** Deckt der Kontostand den Preis? Dieselbe Regel wie der Guard der Wirtschaft (Preis höchstens Kontostand). */
export function isAffordable(cost: number, balance: number): boolean {
  return cost <= balance;
}

/**
 * Setzt Klasse, `aria-disabled` und Tooltip eines Knopfes nach dem Kontostand. Ist der Preis gedeckt, kehrt der Tooltip
 * zu `normalTitle` zurück (oder verschwindet, wenn es keinen gibt). Ändert nichts, was schon stimmt.
 */
export function applyAffordability(node: HTMLElement, cost: number, balance: number, normalTitle: string | null = null): void {
  const affordable = isAffordable(cost, balance);
  node.classList.toggle('is-unaffordable', !affordable);
  if (affordable) {
    node.removeAttribute('aria-disabled');
    if (normalTitle === null) node.removeAttribute('title');
    else if (node.title !== normalTitle) node.title = normalTitle;
  } else {
    node.setAttribute('aria-disabled', 'true');
    const title = normalTitle === null ? UNAFFORDABLE_TEXT : `${normalTitle} (${UNAFFORDABLE_TEXT})`;
    if (node.title !== title) node.title = title;
  }
}

/** Ruft `update(balance)` sofort und bei jeder Kontoänderung (Ereignis `moneyChanged`) auf; gibt die Abmeldung zurück. */
export function watchBalance(game: Game, update: (balance: number) => void): () => void {
  update(game.state.economy.balance);
  return game.events.on('moneyChanged', (event) => update(event.balance));
}
