// Texte der Bau-Meldung (Toast oben mittig): „Gebaut: Sessellift 2 (−130.000 €)“.
// Reine Funktionen und die Tabelle Ereignis → Text an einer Stelle; Name und Betrag kommen aus den
// Ereignissen und dem Zustand, es wird nichts erfunden.
import { formatMoney } from '../app/format';
import type { EventOf } from '../core/events';
import { blockLabel, parseBlockId } from '../core/land';
import { hutName, liftName, pisteName } from '../core/names';
import type { GameState } from '../core/state';

/** Typografisches Minus, wie bei den Geld-Meldungen am Kontostand. */
const MINUS = '−';

/** `verb: name (−Preis)`; ohne Kosten (≤ 0) nur `verb: name`. */
export function costToastText(verb: string, name: string, cost: number): string {
  return cost > 0 ? `${verb}: ${name} (${MINUS}${formatMoney(cost)})` : `${verb}: ${name}`;
}

/** „Gebaut: Name (−Preis)“. */
export function builtToastText(name: string, cost: number): string {
  return costToastText('Gebaut', name, cost);
}

/** „Abgerissen: Name (+Erstattung)“; ohne Erstattung nur „Abgerissen: Name“. */
export function demolishedToastText(name: string, refund: number): string {
  return refund > 0 ? `Abgerissen: ${name} (+${formatMoney(refund)})` : `Abgerissen: ${name}`;
}

/** Teil des Spielzustands, aus dem die Namen der Anlagen stammen. */
export type ToastState = Pick<GameState, 'lifts' | 'pistes' | 'huts' | 'garages' | 'hotels'>;

/** Ereignisse, die eine Meldung „Gebaut/Ausgebaut/…“ auslösen. */
export type BuildToastEvent =
  | 'liftBuilt'
  | 'liftUpgraded'
  | 'pisteBuilt'
  | 'pisteEdited'
  | 'hutBuilt'
  | 'hutUpgraded'
  | 'garageBuilt'
  | 'hotelBuilt'
  | 'hotelUpgraded'
  | 'parkingUpgraded'
  | 'terrainShaped'
  | 'landBought';

type ToastTable = { [K in BuildToastEvent]: (state: ToastState, event: EventOf<K>) => string };

/**
 * Meldungstext je Bau-Ereignis. Der Zustand ist beim Ereignis schon fortgeschrieben, der Name steht also bereit; fehlt er,
 * steht die Art der Anlage da. Eine neue Anlagenart braucht hier genau einen Eintrag (und einen Namen in `BuildToastEvent`).
 */
export const BUILD_TOAST_TEXTS: ToastTable = {
  liftBuilt: (state, e) => builtToastText(nameOr(state.lifts.find((l) => l.id === e.liftId), liftName, 'Lift'), e.cost),
  liftUpgraded: (state, e) => costToastText('Ausgebaut', nameOr(state.lifts.find((l) => l.id === e.liftId), liftName, 'Lift'), e.cost),
  pisteBuilt: (state, e) => builtToastText(nameOr(state.pistes.find((p) => p.id === e.pisteId), pisteName, 'Piste'), e.cost),
  pisteEdited: (state, e) => costToastText('Geändert', nameOr(state.pistes.find((p) => p.id === e.pisteId), pisteName, 'Piste'), e.cost),
  hutBuilt: (state, e) => builtToastText(nameOr(state.huts.find((h) => h.id === e.hutId), hutName, 'Hütte'), e.cost),
  hutUpgraded: (state, e) =>
    costToastText('Ausgebaut', `${nameOr(state.huts.find((h) => h.id === e.hutId), hutName, 'Hütte')} auf ${e.seats} Plätze`, e.cost),
  garageBuilt: (state, e) => builtToastText(state.garages.find((g) => g.id === e.garageId)?.name ?? 'Garage', e.cost),
  hotelBuilt: (state, e) => builtToastText(state.hotels.find((h) => h.id === e.hotelId)?.name ?? 'Hotel', e.cost),
  hotelUpgraded: (state, e) =>
    costToastText('Ausgebaut', `${state.hotels.find((h) => h.id === e.hotelId)?.name ?? 'Hotel'} auf ${e.beds} Betten`, e.cost),
  parkingUpgraded: (_state, e) => costToastText('Ausgebaut', `Parkplatz auf ${e.capacity} Plätze`, e.cost),
  terrainShaped: (_state, e) => costToastText('Geformt', 'Gelände', e.cost),
  landBought: (_state, e) => {
    const block = parseBlockId(e.blockId);
    return costToastText('Gekauft', block ? blockLabel(block.cx, block.rz) : 'Land', e.cost);
  },
};

/** Alle Ereignis-Typen der Tabelle (für die Anmeldung). */
export const BUILD_TOAST_EVENTS = Object.keys(BUILD_TOAST_TEXTS) as BuildToastEvent[];

function nameOr<T>(item: T | undefined, nameOf: (item: T) => string, fallback: string): string {
  return item ? nameOf(item) : fallback;
}
