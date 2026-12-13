// Gemeinsame Hütten-Werte, die Gäste (src/skiers/), Wirtschaft (src/economy/) und Oberfläche (src/ui/) brauchen.
// Zwei Hüttentypen: die klassische Berghütte (überall, in drei Größen ausbaubar) und das Gipfelrestaurant (nur über der
// Baumgrenze, fest 120 Plätze). Jede Hütte hat Sitzplätze: Sind sie belegt, kehren vorbeifahrende Gäste nicht ein.
// Die Bau-Regeln stehen in src/resort/huts.ts, die Ortsregel des Typs (Baumgrenze) prüft `hutTypeRule` aus diesem Modul.
// Reine Funktionen und Konstanten, kein Three.js, kein DOM.
import { CLOSE_SECONDS, OPEN_SECONDS } from './day';
import { HUT_DOOR_OFFSET, LODGE_DEPTH, SUMMIT_DEPTH } from './building-dims';
import type { Hut, HutType, Vec2 } from './state';

/** Gäste kehren ein, wenn die Hütte höchstens so weit (m) von ihrer Abfahrt entfernt ist. */
export const HUT_REACH = 60;

/** Wo ein Typ stehen darf. */
export type HutPlacement = 'anywhere' | 'aboveTreeLine';

/** Feste Werte eines Hüttentyps (Preise sind nicht einstellbar). Listen gelten je Ausbaustufe (Index 0 = Stufe 1). */
export interface HutTypeSpec {
  /** Anzeigename und Namensart („Berghütte“ → „Berghütte 1“). */
  readonly name: string;
  /** Baupreis in Euro (Stufe 1). */
  readonly cost: number;
  /** Preis je Ausbaustufe in Euro; 0 = nicht ausbaubar. */
  readonly upgradeCost: number;
  /** Sitzplätze je Stufe (die Länge ist die Zahl der Stufen). */
  readonly seats: readonly number[];
  /** Betriebskosten je Spielstunde in Euro je Stufe (nur während des Skitags). */
  readonly operatingCostPerHour: readonly number[];
  /** Ein Gast gibt so viel aus (Euro). */
  readonly spend: number;
  /** Aufenthalt in Spielsekunden (von, bis). */
  readonly stay: readonly [number, number];
  /** Wo der Typ stehen darf. */
  readonly placement: HutPlacement;
  /** Ablehnungsgrund, wenn der Typ am Standort nicht erlaubt ist; null ohne Ortsregel. */
  readonly placementReason: string | null;
  /** Radius (m) der baumfreien Fläche um die Hütte je Stufe (das Modell wächst mit der Stufe). */
  readonly clearingRadius: readonly number[];
}

const MINUTE = 60;

export const HUT_TYPE_SPECS: Readonly<Record<HutType, HutTypeSpec>> = {
  lodge: {
    name: 'Berghütte',
    cost: 150_000,
    upgradeCost: 100_000,
    seats: [40, 80, 120],
    operatingCostPerHour: [300, 450, 600],
    spend: 15,
    stay: [15 * MINUTE, 30 * MINUTE],
    placement: 'anywhere',
    placementReason: null,
    clearingRadius: [13, 15, 17],
  },
  summit: {
    name: 'Gipfelrestaurant',
    cost: 600_000,
    upgradeCost: 0,
    seats: [120],
    operatingCostPerHour: [900],
    spend: 30,
    stay: [30 * MINUTE, 45 * MINUTE],
    placement: 'aboveTreeLine',
    placementReason: 'Gipfelrestaurant nur über der Baumgrenze',
    clearingRadius: [13],
  },
};

/** Alle Typen in der Reihenfolge des Auswahlfensters. */
export const HUT_TYPES: readonly HutType[] = ['lodge', 'summit'];

/** Typ, der gilt, wenn ein Kommando keinen nennt (und die Vorauswahl im Werkzeug). */
export const DEFAULT_HUT_TYPE: HutType = 'lodge';

/** Dauer des Skitags in Spielstunden (Öffnung bis Betriebsschluss), Grundlage des Gewinn-Richtwerts. */
export const HUT_DAY_HOURS = (CLOSE_SECONDS - OPEN_SECONDS) / 3600;

export function hutSpec(type: HutType): HutTypeSpec {
  return HUT_TYPE_SPECS[type];
}

/** Wert der Stufe `level` (1-basiert) aus einer Liste je Stufe; Stufen außerhalb werden auf den gültigen Bereich begrenzt. */
function perLevel(values: readonly number[], level: number): number {
  const index = Math.min(Math.max(Math.round(level), 1), values.length) - 1;
  return values[index] ?? values[0] ?? 0;
}

/** Zahl der Stufen des Typs (Berghütte 3, Gipfelrestaurant 1). */
export function hutMaxLevel(type: HutType): number {
  return HUT_TYPE_SPECS[type].seats.length;
}

/** Baupreis (Euro). */
export function hutCost(type: HutType): number {
  return HUT_TYPE_SPECS[type].cost;
}

