// Inspektion und Zeilen des schlanken Fahr-HUD (rein): Text der Inspektionszeile, Uhrzeit, Tempo, Tastenleiste, Auswahl der
// Warnungen. Nur `core` und `rider`; Auslastung und Schlange kommen als Eingabe (die Berechnung liegt in `skiers/`).
import { formatClock, isOpen } from '../core/day';
import { boardingsPerHour, maxPerHour } from '../core/lift-usage';
import { middleSectionId } from '../core/lift-ids';
import { liftName, pisteName } from '../core/names';
import { currentSeasonDay, formatDate } from '../core/season';
import type { GameState, Guest, Id, Lift, Piste } from '../core/state';

/** Untergrund unter dem Fahrer (gleiche Werte wie `DriveSurface` im Vertrag; hier eigen, weil reine Dateien den Vertrag nicht lesen). */
export type InspectSurface = 'piste' | 'powder' | 'rock' | 'air' | 'lift';

/** Eingabe der Inspektionszeile. Gefälle und Auslastung als Bruchteil (0,22 = 22 %; Auslastung 1 = voll, darüber überfüllt). */
export type InspectInput =
  | { kind: 'piste'; piste?: Pick<Piste, 'id' | 'difficulty' | 'name'>; slope?: number; load?: number }
  | { kind: 'powder' }
  | { kind: 'rock' }
  | { kind: 'air' }
  | { kind: 'lift'; lift?: Pick<Lift, 'id' | 'type' | 'name'>; queueSeconds?: number; utilization?: number };

/** Unter dieser erwarteten Wartezeit (Spielsekunden) heißt es „keine Schlange“. */
export const NO_QUEUE_SECONDS = 30;

function percent(fraction: number): string {
  return `${Math.round(fraction * 100)} %`;
}

/** Wartezeit als Text: „keine Schlange“, „Schlange 3 Min.“, „Schlange unbegrenzt“ (Lift ohne Kapazität). */
export function queueText(seconds: number): string {
  if (!Number.isFinite(seconds)) return 'Schlange unbegrenzt';
  if (seconds < NO_QUEUE_SECONDS) return 'keine Schlange';
  return `Schlange ${Math.max(1, Math.round(seconds / 60))} Min.`;
}

/**
 * Text der Inspektionszeile: Piste „Blau 3 · Steigung 22 % · Auslastung 64 %“, abseits „Abseits · Tiefschnee“, Fels „Fels“,
 * im Lift „Sessellift 2 · Schlange 3 Min. · Auslastung 78 %“. In der Luft leer (die Anzeige behält dann die letzte Zeile).
 * Fehlende Angaben (kein Gefälle, keine Auslastung) fallen aus der Zeile heraus.
 */
export function inspectLine(input: InspectInput): string {
  switch (input.kind) {
    case 'piste': {
      const parts = [input.piste ? pisteName(input.piste) : 'Piste'];
      if (input.slope !== undefined && Number.isFinite(input.slope)) parts.push(`Steigung ${percent(Math.abs(input.slope))}`);
      if (input.load !== undefined && Number.isFinite(input.load)) parts.push(`Auslastung ${percent(input.load)}`);
      return parts.join(' · ');
    }
    case 'powder':
      return 'Abseits · Tiefschnee';
    case 'rock':
      return 'Fels';
    case 'air':
      return '';
    case 'lift': {
      const parts = [input.lift ? liftName(input.lift) : 'Lift'];
      if (input.queueSeconds !== undefined) parts.push(queueText(input.queueSeconds));
      if (input.utilization !== undefined && Number.isFinite(input.utilization)) parts.push(`Auslastung ${percent(input.utilization)}`);
      return parts.join(' · ');
    }
  }
}

/** Tatsächliche Auslastung eines Lifts (Einstiege der letzten Spielstunde gegen die Kapazität; 1 = voll). 0 ohne Kapazität. */
export function liftUtilization(lift: Pick<Lift, 'capacityPerMinute' | 'usage'>, time: number): number {
  const max = maxPerHour(lift);
  return max > 0 ? boardingsPerHour(lift.usage, time) / max : 0;
}

/** Wartende an einem Lift: das Mehr aus Talschlange und Schlange der Mittelstation (ein Gast zählt nur dort, wo er steht). */
export function waitingAtLift(guests: readonly Pick<Guest, 'activity'>[], liftId: Id): number {
  const mid = middleSectionId(liftId);
  let queued = 0;
  let queuedMid = 0;
  for (const { activity } of guests) {
    if (activity.kind !== 'queueing') continue;
    if (activity.liftId === liftId) queued++;
    else if (activity.liftId === mid) queuedMid++;
  }
  return Math.max(queued, queuedMid);
}

/** Datum und Uhrzeit wie auf der HUD-Karte: „Mi 3. Jan · 09:15“, außerhalb der Öffnungszeit mit „ · geschlossen“. */
export function clockText(state: Pick<GameState, 'time' | 'season'>): string {
  const day = currentSeasonDay(state);
  return `${formatDate(day)} · ${formatClock(state.time)}${isOpen(state.time) ? '' : ' · geschlossen'}`;
}

/** Tempo in km/h (ganze Zahl) aus m/s; negative und nicht endliche Werte zählen als 0. */
export function speedKmh(speed: number): number {
  return Number.isFinite(speed) && speed > 0 ? Math.round(speed * 3.6) : 0;
}

/** Zeitraffer-Hinweis („Zeitraffer ×20“), leer bei Echtzeit. */
export function boostText(boost: number): string {
  return boost > 1 ? `Zeitraffer ×${Math.round(boost)}` : '';
}

/** Eine Taste der Tastenleiste. */
export interface KeyHint {
  readonly key: string;
  readonly text: string;
}

/** Kompakte Tastenzeile des Fahrmodus (in dieser Reihenfolge); sie blendet sich nach kurzer Fahrzeit aus. */
export const RIDER_KEYS: readonly KeyHint[] = [
  { key: 'Esc', text: 'zurück (oder Knopf oben rechts)' },
  { key: 'S', text: 'bremsen' },
  { key: 'W', text: 'Hocke/Stöcke' },
  { key: 'E', text: 'Lift' },
  { key: 'R', text: 'zurücksetzen' },
  { key: 'C', text: 'Ich-Sicht' },
  { key: 'M', text: 'Karte' },
  { key: 'Leertaste', text: 'Pause' },
];

/** Eine kleine Meldung im Fahr-HUD (Text und Stufe wie bei den Warnungen: warn = Hinweis, bad = dringend). */
export interface HudNotice {
  readonly text: string;
  readonly level: 'warn' | 'bad';
}

/** So viele Warnungen stehen höchstens gleichzeitig im Fahr-HUD. */
export const MAX_RIDER_NOTICES = 2;

/** Dringende zuerst (Reihenfolge sonst erhalten), höchstens `max`; ohne Fenster gibt es kein „+ n weitere“. */
export function selectNotices(all: readonly HudNotice[], max = MAX_RIDER_NOTICES): HudNotice[] {
  return [...all.filter((n) => n.level === 'bad'), ...all.filter((n) => n.level !== 'bad')].slice(0, max);
}
