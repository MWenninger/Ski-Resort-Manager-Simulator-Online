// Aussehen einer Piste nach Zustand: reine Werte ohne Three.js, damit sie ohne Browser testbar sind.
// Gut = glatt hell, abgenutzt = leicht grau mit Rinnen, schlecht = dunkel, zerfahren mit Buckeln.
import { conditionLevel, type ConditionLevel } from '../core/piste-condition';

export interface PisteLook {
  /** Farbe des Schneestreifens (0xRRGGBB), vor der Tönung zur Schwierigkeitsfarbe. */
  snow: number;
  /** Stärke der Längsrinnen (0 = glatt): jede zweite Spalte wird um diesen Anteil dunkler. */
  groove: number;
  /** Stärke des zufälligen Farbrauschens je Punkt (0 = keins). */
  noise: number;
  /** Höhe der Buckel in Metern (0 = keine). */
  bump: number;
}

const LOOKS: Record<ConditionLevel, PisteLook> = {
  good: { snow: 0xf2f6fb, groove: 0, noise: 0, bump: 0 },
  worn: { snow: 0xd2d7dd, groove: 0.1, noise: 0.03, bump: 0 },
  bad: { snow: 0x9a9690, groove: 0.2, noise: 0.14, bump: 0.35 },
};

/** Darstellungswerte der Stufe. */
export function pisteLookForLevel(level: ConditionLevel): PisteLook {
  return LOOKS[level];
}

/** Darstellungswerte zum Zustand (0 bis 100). */
export function pisteLook(condition: number): PisteLook {
  return LOOKS[conditionLevel(condition)];
}
