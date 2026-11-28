// Bankkredit: Kommandos borrow und repay. Reine Simulation, kein DOM.
// Aufnehmen erhöht Kontostand und Restschuld (keine Einnahme, kommt nicht in die Summen),
// Tilgen kostet Kontostand (Quote.cost = Betrag, deshalb greift der Guard „Nicht genug Geld“).
// Zinsen bucht die Tagesabrechnung (src/economy/day.ts) als Ausgabe 'interest'.
import { difficultySpec } from '../core/difficulty';
import type { CommandHandler } from '../core/game';

/** Zinssatz pro Skitag auf die Restschuld (0,5 %), gebucht bei Betriebsschluss. */
export const LOAN_INTEREST_PER_DAY = 0.005;
/** Beträge der Knöpfe im Kredit-Fenster. */
export const LOAN_STEPS: readonly number[] = [100_000, 500_000, 1_000_000];

/** Zins für einen Tag auf die aktuelle Restschuld, auf ganze Euro gerundet. */
export function dailyInterest(loan: number): number {
  return Math.round(loan * LOAN_INTEREST_PER_DAY);
}

function validAmount(amount: number): boolean {
  return Number.isFinite(amount) && amount >= 1;
}

export const borrowHandler: CommandHandler<'borrow'> = {
  type: 'borrow',
  quote: (ctx, command) => {
    if (!validAmount(command.amount)) return { ok: false, cost: 0, reason: 'Ungültiger Betrag' };
    const amount = Math.round(command.amount);
    if (ctx.state.economy.loan + amount > difficultySpec(ctx.state).loanLimit) {
      return { ok: false, cost: 0, reason: 'Kreditrahmen der Bank erreicht' };
    }
    return { ok: true, cost: 0 };
  },
  apply: (ctx, command) => {
    const amount = Math.round(command.amount);
    const economy = ctx.state.economy;
    economy.balance += amount;
    economy.loan += amount;
    ctx.events.emit({ type: 'moneyChanged', balance: economy.balance, delta: amount, reason: 'loan' });
    ctx.events.emit({ type: 'loanChanged', loan: economy.loan, delta: amount });
    return undefined;
  },
};

export const repayHandler: CommandHandler<'repay'> = {
  type: 'repay',
  quote: (ctx, command) => {
    if (!validAmount(command.amount)) return { ok: false, cost: 0, reason: 'Ungültiger Betrag' };
    const amount = Math.round(command.amount);
    if (amount > ctx.state.economy.loan) return { ok: false, cost: 0, reason: 'Mehr als die Restschuld' };
    return { ok: true, cost: amount };
  },
  apply: (ctx, command) => {
    const amount = Math.round(command.amount);
    const economy = ctx.state.economy;
    economy.balance -= amount;
    economy.loan -= amount;
    ctx.events.emit({ type: 'moneyChanged', balance: economy.balance, delta: -amount, reason: 'loan' });
    ctx.events.emit({ type: 'loanChanged', loan: economy.loan, delta: -amount });
    return undefined;
  },
};
