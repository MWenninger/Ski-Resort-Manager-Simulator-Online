// Anzeige-Formate, die Menü und Oberfläche gemeinsam nutzen.
import { dayNumber } from '../core/day';
import { formatDate, SEASON_DAYS } from '../core/season';
import type { SaveMeta } from '../core/save';

// `formatMoney` liegt inzwischen in core/format.ts (reine Dateien dürfen `app` nicht lesen); hier nur durchgereicht.
export { formatMoney } from '../core/format';

/** Echte Uhrzeit des Speicherns: „10.11.2026, 16:20“. */
export function formatSavedAt(ms: number): string {
  return new Date(ms).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
}

/** Seed als kurzer Name: „Berg 3F2A91C0“. */
export function mountainName(seed: number): string {
  return `Berg ${(seed >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

/** Fortschritt eines Spielstands: „Saison 2 · Mi 3. Jan“ (ältere Einträge ohne Saisonangabe: aus der Spielzeit). */
export function formatSaveProgress(meta: SaveMeta): string {
  const day = meta.seasonDay ?? dayNumber(meta.time);
  return `Saison ${meta.season ?? 1} · ${formatDate(Math.min(day, SEASON_DAYS))}`;
}
