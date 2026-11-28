// Skitag in der Wirtschaft: Tageszähler, Tagesbilanz bei Betriebsschluss, Zinsen, Nachtsprung.
// Reine Simulation, kein DOM. Die Zeitfenster stehen in src/core/day.ts.
import {
  CLOSE_SECONDS,
  dayNumber,
  nextOpening,
  OPEN_SECONDS,
  secondsOfDay,
  shiftGuestTimes,
} from '../core/day';
import type { SimContext } from '../core/game';
import { difficultySpec } from '../core/difficulty';
import { garageDailyCost, totalCats } from '../core/garage';
import { HOTEL_NIGHT_PRICE, lodgedGuestCount } from '../core/hotel';
import { groomPiste, recoverOvernight } from '../core/piste-condition';
import { planGroomingForGarages } from '../core/grooming';
import { SEASON_DAYS, buildSeasonSummary, seasonDay } from '../core/season';
import { createDayAccumulator, createLiftUsage, type DaySummary, type GameState } from '../core/state';
import { dailyInterest } from './loan';
import { book } from './ledger';

/** So viele Tagesbilanzen bleiben im Zustand. */
export const MAX_DAY_HISTORY = 14;

/** Meldet Zuhörer an, die den laufenden Tag mitzählen (aus init). */
export function trackToday(ctx: SimContext): void {
  ctx.events.on('guestArrived', () => {
    ctx.state.economy.today.guests++;
  });
  ctx.events.on('moneyChanged', (event) => {
    const today = ctx.state.economy.today;
    const reason = event.reason;
    if (reason === 'tickets') today.ticketIncome += event.delta;
    else if (reason === 'huts') today.hutIncome += event.delta;
    else if (reason === 'parking') today.parkingIncome = (today.parkingIncome ?? 0) + event.delta;
    else if (reason === 'hotels') today.hotelIncome = (today.hotelIncome ?? 0) + event.delta;
    else if (reason === 'operation') today.operationCost -= event.delta;
    else if (reason === 'interest') today.interest -= event.delta;
  });
}

/** Schließt den laufenden Tag ab: Zinsen buchen, Bilanz speichern, Ereignis melden. */
function finishDay(ctx: SimContext): DaySummary {
  const economy = ctx.state.economy;
  const interest = dailyInterest(economy.loan);
  if (interest > 0) book(ctx, -interest, 'interest');
  const today = economy.today;
  const summary: DaySummary = {
    ...today,
    result: today.ticketIncome + today.hutIncome + (today.parkingIncome ?? 0) + (today.hotelIncome ?? 0) - today.operationCost - today.interest,
    balance: economy.balance,
    loan: economy.loan,
    satisfaction: Math.round(ctx.state.satisfaction),
  };
  economy.dayHistory.push(summary);
  const totals = ctx.state.season.totals;
  totals.days++;
  totals.guests += summary.guests;
  totals.ticketIncome += summary.ticketIncome;
  totals.hutIncome += summary.hutIncome;
  totals.parkingIncome = (totals.parkingIncome ?? 0) + (summary.parkingIncome ?? 0);
  totals.hotelIncome = (totals.hotelIncome ?? 0) + (summary.hotelIncome ?? 0);
  totals.operationCost += summary.operationCost;
  totals.interest += summary.interest;
  totals.satisfactionSum += summary.satisfaction ?? 0;
  while (economy.dayHistory.length > MAX_DAY_HISTORY) economy.dayHistory.shift();
  economy.today = createDayAccumulator(today.day + 1);
  ctx.events.emit({ type: 'dayEnded', summary });
  return summary;
}

/**
 * Ein Schritt der Tageslogik (nach den Gästen): bei Betriebsschluss Bilanz, danach sofort Nachtsprung auf
 * 8:30 des nächsten Tages. Die Gäste bleiben im Gebiet; ihre Zeitstempel springen mit, für sie vergeht keine
 * Zeit. Nur am Saisonende werden sie entfernt. Auch ein Spielstand, der in der Nacht vor 8:30 steht, springt auf 8:30.
 * Gibt true zurück, wenn die Zeit gesprungen ist.
 */
