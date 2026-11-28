// Skitag: Tag, Uhrzeit und Öffnungszeiten aus der Spielzeit. Reine Funktionen, kein DOM.
// Die Spielzeit zählt Sekunden seit Spielbeginn; ein neues Spiel beginnt am Tag 1 um 8:30 (OPEN_SECONDS).

import type { Guest } from './state';

/** Sekunden pro Kalendertag. */
export const DAY_SECONDS = 24 * 3600;
/** Öffnung: 8:30 Uhr. */
export const OPEN_SECONDS = 8.5 * 3600;
/**
 * Betriebsschluss: 16:30 Uhr. Dann ist die Tagesbilanz fällig und die Spielzeit springt sofort auf 8:30 des nächsten
 * Tages. Gäste bleiben im Gebiet und machen morgens genau dort weiter (ihre Zeitstempel springen mit, siehe
 * `shiftGuestTimes`); das Tagesende wirkt nicht auf ihren Aufenthalt.
 */
export const CLOSE_SECONDS = 16.5 * 3600;

/** Tagesnummer, Tag 1 beginnt bei Spielzeit 0. */
export function dayNumber(time: number): number {
  return Math.floor(time / DAY_SECONDS) + 1;
}

/** Sekunden seit Mitternacht des aktuellen Tages. */
export function secondsOfDay(time: number): number {
  return time - Math.floor(time / DAY_SECONDS) * DAY_SECONDS;
}

/** Ist das Gebiet geöffnet (8:30 bis 16:30)? Nur dann kommen Gäste und laufen Betriebskosten. */
export function isOpen(time: number): boolean {
  const s = secondsOfDay(time);
  return s >= OPEN_SECONDS && s < CLOSE_SECONDS;
}

/** Spielzeit der nächsten Öffnung nach `time` (am selben Tag, wenn es noch vor 8:30 ist). */
export function nextOpening(time: number): number {
  const midnight = time - secondsOfDay(time);
  return secondsOfDay(time) < OPEN_SECONDS ? midnight + OPEN_SECONDS : midnight + DAY_SECONDS + OPEN_SECONDS;
}

/** Uhrzeit als „08:30“. */
export function formatClock(time: number): string {
  const minutes = Math.floor(secondsOfDay(time) / 60);
  const h = Math.floor(minutes / 60);
  return `${String(h).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Verschiebt alle Zeitstempel der Gäste um `delta` Sekunden (beim Nachtsprung), damit für sie keine Zeit vergeht:
 * Aufenthaltsende, Ankunft, Anstehen seit und Essen bis.
 */
export function shiftGuestTimes(guests: readonly Guest[], delta: number): void {
  for (const guest of guests) {
    guest.arrivedAt += delta;
    guest.departAt += delta;
    if (guest.wake !== undefined) guest.wake += delta;
    // Alle Zeitfelder der Aktivität (Start und Ankunft der Bewegung, Anstellzeit, Ende der Einkehr) springen mit.
    const activity = guest.activity;
    if (activity.since !== undefined) activity.since += delta;
    if (activity.kind === 'eating') {
      if (activity.until !== null) activity.until += delta;
    } else if ((activity.kind === 'riding' || activity.kind === 'skiing') && activity.until !== undefined) {
      activity.until += delta;
    }
  }
}
