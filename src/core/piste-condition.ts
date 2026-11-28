// Pistenzustand: 0 bis 100, 100 = frisch präpariert. Reine Funktionen, kein Three.js, kein DOM.
// Der Zustand sinkt mit jeder beendeten Abfahrt (Verschleiß), steigt über Nacht ein Stück von selbst und durch
// Pflege durch Raupen. Startwerte fürs Balancing.

import type { Piste } from './state';

/** Zustand einer neuen oder frisch präparierten Piste. */
export const MAX_CONDITION = 100;
/**
 * Verlust je beendeter Abfahrt (Punkte) auf einer Piste der Referenzbreite. Abgestimmt: eine Piste,
 * die den ganzen Skitag (8 Std.) voll belegt ist (`GUESTS_PER_UNIT` 8 je 100 m × 30 m, Tempo im Mittel ~5 m/s, also
 * rund 11.500 Abfahrten je 30 m Breite), verliert rund 40 Punkte und steht abends bei etwa 60. Weil eine Abfahrt die
 * ganze Länge befährt, hängt der Verlust je Fläche nur von der Breite ab; bei Strecken über mehrere Pisten zählt der
 * befahrene Anteil jeder Piste (`finishRun` in src/skiers/sim.ts). Vorher 0,006.
 */
export const WEAR_PER_RUN = 0.0035;
/** Referenzbreite (m): breitere Pisten verschleißen langsamer, schmalere schneller (Faktor Referenzbreite / Breite). */
export const WEAR_REFERENCE_WIDTH = 30;
/** Natürliche Erholung je Nacht (Neuschnee, Selbstglättung), (die Pflege übernehmen die Raupen, src/core/grooming.ts). */
export const NIGHT_RECOVERY = 5;

/** Stufen: gut ab GOOD_FROM, abgenutzt ab WORN_FROM, darunter schlecht. */
export const GOOD_FROM = 70;
export const WORN_FROM = 40;

/** Stimmungsverlust je Gast und Spielminute beim Fahren auf einer schlechten bzw. abgenutzten Piste. */
export const MOOD_BAD_PISTE_LOSS = 0.5;
export const MOOD_WORN_PISTE_LOSS = 0.15;

export type ConditionLevel = 'good' | 'worn' | 'bad';

function clampCondition(value: number): number {
  return Math.min(MAX_CONDITION, Math.max(0, value));
}

/** Zustand der Piste; Pisten ohne Wert (nur in Tests von Hand gebaut) gelten als frisch. */
export function pisteCondition(piste: Pick<Piste, 'condition'>): number {
  return piste.condition ?? MAX_CONDITION;
}

/** Verlust (Punkte) durch `runs` beendete Abfahrten auf einer Piste dieser Breite (`runs` darf gebrochen sein: befahrener Anteil). */
export function wearAmount(width: number, runs: number): number {
  return WEAR_PER_RUN * (WEAR_REFERENCE_WIDTH / Math.max(1, width)) * runs;
}

/** Senkt den Zustand um den Verschleiß von `runs` Abfahrten (nie unter 0) und gibt den neuen Wert zurück. */
export function wearPiste(piste: Pick<Piste, 'condition' | 'width'>, runs: number): number {
  piste.condition = clampCondition(pisteCondition(piste) - wearAmount(piste.width, runs));
  return piste.condition;
}

/** Hebt den Zustand um `amount` Punkte (höchstens 100) und gibt den neuen Wert zurück. */
export function groomPiste(piste: Pick<Piste, 'condition'>, amount: number): number {
  piste.condition = clampCondition(pisteCondition(piste) + amount);
  return piste.condition;
}

/** Stufe zum Zustand: gut (ab 70), abgenutzt (40 bis unter 70), schlecht (unter 40). */
export function conditionLevel(condition: number): ConditionLevel {
  if (condition >= GOOD_FROM) return 'good';
  if (condition >= WORN_FROM) return 'worn';
  return 'bad';
}

/** Anzeigetext zur Stufe. */
export function conditionLabel(level: ConditionLevel): string {
  return level === 'good' ? 'gut' : level === 'worn' ? 'abgenutzt' : 'schlecht';
}

/** Faktor auf das Gewicht der Piste bei der Wahl: 1 bei 100, 0,4 bei 0 (0,4 + 0,6 × Zustand / 100). */
export function conditionAppeal(condition: number): number {
  return 0.4 + 0.6 * (clampCondition(condition) / MAX_CONDITION);
}

/** Stimmungsverlust je Gast und Spielminute beim Fahren auf einer Piste in diesem Zustand. */
export function conditionMoodLoss(condition: number): number {
  const level = conditionLevel(condition);
  return level === 'bad' ? MOOD_BAD_PISTE_LOSS : level === 'worn' ? MOOD_WORN_PISTE_LOSS : 0;
}

/** Natürliche Erholung über Nacht für alle Pisten (höchstens 100). */
export function recoverOvernight(pistes: readonly Pick<Piste, 'condition'>[]): void {
  for (const piste of pistes) groomPiste(piste, NIGHT_RECOVERY);
}
