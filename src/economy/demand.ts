// Andrang: wie viele Gäste pro Spielstunde ins Gebiet kommen. Reine Funktionen
// ohne Zustand, damit sie sich einzeln testen und abstimmen lassen.
//
// Der Engpass bestimmt, wie viele Gäste das Gebiet „fasst“:
//   Liftseite  = LIFT_ARRIVALS_FACTOR × Σ Liftkapazität (Personen/Std. aller Lifte)
//   Pistenseite = PISTE_ARRIVALS_PER_METER × Σ Pistenmeter × Breite/30 m (nur Pisten, die an Lifte
//                 oder andere Pisten angebunden sind)
//   Zubringer-Grenze = FEEDER_ARRIVALS_FACTOR × Σ Kapazität der Zubringer-Lifte (dort steigen Neue ein)
//   Parkplatz-Grenze = Plätze × Gäste je Auto / mittlere Aufenthaltsdauer (nur mit Parkplatz)
//   Betten-Grenze = Betten / mittlere Aufenthaltsdauer (nur mit Hotels)
//   Mit Hotels übernachten rund 30 % der Gäste (LODGING_SHARE): Tagesgäste zählen gegen den Parkplatz, Hotelgäste gegen die
//   Betten; Ankünfte = min(Höchstandrang, min(Anteil Tag, Parkplatz) + min(Anteil Hotel, Betten)), siehe `overnightShare`.
//   Basis = min(Liftseite, Pistenseite, Zubringer-Grenze)
//   Ankünfte/Std. = Basis × Vielfalt (blau/rot/schwarz) × Preisfaktor × Zufriedenheitsfaktor × Pflegefaktor, höchstens MAX_ARRIVALS_PER_HOUR
//   Vielfalt = VARIETY_MIN + (1 − VARIETY_MIN) × Abdeckung; Abdeckung = Σ min(Anteil der Art, Zielanteil der Art)
//              über blau/rot/schwarz (Anteile nach gewichteten Pistenmetern, Ziel 40/40/20 %, siehe TARGET_DIFFICULTY_SHARES)
// Ohne Zubringer-Lift kommt niemand. Mehr Lifte ohne Pisten (oder umgekehrt) bringen also nichts.
//
// Beispiel (Preis 60 €, Zufriedenheit 75, alle Faktoren 1): ein 4er-Sessel (2.400 P/h) mit 1.200 m
// Piste (30 m): Lift 144, Piste 144 → 144 Gäste/Std. Drei 4er-Sessel mit vier Pisten à 1.200 m:
// Lift 432, Piste 576 → 432 Gäste/Std. (Vielfalt 0,88 bei je zwei blauen und roten Pisten: Abdeckung 0,4 + 0,4).
import { PISTE_LINK_RADIUS, withinConnectionRadius } from '../core/connect';
import { difficultySpec } from '../core/difficulty';
import { polylineLength } from '../core/geometry';
import { pisteCondition } from '../core/piste-condition';
import { closestPointOnPolyline } from '../core/polyline';
import { LODGING_SHARE, totalBeds } from '../core/hotel';
import { AVERAGE_STAY_HOURS, parkingGuestLimit } from '../core/parking';
import type { Difficulty, GameState, Piste } from '../core/state';

/** Bei diesem Ticketpreis ist der Preisfaktor 1. */
export const REFERENCE_TICKET_PRICE = 60;
/** Preisempfindlichkeit: je 70 € Mehrpreis sinkt der Andrang auf 1/e. Der Umsatz je Stunde ist dann bei 70 € am höchsten. */
export const PRICE_SENSITIVITY = 70;
export const PRICE_FACTOR_MIN = 0.1;
export const PRICE_FACTOR_MAX = 1.5;

/** Zufriedenheitsfaktor = SATISFACTION_BASE + SATISFACTION_SLOPE × Zufriedenheit / 100; bei der Startzufriedenheit 75 genau 1. */
export const SATISFACTION_BASE = 0.4;
export const SATISFACTION_SLOPE = 0.8;

