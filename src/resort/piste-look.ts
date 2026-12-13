// Aussehen einer Piste nach Zustand: reine Werte ohne Three.js, damit sie ohne Browser testbar sind.
// Gut = glatt hell, abgenutzt = leicht grau mit Rinnen, schlecht = dunkel, zerfahren mit Buckeln. Auf „niedrig“ wirkt nur `snow`
// (Vertexfarbe), die Muster zeichnet der Pisten-Shader auf „mittel“ und „hoch“ (`piste-shader.ts`).
import { conditionLevel, type ConditionLevel } from '../core/piste-condition';

export interface PisteLook {
  /** Farbe des Schneestreifens (0xRRGGBB), vor der Tönung zur Schwierigkeitsfarbe. */
  snow: number;
  /** Stärke der Rinnen in Fahrtrichtung (0 = glatt): Muster im Shader, dunkelt um bis zu diesen Anteil ab. */
  groove: number;
  /** Stärke der hellen und dunklen Flecken (0 = keine): Muster im Shader. */
  noise: number;
  /** Stärke der Buckel (0 = keine): Normalen-Muster im Shader, keine Höhe: das Band liegt flach auf der Fläche. */
  bump: number;
  /** Stärke der Walzrillen (1 = frisch gewalzt, 0 = zerfahren): Normalen-Muster im Shader. */
  corduroy: number;
}

const LOOKS: Record<ConditionLevel, PisteLook> = {
  good: { snow: 0xf2f6fb, groove: 0, noise: 0, bump: 0, corduroy: 1 },
  worn: { snow: 0xd2d7dd, groove: 0.1, noise: 0.05, bump: 0, corduroy: 0.4 },
  bad: { snow: 0x9a9690, groove: 0.2, noise: 0.14, bump: 0.35, corduroy: 0 },
};

/** Darstellungswerte der Stufe. */
export function pisteLookForLevel(level: ConditionLevel): PisteLook {
  return LOOKS[level];
}

/** Darstellungswerte zum Zustand (0 bis 100). */
export function pisteLook(condition: number): PisteLook {
  return LOOKS[conditionLevel(condition)];
}
