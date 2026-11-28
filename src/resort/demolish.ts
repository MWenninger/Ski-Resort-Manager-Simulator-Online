// Regeln für den Abriss (Ziel finden, Erstattung). Reine Funktionen ohne Three.js und DOM; der Handler steht in handlers.ts.
import { CAT_COST, CAT_SELL_RATE, GARAGE_COST } from '../core/garage';
import { hotelRefund } from '../core/hotel';
import { hutValue } from '../core/huts';
import { parkingRefund } from '../core/parking';
import type { Garage, Hotel, Hut, Id, Lift, ParkingLot, Piste } from '../core/state';
import type { Terrain } from '../core/terrain';
import { liftValue } from './lift-rules';
import { pisteCost } from './piste-rules';

/** Anteil der Baukosten, der beim Abriss erstattet wird. */
export const DEMOLISH_REFUND_RATE = 0.25;

// ---- Abriss ----

export type DemolishTarget =
  | { kind: 'lift'; lift: Lift }
  | { kind: 'piste'; piste: Piste }
  | { kind: 'hut'; hut: Hut }
  | { kind: 'garage'; garage: Garage }
  | { kind: 'hotel'; hotel: Hotel }
  | { kind: 'parking'; parking: ParkingLot };

/** Feste Id des Parkplatzes (es gibt nur einen). */
export const PARKING_ID = 'parking';

export function findTarget(
  lifts: readonly Lift[],
  pistes: readonly Piste[],
  targetId: Id,
  huts: readonly Hut[] = [],
  parking?: ParkingLot,
  garages: readonly Garage[] = [],
  hotels: readonly Hotel[] = [],
): DemolishTarget | null {
  if (targetId === PARKING_ID) return parking ? { kind: 'parking', parking } : null;
  const lift = lifts.find((l) => l.id === targetId);
  if (lift) return { kind: 'lift', lift };
  const piste = pistes.find((p) => p.id === targetId);
  if (piste) return { kind: 'piste', piste };
  const hut = huts.find((h) => h.id === targetId);
  if (hut) return { kind: 'hut', hut };
  const garage = garages.find((g) => g.id === targetId);
  if (garage) return { kind: 'garage', garage };
  const hotel = hotels.find((h) => h.id === targetId);
  if (hotel) return { kind: 'hotel', hotel };
  return null;
}

/** Erstattung in Euro (≥ 0): ein Viertel der neu berechneten Baukosten (Lift inkl. Mittelstation und Ausbau). */
export function demolishRefund(terrain: Terrain, target: DemolishTarget): number {
  if (target.kind === 'parking') return parkingRefund(target.parking);
  if (target.kind === 'hotel') return hotelRefund(target.hotel);
  // Garage: ein Viertel des Baupreises, dazu die Raupen zur Hälfte des Kaufpreises.
  if (target.kind === 'garage') {
    return Math.round(GARAGE_COST * DEMOLISH_REFUND_RATE) + Math.round(target.garage.cats * CAT_COST * CAT_SELL_RATE);
  }
  const cost =
    target.kind === 'lift'
      ? liftValue(terrain, target.lift)
      : target.kind === 'hut'
        ? hutValue(target.hut)
        : pisteCost(terrain, target.piste.points, target.piste.width);
  return Math.round(cost * DEMOLISH_REFUND_RATE);
}
