// Gemeinsame Lift-Werte ohne Abhängigkeit zu einem Modul: Betriebskosten je Typ und erlaubte Ausbauten.
// Preise, Kapazitäten und Längen je Typ stehen in `src/resort/rules.ts` (LIFT_TYPE_SPECS).
import type { LiftType } from './state';

/** Betriebskosten je Lift und Spielstunde in Euro (nur während der Öffnungszeit), nach Typ. */
export const LIFT_OPERATING_COST_PER_HOUR: Readonly<Record<LiftType, number>> = {
  drag: 500,
  chair4: 1200,
  chair6: 1600,
  chair8: 2000,
  gondola: 2800,
};

/** Erlaubte Ausbauten (upgradeLift): von welchem Typ auf welche Typen. Schlepplift und Gondel sind nicht ausbaubar. */
export const LIFT_UPGRADE_TARGETS: Readonly<Record<LiftType, readonly LiftType[]>> = {
  drag: [],
  chair4: ['chair6', 'chair8'],
  chair6: ['chair8'],
  chair8: [],
  gondola: [],
};
