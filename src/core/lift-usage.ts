// Live-Auslastung der Lifte: zählt Einstiege je Spielminute (Ringpuffer in Lift.usage) und rechnet
// die letzte Spielstunde auf Personen pro Stunde hoch. Reine Funktionen, kein Three.js, kein DOM.
import type { Lift, LiftUsage } from './state';
import { NUMBER_FORMAT } from './format';

const SECONDS_PER_MINUTE = 60;
/** Länge des gleitenden Fensters in Spielminuten (= Größe des Ringpuffers). */
export const USAGE_WINDOW_MINUTES = 60;

/** Zählt `count` Einstiege zur Spielzeit `time`. */
export function recordBoarding(usage: LiftUsage, time: number, count = 1): void {
  const minute = Math.floor(time / SECONDS_PER_MINUTE);
  if (minute > usage.lastMinute) {
    // Übersprungene Minuten (ohne Einstiege) leeren, höchstens einmal rundherum.
    const gap = Math.min(USAGE_WINDOW_MINUTES, minute - usage.lastMinute);
    for (let k = 1; k <= gap; k++) usage.perMinute[slot(usage.lastMinute + k)] = 0;
    usage.lastMinute = minute;
  }
  // Ältere Minuten (sollte nicht vorkommen) zählen zur aktuellen.
  const index = slot(usage.lastMinute);
  usage.perMinute[index] = (usage.perMinute[index] ?? 0) + count;
}

/**
 * Tatsächliche Beförderung in Personen pro Stunde: Einstiege der letzten Spielstunde (gleitend).
 * Läuft die Zählung noch keine Stunde (neuer Lift, alter Spielstand), wird die bisherige Zeit
 * hochgerechnet, mindestens aber über eine Minute, damit der erste Einstieg keinen Ausreißer ergibt.
 */
export function boardingsPerHour(usage: LiftUsage, time: number): number {
  const minute = Math.floor(time / SECONDS_PER_MINUTE);
  const oldest = minute - (USAGE_WINDOW_MINUTES - 1);
  let sum = 0;
  for (let m = Math.max(oldest, usage.lastMinute - (USAGE_WINDOW_MINUTES - 1)); m <= usage.lastMinute; m++) {
    sum += usage.perMinute[slot(m)] ?? 0;
  }
  const windowStart = Math.max(oldest * SECONDS_PER_MINUTE, usage.since);
  const covered = Math.max(SECONDS_PER_MINUTE, time - windowStart);
  return (sum * 3600) / covered;
}

/** Höchste Beförderung in Personen pro Stunde. */
export function maxPerHour(lift: Pick<Lift, 'capacityPerMinute'>): number {
  return lift.capacityPerMinute * 60;
}

/**
 * Gesamtauslastung aller Lifte über die letzte Spielstunde: Σ min(Beförderung, Kapazität) / Σ Kapazität (0 bis 1).
 * Je Lift höchstens 100 %, weil Einstiege an der Mittelstation einer Gondel mitzählen und deren Anzeige über 100 %
 * gehen kann. Ohne Lifte 0. Grundlage dafür, ob die Stimmung der Gäste wegen voller Lifte sinkt (src/skiers/sim.ts).
 */
export function totalLiftUtilization(lifts: readonly Pick<Lift, 'capacityPerMinute' | 'usage'>[], time: number): number {
  let used = 0;
  let max = 0;
  for (const lift of lifts) {
    const capacity = maxPerHour(lift);
    if (capacity <= 0) continue;
    used += Math.min(capacity, boardingsPerHour(lift.usage, time));
    max += capacity;
  }
  return max > 0 ? used / max : 0;
}

/** Farbgrenzen der Anzeige: grün < 70 %, gelb < 95 %, sonst rot. */
const GREEN_BELOW = 0.7;
const YELLOW_BELOW = 0.95;

/** Farbstufe der Anzeige aus Anteil tatsächlich / max: low = grün, mid = gelb, high = rot. */
export type UsageLevel = 'low' | 'mid' | 'high';

export function usageLevel(actual: number, max: number): UsageLevel {
  const share = max > 0 ? actual / max : 0;
  if (share < GREEN_BELOW) return 'low';
  if (share < YELLOW_BELOW) return 'mid';
  return 'high';
}

/** Text der Anzeige, z. B. „1.420 / 2.400 P/h“. */
export function usageText(actual: number, max: number): string {
  return `${NUMBER_FORMAT.format(Math.round(actual))} / ${NUMBER_FORMAT.format(max)} P/h`;
}

function slot(minute: number): number {
  return ((minute % USAGE_WINDOW_MINUTES) + USAGE_WINDOW_MINUTES) % USAGE_WINDOW_MINUTES;
}
