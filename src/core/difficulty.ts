// Schwierigkeitsgrad der Wirtschaft: wird beim neuen Spiel gewählt und steht im Spielstand.
// „Leicht“ entspricht dem Stand vor 0.9.27. Alle Werte stehen in dieser Tabelle, damit sie leicht nachzustellen sind.
import type { GameState } from './state';

export type GameDifficulty = 'easy' | 'medium' | 'hard';

export interface DifficultySpec {
  label: string;
  /** Kurzbeschreibung für das Auswahlfenster. */
  description: string;
  /** Startkapital in Euro. */
  startBalance: number;
  /** Multiplikator auf alle Betriebskosten (Lifte, Hütten, Parkplatz, Garage). Zinsen bleiben gleich. */
  operatingCostFactor: number;
  /** Multiplikator auf den Andrang (Ankünfte je Stunde). */
  demandFactor: number;
  /** Höchste Restschuld in Euro. */
  loanLimit: number;
}

export const DIFFICULTIES: Readonly<Record<GameDifficulty, DifficultySpec>> = {
  easy: {
    label: 'Leicht',
    description: '2,5 Mio. € Startkapital, normale Betriebskosten und normaler Andrang, Kredit bis 3 Mio. €.',
    startBalance: 2_500_000,
    operatingCostFactor: 1,
    demandFactor: 1,
    loanLimit: 3_000_000,
  },
  medium: {
    label: 'Mittel',
    description: '2 Mio. € Startkapital, Betriebskosten +50 %, 15 % weniger Gäste, Kredit bis 2,5 Mio. €.',
    startBalance: 2_000_000,
    operatingCostFactor: 1.5,
    demandFactor: 0.85,
    loanLimit: 2_500_000,
  },
  hard: {
    label: 'Schwer',
    description: '1,5 Mio. € Startkapital, Betriebskosten +60 %, 25 % weniger Gäste, Kredit bis 2 Mio. €.',
    startBalance: 1_500_000,
    operatingCostFactor: 1.6,
    demandFactor: 0.75,
    loanLimit: 2_000_000,
  },
};

export const DEFAULT_DIFFICULTY: GameDifficulty = 'easy';
export const DIFFICULTY_ORDER: readonly GameDifficulty[] = ['easy', 'medium', 'hard'];

/** Werte des Schwierigkeitsgrads eines Spielstands (fehlt er, gilt „leicht“). */
export function difficultySpec(state: Partial<Pick<GameState, 'difficulty'>>): DifficultySpec {
  return DIFFICULTIES[state.difficulty ?? DEFAULT_DIFFICULTY];
}
