// Saisonwechsel: Befehl startNextSeason. Reine Simulation, kein DOM.
// Das Saisonende selbst löst tickDay (src/economy/day.ts) aus.
import { dayNumber, nextOpening, shiftGuestTimes } from '../core/day';
import type { CommandHandler } from '../core/game';
import { createDayAccumulator, createSeason } from '../core/state';
import { resetUsage } from './day';

/** Weitere Saison: alles bleibt (Gebiet, Geld, Schuld), Datum auf den 1. Januar, neue Saisonstatistik. */
export const startNextSeasonHandler: CommandHandler<'startNextSeason'> = {
  type: 'startNextSeason',
  quote: (ctx) =>
    ctx.state.season.ended ? { ok: true, cost: 0 } : { ok: false, cost: 0, reason: 'Die Saison läuft noch' },
  apply: (ctx) => {
    const { state } = ctx;
    // Die Nacht nach dem 29. Februar vergeht; der nächste Morgen ist der 1. Januar der neuen Saison.
    // Zeitstempel eventuell noch vorhandener Gäste springen mit (am Saisonende sind es keine, `tickDay` entfernt sie).
    const opening = nextOpening(state.time);
    shiftGuestTimes(state.guests, opening - state.time);
    state.time = opening;
    const startDay = dayNumber(state.time);
    state.season = createSeason(state.season.number + 1, startDay);
    resetUsage(state, state.time);
    state.economy.today = createDayAccumulator(startDay);
    ctx.events.emit({ type: 'seasonStarted', number: state.season.number });
    ctx.events.emit({ type: 'dayStarted', day: startDay });
    return undefined;
  },
};