/** Ankünfte pro Stunde je Person/Std. Liftkapazität (0,06 → 0,08, weil die Gäste seit dem halbierten Pistentempo weniger Fahrten je Stunde machen und die Lifte sonst nicht mehr voll werden). */
export const LIFT_ARRIVALS_FACTOR = 0.08;
/** Ankünfte pro Stunde je Meter Piste (30 m breit; breitere Pisten zählen anteilig mehr). Erhöht von 0,12 auf 0,16 im selben Verhältnis wie LIFT_ARRIVALS_FACTOR, damit Lift- und Pistengrenze zueinander passen wie vorher. */
export const PISTE_ARRIVALS_PER_METER = 0.16;
/** Obergrenze der Ankünfte je Person/Std. Zubringer-Kapazität. */
export const FEEDER_ARRIVALS_FACTOR = 0.25;
/** Standardbreite einer Piste in Metern (Bezug der Breitengewichtung). */
const REFERENCE_PISTE_WIDTH = 30;
/**
 * Obergrenze der Ankünfte pro Stunde (früher 1500, mit MAX_GUESTS 6000 auf 2400 erhöht). Bei etwa
 * 2,5 Stunden Aufenthalt sind das höchstens rund 6.000 Gäste gleichzeitig, so viele wie MAX_GUESTS (src/skiers/sim.ts)
 * und der volle Parkplatz (2.000 Plätze × 3 Gäste). Der Andrang läuft sanft darauf zu.
 */
export const MAX_ARRIVALS_PER_HOUR = 2400;
/**
 * Zielanteile der Pistenarten am Pistenangebot (gewichtete Meter). Passt zur Verteilung der Abfahrten bei freien
 * Pisten (etwa 40 % blau, 40 % rot, 20 % schwarz, siehe PISTE_PREFERENCE in src/skiers/network.ts). Inzwischen;
 * vorher zählte nur die Anzahl der vorhandenen Arten (0,4 / 0,75 / 0,9 / 1), viele blaue Pisten mit je einer
 * kleinen roten und schwarzen ergaben also schon den vollen Faktor.
 */
export const TARGET_DIFFICULTY_SHARES: Readonly<Record<Difficulty, number>> = { blue: 0.4, red: 0.4, black: 0.2 };
/** Vielfalt ohne angebundene Pisten (Abdeckung 0); bei voller Abdeckung ist der Faktor 1. */
export const VARIETY_MIN = 0.4;

/**
 * Pflegefaktor: schlecht gepflegte Pisten schrecken Gäste schon vor der Anreise ab (Ruf). Der Faktor hängt am
 * mittleren Pistenzustand (nach gewichteten Metern, nur angebundene Pisten): ab CONDITION_GOOD_MEAN 1, darunter linear
 * bis CONDITION_DEMAND_MIN bei Zustand 0.
 */
export const CONDITION_DEMAND_MIN = 0.75;
export const CONDITION_GOOD_MEAN = 70;

/** Zeitkonstante in Spielsekunden, mit der der Andrang dem Zielwert folgt. */
export const ARRIVAL_SMOOTHING_SECONDS = 300;

/** Preisfaktor: 1 beim Referenzpreis, darüber weniger, darunter etwas mehr. */
export function priceFactor(ticketPrice: number): number {
  const factor = Math.exp(-(ticketPrice - REFERENCE_TICKET_PRICE) / PRICE_SENSITIVITY);
  return Math.min(PRICE_FACTOR_MAX, Math.max(PRICE_FACTOR_MIN, factor));
}

/**
 * Faktor nach Vielfalt der Schwierigkeiten aus den (gewichteten) Pistenmetern je Art: VARIETY_MIN bei keiner Piste,
 * 1 bei einer Verteilung mindestens wie TARGET_DIFFICULTY_SHARES. Beispiele: nur blau 0,64; blau und rot je zur
 * Hälfte 0,88; 80 % blau, je 10 % rot und schwarz 0,76; 40/40/20 % 1.
 */
export function varietyFactor(metersByDifficulty: Readonly<Partial<Record<Difficulty, number>>>): number {
  const difficulties: readonly Difficulty[] = ['blue', 'red', 'black'];
  const total = difficulties.reduce((sum, d) => sum + Math.max(0, metersByDifficulty[d] ?? 0), 0);
  if (total <= 0) return VARIETY_MIN;
  let coverage = 0;
  for (const d of difficulties) coverage += Math.min(Math.max(0, metersByDifficulty[d] ?? 0) / total, TARGET_DIFFICULTY_SHARES[d]);
  return VARIETY_MIN + (1 - VARIETY_MIN) * Math.min(1, coverage);
}

/** Faktor aus der Zufriedenheit (0 bis 100). */
function satisfactionFactor(satisfaction: number): number {
  const value = Math.min(100, Math.max(0, satisfaction));
  return SATISFACTION_BASE + (SATISFACTION_SLOPE * value) / 100;
}

