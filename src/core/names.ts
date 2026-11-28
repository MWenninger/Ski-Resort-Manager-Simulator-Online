// Namen der Anlagen: Pisten „Blau 1“, „Rot 2“, Lifte „Sessellift 3“.
// Die laufende Nummer zählt je Art weiter (GameState.nameCounters) und wird nie neu vergeben.
// Reine Funktionen des Zustands, kein Three.js, kein DOM.
import { HUT_TYPE_SPECS } from './huts';
import type { Difficulty, GameState, Hut, HutType, Id, Lift, LiftType, Piste } from './state';

/** Längste erlaubte Länge eines Namens (nach dem Kürzen von Leerzeichen). */
export const MAX_NAME_LENGTH = 24;

export const LIFT_NAME_LABELS: Readonly<Record<LiftType, string>> = {
  drag: 'Schlepplift',
  chair4: 'Sessellift',
  chair6: 'Sessellift',
  chair8: 'Sessellift',
  gondola: 'Gondel',
};

export const PISTE_NAME_LABELS: Readonly<Record<Difficulty, string>> = { blue: 'Blau', red: 'Rot', black: 'Schwarz' };

/** Namensart der Garagen. */
export const GARAGE_NAME_LABEL = 'Garage';

/** Namensart der Hotels. */
export const HOTEL_NAME_LABEL = 'Hotel';

/** Namensart der Hütten je Typ („Berghütte“, „Gipfelrestaurant“). */
export function hutNameLabel(type: HutType): string {
  return HUT_TYPE_SPECS[type].name;
}

/** Zahl hinter dem Präfix der Id: 'lift-7' → '7'. */
export function idNumber(id: Id): string {
  return /-(\d+)$/.exec(id)?.[1] ?? id;
}

/** Namensart einer Piste: Farbe nach Schwierigkeit („Blau“). */
export function pisteNameLabel(difficulty: Difficulty): string {
  return PISTE_NAME_LABELS[difficulty];
}

/** Vergibt den nächsten Namen der Art `label` („Blau 3“) und zählt weiter. */
export function nextName(state: Pick<GameState, 'nameCounters'>, label: string): string {
  const counters = (state.nameCounters ??= {});
  const n = (counters[label] ?? 0) + 1;
  counters[label] = n;
  return `${label} ${n}`;
}

/**
 * Wechselt die Schwierigkeit einer Piste (Bearbeiten, Terraforming), folgt ein automatisch vergebener Name der neuen
 * Farbe („Blau 3“ → „Rot 5“, nächste freie Nummer). Eigene Namen des Spielers bleiben unverändert.
 */
export function renameForDifficulty(
  state: Pick<GameState, 'nameCounters'>,
  piste: Pick<Piste, 'name' | 'difficulty'>,
  oldDifficulty: Difficulty,
): void {
  if (piste.name === undefined || oldDifficulty === piste.difficulty) return;
  const pattern = new RegExp(`^${pisteNameLabel(oldDifficulty)} \\d+$`);
  if (pattern.test(piste.name)) piste.name = nextName(state, pisteNameLabel(piste.difficulty));
}

/** Name eines Lifts; ohne gespeicherten Namen aus Typ und Id-Nummer. */
export function liftName(lift: Pick<Lift, 'id' | 'type' | 'name'>): string {
  return lift.name ?? `${LIFT_NAME_LABELS[lift.type]} ${idNumber(lift.id)}`;
}

/** Name einer Piste; ohne gespeicherten Namen aus Farbe und Id-Nummer. */
export function pisteName(piste: Pick<Piste, 'id' | 'difficulty' | 'name'>): string {
  return piste.name ?? `${pisteNameLabel(piste.difficulty)} ${idNumber(piste.id)}`;
}

/** Name einer Hütte; ohne gespeicherten Namen aus Typ und Id-Nummer. */
export function hutName(hut: Pick<Hut, 'id' | 'name' | 'type'>): string {
  return hut.name ?? `${hutNameLabel(hut.type)} ${idNumber(hut.id)}`;
}

/** Prüft einen neuen Namen: gekürzt, nicht leer, höchstens MAX_NAME_LENGTH. Gibt den Namen oder null zurück. */
export function cleanName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, ' ');
  return name.length >= 1 && name.length <= MAX_NAME_LENGTH ? name : null;
}
