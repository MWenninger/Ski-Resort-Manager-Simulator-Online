// Nachtarbeit der Raupen: wie viel Pistenfläche je Nacht geschafft wird und welche Pisten zuerst drankommen.
// Reine Funktion, bitgleich deterministisch (nur Zustand und Id), kein Zufall. Kein Three.js, kein DOM.
import { CAT_METERS_PER_NIGHT, pisteInAnyGarageRange, pisteInGarageRange } from './garage';
import { polylineLength } from './geometry';
import { MAX_CONDITION, pisteCondition, WEAR_REFERENCE_WIDTH } from './piste-condition';
import type { Garage, Id, Piste } from './state';

/** Pisten ab diesem Zustand werden nicht mehr angefasst. */
export const GROOM_SKIP_FROM = 95;

/** Pistenmeter, die eine Raupe für eine ganze Piste braucht: Länge × Breite / Referenzbreite. */
export function groomWork(piste: Pick<Piste, 'points' | 'width'>): number {
  return (polylineLength(piste.points) * piste.width) / WEAR_REFERENCE_WIDTH;
}

export interface GroomingStep {
  pisteId: Id;
  /** Anteil der Piste, der geschafft wird (0 bis 1; 1 = ganz). */
  fraction: number;
  /** Punkte Zustand, die dazukommen (Fehlbetrag bis 100 × Anteil). */
  amount: number;
  /** Verbrauchte Pistenmeter. */
  meters: number;
}

export interface GroomingPlan {
  steps: GroomingStep[];
  /** Verbrauchte Pistenmeter insgesamt. */
  meters: number;
}

/**
 * Plant die Nacht: `cats` Raupen schaffen je CAT_METERS_PER_NIGHT Pistenmeter. Die schlechtesten Pisten kommen
 * zuerst (Zustand aufsteigend, bei Gleichstand nach Id). Eine Piste ganz zu präparieren kostet groomWork Meter;
 * reicht der Rest nicht, wird anteilig präpariert und die Nacht ist zu Ende. Pisten ab GROOM_SKIP_FROM bleiben unberührt.
 */