/**
 * Gewichtete Pistenmeter der angebundenen Pisten (an einer Bergstation oder an einer angebundenen Piste beginnend),
 * ihre Schwierigkeiten und die gewichteten Meter je Schwierigkeit.
 */
function connectedPiste(state: Pick<GameState, 'lifts' | 'pistes'>): {
  meters: number;
  difficulties: Set<Difficulty>;
  metersByDifficulty: Record<Difficulty, number>;
  /** Mittlerer Pistenzustand nach gewichteten Metern (100 ohne Pisten). */
  meanCondition: number;
} {
  const { attached, lengths } = attachedPistes(state);
  let meters = 0;
  let conditionSum = 0;
  const difficulties = new Set<Difficulty>();
  const metersByDifficulty: Record<Difficulty, number> = { blue: 0, red: 0, black: 0 };
  for (let i = 0; i < attached.length; i++) {
    const piste = attached[i];
    if (!piste) continue;
    const weighted = (lengths[i] ?? 0) * (piste.width / REFERENCE_PISTE_WIDTH);
    meters += weighted;
    conditionSum += weighted * pisteCondition(piste);
    metersByDifficulty[piste.difficulty] += weighted;
    difficulties.add(piste.difficulty);
  }
  return { meters, difficulties, metersByDifficulty, meanCondition: meters > 0 ? conditionSum / meters : 100 };
}

/**
 * Zwischenspeicher der angebundenen Pisten: Welche Pisten angebunden sind und wie lang sie sind, hängt nur von
 * der Lage der Lifte und Pisten ab (Schlüssel: Kennzahl daraus), nicht vom Zustand oder der Belegung. Die Wirtschaft
 * fragt den Andrang in jedem Simulationsschritt ab; Breite und Zustand werden weiter jedes Mal frisch gelesen.
 * Reiner Zwischenspeicher: das Ergebnis ist dasselbe wie die Neuberechnung.
 */
let attachedCache: { a: number; b: number; attached: Piste[]; lengths: number[]; pistes: readonly Piste[] } | null = null;

function geometryKey(state: Pick<GameState, 'lifts' | 'pistes'>): readonly [number, number] {
  let a = state.lifts.length * 7919 + state.pistes.length;
  let b = 0x9e3779b9;
  const mix = (v: number): void => {
    const n = Math.round(v * 10) | 0;
    a = (Math.imul(a ^ n, 0x01000193) + 0x7f4a7c15) | 0;
    b = (Math.imul(b, 31) + n) | 0;
  };
  for (const lift of state.lifts) {
    mix(lift.top.x);
    mix(lift.top.z);
    if (lift.middle) {
      mix(lift.middle.x);
      mix(lift.middle.z);
    } else mix(-1);
  }
  for (const piste of state.pistes) {
    mix(piste.points.length);
    for (const p of piste.points) {
      mix(p.x);
      mix(p.z);
    }
  }
  return [a, b];
}

function attachedPistes(state: Pick<GameState, 'lifts' | 'pistes'>): { attached: Piste[]; lengths: number[] } {
  const [ka, kb] = geometryKey(state);
  const cache = attachedCache;
  // Auch dieselben Piste-Objekte: ein anderes Spiel mit gleicher Lage soll nicht fremde Pisten (Zustand!) zurückgeben.
  if (cache && cache.a === ka && cache.b === kb && cache.pistes.length === state.pistes.length && cache.pistes.every((p, i) => p === state.pistes[i])) {
    return cache;
  }
  const pistes = state.pistes.filter((piste) => piste.points.length >= 2);
  const attached = new Set<Piste>();
  for (const piste of pistes) {
    const start = piste.points[0];
    // Angebunden an einer Bergstation oder an der Mittelstation einer Gondel (Ausstieg in der Mitte).
    if (start && state.lifts.some((lift) => withinConnectionRadius(lift.top, start) || (lift.middle !== undefined && withinConnectionRadius(lift.middle, start)))) {
      attached.add(piste);
    }
  }
  // Abzweige: Pisten, die auf einer angebundenen Piste beginnen (bis alles Erreichbare gefunden ist).
  let grew = true;
  while (grew) {
    grew = false;
    for (const piste of pistes) {
      const start = piste.points[0];
      if (!start || attached.has(piste)) continue;
      for (const other of attached) {
        const hit = closestPointOnPolyline(other.points, start);
        if (hit && hit.distance <= PISTE_LINK_RADIUS) {
          attached.add(piste);
          grew = true;
          break;
        }
      }
    }
  }
  const list = [...attached];
  const result = { a: ka, b: kb, attached: list, lengths: list.map((piste) => polylineLength(piste.points)), pistes: [...state.pistes] };
  attachedCache = result;
  return result;
}

