// Gemeinsame Beschriftungstabellen der Oberfläche, rein und ohne DOM: Pistenfarben in den Formen, die die
// Fenster und Warnungen brauchen, und die Ampelstufen der Zeilenfarben. Die Zahlenformate stehen in `core/format.ts`,
// die Pistenart-Namen mit großem Anfangsbuchstaben in `core/names.ts` (`PISTE_NAME_LABELS`).
import { conditionLevel, type ConditionLevel } from '../core/piste-condition';
import type { Difficulty } from '../core/state';
import type { PisteTypeStatus } from '../skiers';

export { PISTE_NAME_LABELS as DIFFICULTY_LABELS } from '../core/names';

/** Ampelstufe einer Info-Zeile (Klasse `info-level-<stufe>` in panel.css). */
export type InfoLevel = 'low' | 'mid' | 'high';

/** Pistenfarbe als Wort in Texten wie „Piste (blau)“. */
export const DIFFICULTY_NAMES: Readonly<Record<Difficulty, string>> = { blue: 'blau', red: 'rot', black: 'schwarz' };
/** Pistenfarbe als Eigenschaftswort in Sätzen wie „baue eine blaue Piste“. */
export const DIFFICULTY_ADJECTIVES: Readonly<Record<Difficulty, string>> = { blue: 'blaue', red: 'rote', black: 'schwarze' };
/** Pistenfarbe als Eigenschaftswort am Satzanfang: „Blaue Pisten überfüllt“. */
export const DIFFICULTY_TITLES: Readonly<Record<Difficulty, string>> = { blue: 'Blaue', red: 'Rote', black: 'Schwarze' };

/** Ampelstufe der Zeilenfarbe zum Pistenzustand: gut grün, abgenutzt gelb, schlecht rot. */
export function conditionRowLevel(condition: number): InfoLevel {
  const level: ConditionLevel = conditionLevel(condition);
  return level === 'good' ? 'low' : level === 'worn' ? 'mid' : 'high';
}

/** Ampelstufe der Zeilenfarbe zur Auslastung einer Pistenart: ok grün, ausgelastet gelb, überfüllt rot. */
export function statusRowLevel(status: PisteTypeStatus): InfoLevel {
  return status === 'ok' ? 'low' : status === 'busy' ? 'mid' : 'high';
}