export function planGrooming(pistes: readonly Pick<Piste, 'id' | 'points' | 'width' | 'condition'>[], cats: number): GroomingPlan {
  const plan: GroomingPlan = { steps: [], meters: 0 };
  let budget = Math.max(0, cats) * CAT_METERS_PER_NIGHT;
  if (budget <= 0) return plan;
  const candidates = pistes
    .filter((p) => pisteCondition(p) < GROOM_SKIP_FROM)
    .sort((a, b) => pisteCondition(a) - pisteCondition(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const piste of candidates) {
    if (budget <= 1e-9) break;
    const work = Math.max(1e-6, groomWork(piste));
    const meters = Math.min(work, budget);
    const fraction = meters / work;
    plan.steps.push({ pisteId: piste.id, fraction, amount: (MAX_CONDITION - pisteCondition(piste)) * fraction, meters });
    plan.meters += meters;
    budget -= meters;
  }
  return plan;
}

/** Laufende Nummer aus einer Id („garage-10“ → 10), damit Garagen in Baureihenfolge drankommen; ohne Nummer 0. */
function idNumber(id: Id): number {
  const n = Number(id.slice(id.lastIndexOf('-') + 1));
  return Number.isFinite(n) ? n : 0;
}

type GroomPiste = Pick<Piste, 'id' | 'points' | 'width' | 'condition'>;
type GroomGarage = Pick<Garage, 'id' | 'position' | 'cats'>;

/** Garagen in der Reihenfolge der Nachtpflege: nach laufender Nummer der Id, bei Gleichstand nach Id. */
function groomingOrder<T extends Pick<Garage, 'id'>>(garages: readonly T[]): T[] {
  return [...garages].sort((a, b) => idNumber(a.id) - idNumber(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Eine Garage in der Nachtplanung: die Pisten, die sie noch frei vorfindet, und ihr Plan. */
interface GarageNight<G extends GroomGarage> {
  garage: G;
  /** In Reichweite und von keiner früheren Garage eingeplant (so sieht sie die Nachtpflege). */
  reachable: GroomPiste[];
  plan: GroomingPlan;
}

/**
 * Gemeinsamer Kern von `planGroomingForGarages` und `garageLoads`: Garagen kommen der Reihe nach dran, jede plant wie
 * `planGrooming` mit ihren Raupen auf den noch freien Pisten in ihrem Radius; eingeplante Pisten sind für spätere Garagen weg.
 */
function planNightByGarage<G extends GroomGarage>(pistes: readonly GroomPiste[], garages: readonly G[]): GarageNight<G>[] {
  const claimed = new Set<Id>();
  const nights: GarageNight<G>[] = [];
  for (const garage of groomingOrder(garages)) {
    if (garage.cats <= 0) {
      nights.push({ garage, reachable: [], plan: { steps: [], meters: 0 } });
      continue;
    }
    const reachable = pistes.filter((p) => !claimed.has(p.id) && pisteInGarageRange(p, garage));
    const plan = planGrooming(reachable, garage.cats);
    for (const step of plan.steps) claimed.add(step.pisteId);
    nights.push({ garage, reachable, plan });
  }
  return nights;
}

/**
 * Plant die Nacht für alle Garagen: Jede Garage mit Raupen bearbeitet nur Pisten in ihrem Arbeitsradius (Radius wächst mit
 * den Raupen, siehe `garageRadius`) und plant wie `planGrooming` mit ihren Raupen. Garagen kommen nach Id der Reihe
 * nach dran; eine Piste, die eine Garage schon eingeplant hat, wird nicht ein zweites Mal bearbeitet. Pisten außerhalb aller
 * Radien bleiben ungepflegt.
 */
export function planGroomingForGarages(pistes: readonly GroomPiste[], garages: readonly GroomGarage[]): GroomingPlan {
  const plan: GroomingPlan = { steps: [], meters: 0 };
  for (const night of planNightByGarage(pistes, garages)) {
    plan.steps.push(...night.plan.steps);
    plan.meters += night.plan.meters;
  }
  return plan;
}

// ---- Auslastung einer Garage ----

/** Auslastung einer Garage (reine Ableitung aus dem Zustand, nichts davon wird gespeichert). */
export interface GarageLoad {
  garageId: Id;
  cats: number;
  /** Pflegekapazität: Pistenmeter je Nacht (`Raupen × CAT_METERS_PER_NIGHT`). */
  capacity: number;
  /** Alle Pisten im Arbeitsradius (irgendein Teil genügt), in Reihenfolge der Pisten; auch die, die eine andere Garage zuerst bekommt. */
  covered: Id[];
  /**
   * Pisten, für die diese Garage zuständig ist: in Reichweite und von keiner Garage zuerst dran (Reihenfolge der
   * Nachtpflege) erreicht. Jede Piste gehört so höchstens einer Garage.
   */
  assigned: Id[];
  /** Pflegeaufwand (Pistenmeter) aller zugeteilten Pisten bei voller Abnutzung: Obergrenze des Bedarfs. */
  fullWork: number;
  /**
   * Bedarf der kommenden Nacht (Pistenmeter) nach heutigem Pistenzustand: Pisten unter `GROOM_SKIP_FROM`, die diese Garage
   * bei der Planung noch frei vorfindet. Genau das, was `planGroomingForGarages` dieser Garage vorlegt.
   */
  nightWork: number;
  /** Pistenmeter, die die Nachtpflege dieser Garage wirklich einplant (höchstens die Kapazität). */
  plannedWork: number;
  /** `nightWork / capacity` (0 ohne Raupe); über 1 reicht die Nacht nicht für alles. */
  load: number;
  /** `fullWork / capacity` (0 ohne Raupe): so voll wäre die Nacht, wenn alle Pisten Pflege bräuchten. */
  fullLoad: number;
}

/**
 * Auslastung jeder Garage, in der Reihenfolge der übergebenen Garagen. Die Zuteilung folgt der Nachtpflege
 * (`planGroomingForGarages`): Garagen kommen nach Id der Reihe nach dran, jede Piste wird höchstens einmal bearbeitet, und
 * Bedarf, den eine frühere Garage nicht mehr schafft, bleibt für die nächste Garage in Reichweite übrig.
 */
export function garageLoads(pistes: readonly GroomPiste[], garages: readonly GroomGarage[]): GarageLoad[] {
  const nights = planNightByGarage(pistes, garages);
  const staticClaimed = new Set<Id>();
  const byId = new Map<Id, GarageLoad>();
  for (const { garage, reachable, plan } of nights) {
    const capacity = Math.max(0, garage.cats) * CAT_METERS_PER_NIGHT;
    const covered = garage.cats > 0 ? pistes.filter((p) => pisteInGarageRange(p, garage)).map((p) => p.id) : [];
    const assigned = garage.cats > 0 ? pistes.filter((p) => !staticClaimed.has(p.id) && pisteInGarageRange(p, garage)) : [];
    for (const piste of assigned) staticClaimed.add(piste.id);
    const fullWork = assigned.reduce((sum, p) => sum + groomWork(p), 0);
    const nightWork = reachable.filter((p) => pisteCondition(p) < GROOM_SKIP_FROM).reduce((sum, p) => sum + groomWork(p), 0);
    byId.set(garage.id, {
      garageId: garage.id,
      cats: garage.cats,
      capacity,
      covered,
      assigned: assigned.map((p) => p.id),
      fullWork,
      nightWork,
      plannedWork: plan.meters,
      load: capacity > 0 ? nightWork / capacity : 0,
      fullLoad: capacity > 0 ? fullWork / capacity : 0,
    });
  }
  const result: GarageLoad[] = [];
  for (const garage of garages) {
    const load = byId.get(garage.id);
    if (load) result.push(load);
  }
  return result;
}

/** Pisten, die keine Garage (mit Raupe) erreicht: bekommen nie Pflege. */
export function pistesWithoutGarage<P extends Pick<Piste, 'points'>>(pistes: readonly P[], garages: readonly Pick<Garage, 'position' | 'cats'>[]): P[] {
  return pistes.filter((p) => !pisteInAnyGarageRange(p, garages));
}
