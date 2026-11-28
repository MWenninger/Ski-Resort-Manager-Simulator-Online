// Wirtschaft: Buchungen, Andrang (state.economy.arrivalsPerHour), Guard
// „nicht genug Geld“ und der Handler für den Ticketpreis. Reine Simulation, kein DOM.
//
// Geld wird hier gebucht, nicht bei den Anlagen: Lifte & Pisten melden nur
// Ereignisse (liftBuilt, liftUpgraded, pisteBuilt, pisteEdited, hutBuilt, hutUpgraded, hotelBuilt, hotelUpgraded, garageBuilt, catBought, catSold, parkingUpgraded, terrainShaped, landBought, demolished, buildUndone), die Gäste guestBoardedLift, hutVisited.
import type { Command, Quote } from '../core/commands';
import type { CommandGuard, CommandHandler, SimContext, SimModule, SimSystem } from '../core/game';
import { arrivalsLimits, smoothArrivals } from './demand';
import { isOpen } from '../core/day';
import { formatMoney } from '../core/format';
import { GUESTS_PER_CAR, PARKING_FEE, PARKING_OPERATING_COST_PER_HOUR } from '../core/parking';
import { totalHutOperatingCostPerHour } from '../core/huts';
import { hotelOperatingCostPerHour } from '../core/hotel';
import { LIFT_OPERATING_COST_PER_HOUR } from '../core/lifts';
import { difficultySpec } from '../core/difficulty';
import { tickDay, trackToday } from './day';
import { book, pruneHistory } from './ledger';
import { borrowHandler, repayHandler } from './loan';
import { startNextSeasonHandler } from './season';

export const DEFAULT_TICKET_PRICE = 60;
export const MIN_TICKET_PRICE = 10;
export const MAX_TICKET_PRICE = 200;

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
/** Gebucht wird einmal pro Spielminute, damit die Historie klein bleibt. */
const PARKING_OPERATING_COST_PER_MINUTE = PARKING_OPERATING_COST_PER_HOUR / MINUTES_PER_HOUR;

/** Lehnt Kommandos ab, die mehr kosten, als auf dem Konto liegt. Erstattungen gehen immer. */
const moneyGuard: CommandGuard = (ctx: SimContext, _command: Command, quote: Quote) => {
  if (quote.cost <= 0) return null;
  const { balance } = ctx.state.economy;
  if (balance < 0) return 'Konto im Minus – erst Geld verdienen';
  if (quote.cost > balance) return `Nicht genug Geld – es fehlen ${formatMoney(quote.cost - balance)}`;
  return null;
};

const ticketPriceHandler: CommandHandler<'setTicketPrice'> = {
  type: 'setTicketPrice',
  quote: (_ctx, command) => {
    const price = command.price;
    if (!Number.isFinite(price) || price < MIN_TICKET_PRICE || price > MAX_TICKET_PRICE) {
      return {
        ok: false,
        cost: 0,
        reason: `Ticketpreis nur zwischen ${MIN_TICKET_PRICE} € und ${MAX_TICKET_PRICE} €`,
      };
    }
    return { ok: true, cost: 0 };
  },
  apply: (ctx, command) => {
    ctx.state.economy.ticketPrice = Math.round(command.price);
    return undefined;
  },
};

