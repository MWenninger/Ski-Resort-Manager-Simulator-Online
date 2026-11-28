// Feste Eigenschaften eines Gasts aus seiner Id, aus sim.ts herausgelöst.
import type { Guest, Id } from '../../core/state';
import { hashUnit } from '../../core/hash';
import { laneOffset, SWING_WAVELENGTH_MIN, SWING_WAVELENGTH_SPAN } from '../motion';
import { HUT_SHARE } from './tuning';

/**
 * Feste Eigenschaften eines Gasts aus seiner Id (hashUnit), einmal berechnet statt in jedem Schritt (hashUnit war
 * mit fünf Aufrufen je Abfahrer und Schritt einer der größten Posten). Reiner Cache: die Werte folgen nur aus der Id.
 */
export interface GuestTraits {
  readonly lane: number;
  readonly wavelength: number;
  readonly phase: number;
  /** Anteil in [0, 1) für das Grundtempo innerhalb der Spanne des Könnens. */
  readonly speedUnit: number;
  /** Kehrt der Gast in eine Hütte ein, wenn er hungrig ist (Anteil HUT_SHARE)? */
  readonly eatsAtHut: boolean;
}

/** Cache nach Gast-Objekt (WeakMap: verschwindet mit dem Gast, auch nach Laden neu aufgebaut). */
export const traitCache = new WeakMap<Guest, GuestTraits & { readonly id: Id }>();

function traitsFor(id: Id): GuestTraits {
  return {
    lane: hashUnit(id, 'lane') * 2 - 1,
    wavelength: SWING_WAVELENGTH_MIN + hashUnit(id, 'wave') * SWING_WAVELENGTH_SPAN,
    phase: hashUnit(id, 'phase') * Math.PI * 2,
    speedUnit: hashUnit(id, 'speed'),
    eatsAtHut: hashUnit(id, 'hut') < HUT_SHARE,
  };
}

export function guestTraits(guest: Guest): GuestTraits {
  const cached = traitCache.get(guest);
  // Die Id eines Gasts ändert sich nie; der Vergleich sichert den Cache trotzdem ab.
  if (cached && cached.id === guest.id) return cached;
  const traits = { ...traitsFor(guest.id), id: guest.id };
  traitCache.set(guest, traits);
  return traits;
}

/** Seitlicher Versatz in [-1, 1]: feste Spur je Gast plus sanfte Schwünge (`laneOffset` in motion.ts). */
export function offsetFromTraits(traits: GuestTraits, along: number): number {
  return laneOffset(traits.lane, traits.wavelength, traits.phase, along);
}