/** Faktor aus dem mittleren Zustand der Pisten (0 bis 100): 1 ab CONDITION_GOOD_MEAN, darunter bis CONDITION_DEMAND_MIN. */
export function conditionDemandFactor(meanCondition: number): number {
  const share = Math.min(1, Math.max(0, meanCondition) / CONDITION_GOOD_MEAN);
  return CONDITION_DEMAND_MIN + (1 - CONDITION_DEMAND_MIN) * share;
}

/** Zustand, aus dem der Andrang berechnet wird. */
export type DemandState = Pick<GameState, 'lifts' | 'pistes' | 'economy' | 'satisfaction'> & Partial<Pick<GameState, 'parking' | 'difficulty' | 'hotels'>>;

/** Faktoren, die den Andrang gegenüber der Basis ändern (Schlüssel von `ArrivalsLimits.factors`). */
export type DemandFactorKey = 'variety' | 'price' | 'satisfaction' | 'condition' | 'difficulty';
/** Was den Andrang begrenzt: harte Bremsen, Mengen-Bremsen und Faktoren (ohne Schwierigkeitsgrad). */
export type ArrivalsLimiter = 'noFeeder' | 'parking' | 'beds' | 'max' | 'lift' | 'piste' | 'feeder' | Exclude<DemandFactorKey, 'difficulty'>;

/** Ein Faktor unter diesem Wert senkt den Andrang um mehr als 10 % und gilt als Bremse. */
export const FACTOR_LIMIT_THRESHOLD = 0.9;
/** Eine Mengen-Bremse gilt als Engpass, wenn die nächstenge Menge mindestens so viel größer ist (Faktor 1,1). */
export const QUANTITY_LIMIT_MARGIN = 1.1;

export interface ArrivalsLimits {
  /** Zielwert der Ankünfte pro Spielstunde (0 ohne Zubringer-Lift). */
  target: number;
  /** Mindestens ein Zubringer-Lift ist vorhanden. */
  hasFeeder: boolean;
  /** Mengen-Bremsen in Ankünften/Std. vor den Faktoren: Liftkapazität, Pistenlänge (angebunden), Zubringer-Kapazität. */
  liftLimit: number;
  pisteLimit: number;
  feederLimit: number;
  /** Die engste der drei Mengen-Bremsen. */
  bottleneck: 'lift' | 'piste' | 'feeder';
  /** min(liftLimit, pisteLimit, feederLimit). */
  base: number;
  factors: Record<DemandFactorKey, number>;
  /** base × alle Faktoren, vor Parkplatz und Höchstandrang. */
  demand: number;
  /** Ankünfte/Std., die der Parkplatz verkraftet (Infinity ohne Parkplatz). */
  parkingLimit: number;
  /**
   * Ankünfte/Std. von Hotelgästen, die die Betten verkraften (Infinity ohne Hotels). Mit Hotels bezieht sich
   * `parkingLimit` auf die Tagesgäste allein, `bedsLimit` auf die Hotelgäste allein.
   */
  bedsLimit: number;
  /** Anteil der Ankünfte, die Hotelgäste sind (0 ohne Hotels), nach den Bremsen von Parkplatz und Betten. */
  overnightShare: number;
  /** MAX_ARRIVALS_PER_HOUR. */
  maxLimit: number;
  /**
   * „Begrenzt durch“, wichtigstes zuerst; leer, wenn nichts deutlich bremst. Kappt Parkplatz, Betten oder Höchstandrang den
   * Wert, steht nur dieser darin; sonst die klar engste Mengen-Bremse (nächste Menge mindestens 10 % größer), danach die
   * Faktoren unter FACTOR_LIMIT_THRESHOLD, der kleinste zuerst. Der Schwierigkeitsgrad ist nicht beeinflussbar und fehlt hier.
   */
  limiters: ArrivalsLimiter[];
}

/**
 * Andrang mit Aufschlüsselung (einzige Quelle für `targetArrivalsPerHour`): Zielwert aus dem Angebot, alle Bremsen und
 * Faktoren und was begrenzt.
 */