export function createEconomyModule(): SimModule {
  /** Letzte Spielminute, für die Betriebskosten gebucht wurden. Beim Laden wird neu bei der aktuellen Zeit begonnen. */
  let lastOperatingMinute = 0;

  const system: SimSystem = {
    name: 'economy',
    tick(ctx, dt) {
      const { state } = ctx;
      const limits = arrivalsLimits(state);
      state.economy.arrivalsPerHour = smoothArrivals(state.economy.arrivalsPerHour, limits.target, dt);
      // Anteil der Hotelgäste an den Ankünften (nur mit Hotels; sonst bleibt das Feld unberührt).
      if ((state.economy.overnightShare ?? 0) !== limits.overnightShare) state.economy.overnightShare = limits.overnightShare;

      const minute = Math.floor(state.time / SECONDS_PER_MINUTE);
      if (minute > lastOperatingMinute) {
        const minutes = minute - lastOperatingMinute;
        lastOperatingMinute = minute;
        // Betriebskosten nur während der Öffnungszeit; nachts läuft nichts.
        if (isOpen(state.time - 1)) {
          const cost =
            state.lifts.reduce((sum, lift) => sum + LIFT_OPERATING_COST_PER_HOUR[lift.type], 0) / MINUTES_PER_HOUR +
            totalHutOperatingCostPerHour(state.huts) / MINUTES_PER_HOUR +
            (state.parking ? PARKING_OPERATING_COST_PER_MINUTE : 0) +
            hotelOperatingCostPerHour(state.hotels) / MINUTES_PER_HOUR;
          book(ctx, -cost * difficultySpec(state).operatingCostFactor * minutes, 'operation');
        }
        pruneHistory(state.economy.history, state.time);
      }

      // Betriebsschluss, Tagesbilanz, Nachtsprung; nach einem Sprung beginnt die Kostenzählung neu.
      if (tickDay(ctx)) lastOperatingMinute = Math.floor(state.time / SECONDS_PER_MINUTE);
    },
  };

  return {
    name: 'economy',
    init(ctx) {
      lastOperatingMinute = Math.floor(ctx.state.time / SECONDS_PER_MINUTE);
      trackToday(ctx);
      // Neue Saison: die Zeit ist über Nacht gesprungen, die Kostenzählung beginnt neu.
      ctx.events.on('seasonStarted', () => {
        lastOperatingMinute = Math.floor(ctx.state.time / SECONDS_PER_MINUTE);
      });
      ctx.events.on('liftBuilt', (event) => book(ctx, -event.cost, 'construction', 'lift'));
      ctx.events.on('pisteBuilt', (event) => book(ctx, -event.cost, 'construction', 'piste'));
      ctx.events.on('pisteEdited', (event) => {
        if (event.cost > 0) book(ctx, -event.cost, 'construction', 'piste');
      });
      // Ausbau eines Lifts (z. B. chair4 → chair6) wird wie ein Bau gebucht.
      ctx.events.on('liftUpgraded', (event) => book(ctx, -event.cost, 'construction', 'lift'));
      ctx.events.on('terrainShaped', (event) => book(ctx, -event.cost, 'construction', 'terraform'));
      ctx.events.on('parkingUpgraded', (event) => book(ctx, -event.cost, 'construction', 'parking'));
      // Hotels: Bau und Ausbau wie ein Bau; die Übernachtungen bucht `tickDay` bei Betriebsschluss.
      ctx.events.on('hotelBuilt', (event) => book(ctx, -event.cost, 'construction', 'hotel'));
      ctx.events.on('hotelUpgraded', (event) => book(ctx, -event.cost, 'construction', 'hotel'));
      // Landkauf (Kartenerweiterung): wie ein Bau gebucht.
      ctx.events.on('landBought', (event) => book(ctx, -event.cost, 'construction', 'land'));
      // Parkgebühr: ein Auto je GUESTS_PER_CAR Gäste, einmalig bei der Ankunft (nur mit Parkplatz).
      ctx.events.on('guestArrived', (event) => {
        // Hotelgäste kommen nicht mit dem Auto über den Parkplatz.
        if (event.hotelId !== undefined || !ctx.state.parking) return;
        // Der Bruchteil eines Autos steht im Zustand (economy.carCarry), damit Speichern und Laden nichts ändert.
        let carCarry = (ctx.state.economy.carCarry ?? 0) + 1 / GUESTS_PER_CAR;
        while (carCarry >= 1 - 1e-9) {
          carCarry -= 1;
          book(ctx, PARKING_FEE, 'parking');
        }
        ctx.state.economy.carCarry = carCarry;
      });
      // Garage und Raupen: Bau und Kauf wie ein Bau, Verkauf als Erlös.
      ctx.events.on('garageBuilt', (event) => book(ctx, -event.cost, 'construction', 'garage'));
      ctx.events.on('catBought', (event) => book(ctx, -event.cost, 'construction', 'garage'));
      ctx.events.on('catSold', (event) => book(ctx, event.refund, 'demolition', 'garage'));
      ctx.events.on('hutBuilt', (event) => book(ctx, -event.cost, 'construction', 'hut'));
      ctx.events.on('hutUpgraded', (event) => book(ctx, -event.cost, 'construction', 'hut'));
      // Hütteneinnahmen: der Gast zahlt beim Verlassen der Hütte.
      ctx.events.on('hutVisited', (event) => book(ctx, event.income, 'huts'));
      ctx.events.on('demolished', (event) => book(ctx, event.refund, 'demolition', event.kind));
      // Rückgängig: der bezahlte Betrag kommt voll zurück (gebucht wie eine Erstattung).
      ctx.events.on('buildUndone', (event) => book(ctx, event.refund, 'demolition', event.kind));
      // Das Ticket zahlt, wer wirklich zum ersten Mal in einen Lift steigt (nicht, wer gleich wieder geht).
      ctx.events.on('guestBoardedLift', (event) => {
        // Die Gäste melden die erste Fahrt selbst (die Suche in der Gästeliste kostete je Einstieg einen Durchlauf).
        const first = event.firstRide ?? ctx.state.guests.find((g) => g.id === event.guestId)?.runs === 0;
        if (first) book(ctx, ctx.state.economy.ticketPrice, 'tickets');
      });
    },
    systems: [system],
    handlers: [ticketPriceHandler, borrowHandler, repayHandler, startNextSeasonHandler],
    guards: [moneyGuard],
  };
}

export { LOAN_INTEREST_PER_DAY, LOAN_STEPS, dailyInterest } from './loan';
export { MAX_DAY_HISTORY } from './day';