/** Preis des Ausbaus auf die nächste Stufe (Euro); 0, wenn der Typ nicht ausbaubar ist. */
export function hutUpgradeCost(type: HutType): number {
  return HUT_TYPE_SPECS[type].upgradeCost;
}

/** Gesamt investierte Summe (Bau plus alle Ausbauten) in Euro; Grundlage der Abriss-Erstattung. */
export function hutValue(hut: Pick<Hut, 'type' | 'level'>): number {
  const level = Math.min(Math.max(Math.round(hut.level), 1), hutMaxLevel(hut.type));
  return hutCost(hut.type) + (level - 1) * hutUpgradeCost(hut.type);
}

/** Sitzplätze der Hütte auf Stufe `level`. */
export function hutSeats(type: HutType, level: number = 1): number {
  return perLevel(HUT_TYPE_SPECS[type].seats, level);
}

/** Zusätzliche Plätze, die der Ausbau von Stufe `level` auf die nächste bringt; 0 auf der letzten Stufe. */
export function hutUpgradeSeats(type: HutType, level: number): number {
  if (level >= hutMaxLevel(type)) return 0;
  return hutSeats(type, level + 1) - hutSeats(type, level);
}

/** Betriebskosten je Spielstunde (Euro) auf Stufe `level`. */
export function hutOperatingCostPerHour(type: HutType, level: number = 1): number {
  return perLevel(HUT_TYPE_SPECS[type].operatingCostPerHour, level);
}

/** Summe der Betriebskosten aller Hütten je Spielstunde (Euro). */
export function totalHutOperatingCostPerHour(huts: readonly Pick<Hut, 'type' | 'level'>[]): number {
  let sum = 0;
  for (const hut of huts) sum += hutOperatingCostPerHour(hut.type, hut.level);
  return sum;
}

/** Ausgabe je Gast (Euro). */
export function hutSpend(type: HutType): number {
  return HUT_TYPE_SPECS[type].spend;
}

/** Aufenthalt in Spielsekunden (von, bis). */
export function hutStayRange(type: HutType): readonly [number, number] {
  return HUT_TYPE_SPECS[type].stay;
}

/** Ist die Hütte voll? `eating` ist die Zahl der Gäste, die gerade bei ihr einkehren (auch die auf dem Weg zum Platz). */
export function hutIsFull(hut: Pick<Hut, 'type' | 'level'>, eating: number): boolean {
  return eating >= hutSeats(hut.type, hut.level);
}

/**
 * Gewinn-Richtwert je Skitag bei voller Hütte (Euro, gerundet): Plätze × (Skitag ÷ mittlerer Aufenthalt) × Ausgabe je
 * Gast − Betriebskosten über den Skitag. Ein fester Richtwert für das Auswahlfenster, keine Vorhersage: Wie voll die
 * Hütte wirklich wird, hängt von den Gästen ab.
 */
export function hutDailyProfit(type: HutType, level: number = 1): number {
  const spec = HUT_TYPE_SPECS[type];
  const meanStay = (spec.stay[0] + spec.stay[1]) / 2;
  const turnsPerDay = (HUT_DAY_HOURS * 3600) / meanStay;
  const revenue = hutSeats(type, level) * turnsPerDay * spec.spend;
  return Math.round(revenue - hutOperatingCostPerHour(type, level) * HUT_DAY_HOURS);
}

/** Typ der Hütte mit der Id `hutId`; unbekannt = Berghütte (z. B. wenn sie gerade abgerissen wurde). */
export function hutTypeById(huts: readonly Pick<Hut, 'id' | 'type'>[], hutId: string): HutType {
  return huts.find((h) => h.id === hutId)?.type ?? DEFAULT_HUT_TYPE;
}

/** Baumfreie Fläche (Radius in m) um eine Hütte dieses Typs auf Stufe `level`. */
export function hutClearingRadius(type: HutType, level: number = 1): number {
  return perLevel(HUT_TYPE_SPECS[type].clearingRadius, level);
}

/**
 * Prüft die Ortsregel des Typs: `aboveTreeLine` (Höhe des Standorts mindestens `treeLine`).
 * Gibt den Ablehnungsgrund oder null zurück.
 */
export function hutTypeRule(type: HutType, site: { height: number; treeLine: number }): string | null {
  const spec = HUT_TYPE_SPECS[type];
  if (spec.placement === 'aboveTreeLine' && site.height < site.treeLine) return spec.placementReason;
  return null;
}

/**
 * Eingang der Hütte: Punkt unmittelbar vor der Haustür auf der Veranda bzw. Terrasse (Front +z, gedreht wie die Hütte; kein
 * Zustandsfeld, aus Lage, Drehung und Typ abgeleitet). Hier gehen Gäste bei der Einkehr hinein und kommen wieder heraus.
 */
export function hutDoor(hut: Pick<Hut, 'position' | 'rotation' | 'type'>): Vec2 {
  const rotation = hut.rotation ?? 0;
  const front = (hut.type === 'summit' ? SUMMIT_DEPTH : LODGE_DEPTH) / 2 + HUT_DOOR_OFFSET;
  return { x: hut.position.x + Math.sin(rotation) * front, z: hut.position.z + Math.cos(rotation) * front };
}