export function arrivalsLimits(state: DemandState): ArrivalsLimits {
  const feeders = state.lifts.filter((lift) => lift.feeder);
  let liftCapacity = 0;
  let feederCapacity = 0;
  for (const lift of state.lifts) liftCapacity += lift.capacityPerMinute * 60;
  for (const lift of feeders) feederCapacity += lift.capacityPerMinute * 60;
  const { meters, metersByDifficulty, meanCondition } = connectedPiste(state);
  const liftLimit = LIFT_ARRIVALS_FACTOR * liftCapacity;
  const pisteLimit = PISTE_ARRIVALS_PER_METER * meters;
  const feederLimit = FEEDER_ARRIVALS_FACTOR * feederCapacity;
  const base = Math.min(liftLimit, pisteLimit, feederLimit);
  const factors: Record<DemandFactorKey, number> = {
    variety: varietyFactor(metersByDifficulty),
    price: priceFactor(state.economy.ticketPrice),
    satisfaction: satisfactionFactor(state.satisfaction),
    condition: conditionDemandFactor(meanCondition),
    difficulty: difficultySpec(state).demandFactor,
  };
  const demand = base * factors.variety * factors.price * factors.satisfaction * factors.condition * factors.difficulty;
  // Obergrenze durch den Parkplatz: so viele Ankünfte je Stunde füllen ihn bei durchschnittlichem Aufenthalt genau.
  const parkingLimit = state.parking ? parkingGuestLimit(state.parking) / AVERAGE_STAY_HOURS : Infinity;
  const maxLimit = MAX_ARRIVALS_PER_HOUR;
  const hasFeeder = feeders.length > 0;
  // Mit Hotels teilt sich der Andrang: Tagesgäste gegen den Parkplatz, Hotelgäste gegen die Betten.
  const hotels = state.hotels ?? [];
  const hasHotels = hotels.length > 0;
  const bedsLimit = hasHotels ? totalBeds(hotels) / AVERAGE_STAY_HOURS : Infinity;
  const nightWant = hasHotels ? demand * LODGING_SHARE : 0;
  const dayWant = demand - nightWant;
  const dayServed = Math.min(dayWant, parkingLimit);
  const nightServed = Math.min(nightWant, bedsLimit);
  const served = hasHotels ? dayServed + nightServed : Math.min(demand, parkingLimit);
  const target = hasFeeder ? Math.min(maxLimit, served) : 0;
  const overnightShare = hasHotels && served > 0 ? nightServed / served : 0;

  const bottleneck: ArrivalsLimits['bottleneck'] = feederLimit <= liftLimit && feederLimit <= pisteLimit ? 'feeder' : liftLimit <= pisteLimit ? 'lift' : 'piste';
  const quantities = { lift: liftLimit, piste: pisteLimit, feeder: feederLimit };
  const second = Math.min(...(['lift', 'piste', 'feeder'] as const).filter((k) => k !== bottleneck).map((k) => quantities[k]));

  const limiters: ArrivalsLimiter[] = [];
  if (!hasFeeder) {
    limiters.push('noFeeder');
  } else if (demand > target + 1e-9) {
    // Ein harter Deckel kappt. Ohne Hotels: der kleinere von Parkplatz und Höchstandrang. Mit Hotels: Höchstandrang, wenn er
    // die Summe kappt, sonst Parkplatz oder Betten, je nachdem, wo mehr Gäste fehlen.
    if (!hasHotels) limiters.push(parkingLimit < maxLimit ? 'parking' : 'max');
    else if (served > maxLimit) limiters.push('max');
    else limiters.push(dayWant - dayServed >= nightWant - nightServed ? 'parking' : 'beds');
  } else {
    if (second >= quantities[bottleneck] * QUANTITY_LIMIT_MARGIN) limiters.push(bottleneck);
    const weak = (['variety', 'price', 'satisfaction', 'condition'] as const).filter((k) => factors[k] < FACTOR_LIMIT_THRESHOLD);
    weak.sort((a, b) => factors[a] - factors[b]);
    limiters.push(...weak);
  }
  return { target, hasFeeder, liftLimit, pisteLimit, feederLimit, bottleneck, base, factors, demand, parkingLimit, bedsLimit, overnightShare, maxLimit, limiters };
}

/** Zielwert für Ankünfte pro Spielstunde aus dem aktuellen Angebot; 0 ohne Zubringer-Lift. */
export function targetArrivalsPerHour(state: DemandState): number {
  return arrivalsLimits(state).target;
}

/** Ein Schritt exponentiell vom aktuellen Wert zum Zielwert (springt nicht). */
export function smoothArrivals(current: number, target: number, dt: number): number {
  const next = current + (target - current) * (1 - Math.exp(-dt / ARRIVAL_SMOOTHING_SECONDS));
  return Math.abs(target - next) < 0.01 ? target : next;
}
