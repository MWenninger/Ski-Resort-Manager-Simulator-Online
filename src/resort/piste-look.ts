// Aussehen einer Piste nach Zustand: reine Werte ohne Three.js, damit sie ohne Browser testbar sind.
// Gut = glatt hell, abgenutzt = leicht grau mit Rinnen, schlecht = dunkel, zerfahren mit Buckeln. Auf „niedrig“ wirkt nur `snow`
// (Vertexfarbe), die Muster zeichnet der Pisten-Shader auf „mittel“ und „hoch“ (`piste-shader.ts`).
import { conditionLevel, type ConditionLevel } from '../core/piste-condition';
import { CLOSE_SECONDS, OPEN_SECONDS, secondsOfDay } from '../core/day';
import { clamp01 } from '../core/math';
import { PISTE_DAY } from './piste-shader';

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
  worn: { snow: 0xd2d7dd, groove: 0.16, noise: 0.08, bump: 0, corduroy: 0.4 },
  bad: { snow: 0x9a9690, groove: 0.3, noise: 0.2, bump: 0.6, corduroy: 0 },
};

/**
 * Tageszeit 0 (Öffnung 8:30) bis 1 (Betriebsschluss 16:30) zur Spielzeit; vor 8:30 und nach 16:30 (Nacht, bis zum Sprung auf den
 * nächsten Morgen) gilt 0 bzw. 1. Der Pisten-Shader lässt morgens frische Walzrillen sehen und zeigt am Nachmittag Fahrerspuren und Buckel.
 */
export function pisteDayFraction(time: number): number {
  return clamp01((secondsOfDay(time) - OPEN_SECONDS) / (CLOSE_SECONDS - OPEN_SECONDS));
}

/** Setzt die gemeinsame Tageszeit aller Pistenmaterialien (`PISTE_DAY`); die Gäste-Ansicht ruft sie in jedem Bild. */
export function setPisteDay(time: number): void {
  PISTE_DAY.value = pisteDayFraction(time);
}

/** Darstellungswerte der Stufe. */
export function pisteLookForLevel(level: ConditionLevel): PisteLook {
  return LOOKS[level];
}

/** Darstellungswerte zum Zustand (0 bis 100). */
export function pisteLook(condition: number): PisteLook {
  return LOOKS[conditionLevel(condition)];
}
