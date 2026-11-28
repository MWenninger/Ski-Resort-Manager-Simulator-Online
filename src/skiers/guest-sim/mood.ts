// Stimmung und Zufriedenheit: Aufgeben, Stimmung ändern, Heimgehende, träge Zufriedenheit; aus sim.ts herausgelöst.
import type { SimContext } from '../../core/game';
import { isDescentId } from '../../core/lift-ids';
import { START_MOOD, type Guest } from '../../core/state';
import type { Network } from '../network';
import { walksTo } from './net-lookup';
import { GIVE_UP_PENALTY, SATISFACTION_SMOOTHING } from './tuning';

export function giveUp(ctx: SimContext, guest: Guest, reason: 'wait' | 'nothingSuitable'): void {
  ctx.state.satisfaction = Math.max(0, ctx.state.satisfaction - GIVE_UP_PENALTY);
  ctx.events.emit({ type: 'guestGaveUp', guestId: guest.id, reason, skill: guest.skill });
}

export function addMood(guest: Guest, delta: number): void {
  guest.mood = Math.min(100, Math.max(0, (guest.mood ?? START_MOOD) + delta));
}

/**
 * Heimgehende verlieren keine Stimmung wegen voller Lifte: Abreisende, Gäste an, in oder auf dem Weg zur Talfahrt und
 * Gäste nach ihrem Aufenthaltsende auf dem Weg (zu Fuß, in einer Schlange, im Lift; auf dem Talweg stehen sie auch
 * in Bergauf-Schlangen an). In Gebieten mit Talabfahrt betrifft das nur Gäste, deren Aufenthalt in Schlange oder Lift
 * endet (kleine Verschiebung der Zufriedenheit).
 */
export function headingHome(net: Network, guest: Guest, time: number): boolean {
  const a = guest.activity;
  if (a.kind === 'leaving') return true;
  if (a.kind === 'skiing' || a.kind === 'eating') return false;
  if (time >= guest.departAt) return true;
  if (a.kind === 'walking') return net.descents.some((d) => walksTo(d.lift.bottom, a.target));
  return isDescentId(a.liftId);
}

/**
 * Die Zufriedenheit folgt träge dem Durchschnitt der Stimmungen; ohne Gäste bleibt sie, wie sie ist. Inzwischen nur noch
 * alle LOAD_INTERVAL Spielsekunden (`seconds` vergangene Zeit, gleiche Zeitkonstante wie vorher je Sekunde).
 * `fullLoss`: Stimmungsverlust je Gast und Spielsekunde wegen voller Lifte (liftFullMoodLoss), trifft alle Gäste im Gebiet.
 */
export function updateSatisfaction(ctx: SimContext, net: Network, seconds: number, fullLoss: number): void {
  const guests = ctx.state.guests;
  if (guests.length === 0) return;
  let sum = 0;
  for (const guest of guests) {
    if (fullLoss > 0 && !headingHome(net, guest, ctx.state.time)) addMood(guest, -fullLoss * seconds);
    sum += guest.mood ?? START_MOOD;
  }
  const state = ctx.state;
  state.satisfaction += (sum / guests.length - state.satisfaction) * (1 - Math.exp(-seconds / SATISFACTION_SMOOTHING));
}
