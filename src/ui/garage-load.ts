// Anzeige-Texte zur Auslastung einer Garage (reine Funktionen, kein DOM): Info-Fenster der Garage.
// Die Zahlen kommen aus `garageLoads` (src/core/grooming.ts) und folgen damit genau der Nachtpflege der Simulation.
import { pisteName } from '../core/names';
import type { GarageLoad } from '../core/grooming';
import type { Piste } from '../core/state';
import { NUMBER_FORMAT } from '../core/format';

export type RowLevel = 'low' | 'mid' | 'high';
export interface GarageRow {
  label: string;
  value: string;
  level?: RowLevel;
}

/** Ab dieser Auslastung heißt die Garage „ausgelastet“ (weitere Raupe bald sinnvoll). */
export const LOAD_BUSY_FROM = 0.8;
/** Über dieser Auslastung (Bedarf größer als Kapazität) bleibt Pflegebedarf liegen. */
export const LOAD_FULL_ABOVE = 1;
/** Höchstens so viele Pistennamen in einer Zeile. */
export const MAX_LISTED_PISTES = 5;

/** Aussage und Ampelstufe zur Auslastung der Nacht: reicht (grün), ausgelastet (gelb), zu knapp (rot). */
export function garageVerdict(load: Pick<GarageLoad, 'cats' | 'load'>): { text: string; level: RowLevel } {
  if (load.cats <= 0) return { text: 'keine Raupe, die Garage pflegt nichts', level: 'mid' };
  if (load.load > LOAD_FULL_ABOVE + 1e-9) return { text: 'zu knapp, weitere Raupe oder Garage nötig', level: 'high' };
  if (load.load >= LOAD_BUSY_FROM) return { text: 'ausgelastet, weitere Raupe oder Garage bald sinnvoll', level: 'mid' };
  return { text: 'reicht', level: 'low' };
}

function percent(share: number): string {
  return `${NUMBER_FORMAT.format(Math.round(share * 100))} %`;
}

/** Namen der Pisten, gekürzt auf `MAX_LISTED_PISTES` mit „…“. */
export function pisteNameList(pistes: readonly Pick<Piste, 'id' | 'name' | 'difficulty'>[]): string {
  const names = pistes.slice(0, MAX_LISTED_PISTES).map((p) => pisteName(p));
  return pistes.length > MAX_LISTED_PISTES ? `${names.join(', ')} …` : names.join(', ');
}

/**
 * Zeilen zur Auslastung einer Garage: Auslastung der kommenden Nacht, Pflegefläche (voller Aufwand), Pisten im Bereich
 * und Pisten ohne Garage in Reichweite. Immer vier Zeilen (das Info-Fenster hält die Zeilenzahl fest).
 */
export function garageLoadRows(load: GarageLoad, covered: readonly Piste[], uncovered: readonly Piste[]): GarageRow[] {
  const verdict = garageVerdict(load);
  const rows: GarageRow[] = [];
  if (load.cats <= 0) {
    rows.push({ label: 'Auslastung', value: `– (${verdict.text})`, level: verdict.level });
    rows.push({ label: 'Pflegefläche', value: '–' });
  } else {
    rows.push({ label: 'Auslastung', value: `${percent(load.load)} (${verdict.text})`, level: verdict.level });
    rows.push({
      label: 'Pflegefläche',
      value:
        load.fullLoad > LOAD_FULL_ABOVE + 1e-9
          ? `${percent(load.fullLoad)} der Nachtleistung: bei starker Abnutzung zu knapp`
          : `${percent(load.fullLoad)} der Nachtleistung`,
      level: load.fullLoad > LOAD_FULL_ABOVE + 1e-9 ? 'mid' : 'low',
    });
  }
  const others = load.covered.length - load.assigned.length;
  rows.push({
    label: 'Pisten im Bereich',
    value:
      covered.length === 0
        ? 'keine'
        : `${covered.length}: ${pisteNameList(covered)}${others > 0 ? ` (${others} davon pflegt zuerst eine andere Garage)` : ''}`,
  });
  rows.push({
    label: 'Ohne Garage',
    value: uncovered.length === 0 ? 'keine Piste' : `${uncovered.length} ${uncovered.length === 1 ? 'Piste' : 'Pisten'} ohne Garage in Reichweite: ${pisteNameList(uncovered)}`,
    level: uncovered.length === 0 ? 'low' : 'mid',
  });
  return rows;
}