export function tickDay(ctx: SimContext): boolean {
  const { state } = ctx;
  if (state.season.ended) return false;
  const sod = secondsOfDay(state.time);
  if (sod >= CLOSE_SECONDS && state.economy.today.day === dayNumber(state.time)) {
    // Betriebskosten von Garagen und Raupen gehören in die Tagesbilanz; ohne Garage keine Buchung.
    const garageCost = garageDailyCost(state.garages) * difficultySpec(state).operatingCostFactor;
    if (garageCost > 0) {
      book(ctx, -garageCost, 'operation');
      const today = state.economy.today;
      today.garageCost = (today.garageCost ?? 0) + garageCost; // zusätzlich einzeln ausgewiesen (Teil von operationCost)
    }
    // Übernachtungen: jedes belegte Bett bringt HOTEL_NIGHT_PRICE; belegt ist es, solange sein Gast im Gebiet ist
    // (wer jetzt noch da ist, schläft im Hotel). Ohne Hotelgäste keine Buchung.
    const lodged = lodgedGuestCount(state.guests);
    if (lodged > 0) book(ctx, lodged * HOTEL_NIGHT_PRICE, 'hotels');
    finishDay(ctx);
  }
  const night = sod < OPEN_SECONDS;
  const closed = sod >= CLOSE_SECONDS;
  if (!night && !closed) return false;
  // Letzter Skitag der Saison vorbei: nicht in den nächsten Morgen springen, sondern anhalten; die Saison ist vorbei.
  if (closed && seasonDay(state.time, state.season.startDay) >= SEASON_DAYS) {
    for (const guest of state.guests.splice(0)) ctx.events.emit({ type: 'guestLeft', guestId: guest.id });
    endSeason(ctx);
    return false;
  }
  // Über Nacht erholen sich die Pisten ein Stück, danach präparieren die Raupen: schlechteste Pisten zuerst.
  recoverOvernight(state.pistes);
  groomOvernight(ctx);
  const opening = nextOpening(state.time);
  shiftGuestTimes(state.guests, opening - state.time);
  state.time = opening;
  // Die Zählung der Einstiege beginnt mit dem neuen Skitag von vorn; sonst läge die Auslastung wegen der Nachtlücke den
  // ganzen Vormittag zu niedrig (die Minuten-Puffer laufen auf der Zeit vor dem Sprung).
  resetUsage(state, opening);
  ctx.events.emit({ type: 'dayStarted', day: dayNumber(state.time) });
  return true;
}

/** Setzt die Einstiegs- und Abfahrtszählung aller Lifte und Pisten auf leer ab der Spielzeit `time` (neuer Skitag, neue Saison). */
export function resetUsage(state: GameState, time: number): void {
  for (const lift of state.lifts) lift.usage = createLiftUsage(time);
  for (const piste of state.pistes) if (piste.usage) piste.usage = createLiftUsage(time);
}

/** Nachtarbeit der Raupen: Plan aus `planGrooming`, dann Pisten anheben und das Ergebnis melden (nur mit Raupen). */
function groomOvernight(ctx: SimContext): void {
  const cats = totalCats(ctx.state.garages);
  if (cats <= 0) return;
  const plan = planGroomingForGarages(ctx.state.pistes, ctx.state.garages);
  for (const step of plan.steps) {
    const piste = ctx.state.pistes.find((p) => p.id === step.pisteId);
    if (piste) groomPiste(piste, step.amount);
  }
  ctx.events.emit({ type: 'pistesGroomed', meters: plan.meters, pistes: plan.steps.length, cats });
}

/** Saisonende: Spiel anhalten, Saisonbilanz melden. */
function endSeason(ctx: SimContext): void {
  const { state } = ctx;
  state.season.ended = true;
  if (state.speed !== 0) {
    state.speed = 0;
    ctx.events.emit({ type: 'speedChanged', speed: 0 });
  }
  ctx.events.emit({ type: 'seasonEnded', summary: buildSeasonSummary(state) });
}
