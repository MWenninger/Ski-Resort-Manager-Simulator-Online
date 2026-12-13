// Verdichtete Darstellung der Wartenden in der Anstell-Zone (Paket Q3 Abschnitt C), reine Funktionen ohne
// Three.js. Die Simulation bleibt unverändert: Wartende haben dort weiter ihre Position (`placeQueues`), die Ansicht zeichnet
// sie aber nicht mehr einzeln, sondern stellt Statisten (Figuren ohne echten Gast) auf die Plätze der Zone
// (src/core/station-layout.ts). Bis zu einer Sesselgruppe steht jeder Wartende als Figur da, darüber je `QUEUE_RATIO`
// Wartende eine Figur; die Plätze der Zone begrenzen die Zahl, bei noch längeren Schlangen steht am Eingang eine kleine
// Überlauf-Traube. Das Vorrücken ist ein Zähler `shift` in Plätzen, der mit jedem Einstiegstakt weich wächst.
import { QUEUE_SPACING, type QueuePose, type StationKind } from '../core/station-layout';
import { baseLiftId, isDescentId, isMiddleSectionId } from '../core/lift-ids';

/** So viele Wartende (über eine Sesselgruppe hinaus) stehen für eine Figur. */
export const QUEUE_RATIO = 3;
/** Höchstens so viele Figuren in der Überlauf-Traube am Zoneneingang. */
export const QUEUE_OVERFLOW_MAX = 0;
/** Anteil des Einstiegstakts (vom Anfang), in dem die Schlange vorrückt; danach steht sie bis zum nächsten Takt. */
export const QUEUE_ADVANCE_SHARE = 1 / 3;
/** Kürzester Einstiegstakt (Anzeige-Spielsekunden), damit das Vorrücken bei sehr schnellen Liften nicht zittert. */
export const MIN_BOARDING_INTERVAL = 1;
/** Abstand der Figuren der Überlauf-Traube (m) in Laufrichtung und quer dazu. */
// Inzwischen aus den Maßen der Zone: Reihenabstand wie die Wartenden der Schlange, Spalten Schulter an Schulter (vorher 1,7 und 1,4).
const OVERFLOW_ROW_SPACING = QUEUE_SPACING;
const OVERFLOW_COLUMN_SPACING = 0.7;
const OVERFLOW_COLUMNS = 3;

/**
 * Welche Station hinter einer Einstiegs-Id steht: `<id>` ist die Talstation, `<id>:middle` die Mittelstation einer Gondel.
 * Einstiege `<id>:down` (Talfahrt ab der Bergstation) haben keine Anstell-Zone: null.
 */
export function queueStationOf(entryId: string): { liftId: string; which: StationKind } | null {
  if (isDescentId(entryId)) return null;
  if (isMiddleSectionId(entryId)) return { liftId: baseLiftId(entryId), which: 'middle' };
  return { liftId: entryId, which: 'bottom' };
}

/** Gezeigte Figuren: `zone` auf den Plätzen der Zone, `overflow` in der Traube am Zoneneingang. */
export interface DisplayedQueue {
  readonly zone: number;
  readonly overflow: number;
}

/**
 * Wie viele Figuren für `waiting` Wartende gezeigt werden: bis zur Gruppengröße `seats` eine je Wartendem, darüber
 * `seats + ceil((waiting − seats) / QUEUE_RATIO)`; höchstens `slots` (Plätze der Zone) in der Zone, der Rest als Überlauf bis
 * `QUEUE_OVERFLOW_MAX` Figuren.
 */
export function displayedQueueCount(waiting: number, slots: number, seats: number): DisplayedQueue {
  const n = Math.max(0, Math.round(waiting));
  const capacity = Math.max(0, Math.floor(slots));
  const group = Math.max(1, Math.floor(seats));
  const ideal = n <= group ? n : group + Math.ceil((n - group) / QUEUE_RATIO);
  const zone = Math.min(ideal, capacity);
  const overflow = Math.min(QUEUE_OVERFLOW_MAX, ideal - zone);
  return { zone, overflow };
}

/** Einstiegstakt (Anzeige-Spielsekunden): alle so viele Sekunden steigt eine Gruppe ein (`seats` Gäste bei `capacityPerMinute`). */
export function boardingInterval(seats: number, capacityPerMinute: number): number {
  return Math.max(MIN_BOARDING_INTERVAL, (Math.max(1, seats) * 60) / Math.max(1, capacityPerMinute));
}

const smoothstep = (t: number): number => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/**
 * Fortschritt der Takte zur Zeit `time`: ganze Takte plus der weiche Anteil des laufenden (Smoothstep im ersten Drittel,
 * danach 1). Stetig und nicht fallend.
 */
export function boardingProgress(time: number, interval: number): number {
  if (interval <= 0 || time <= 0) return 0;
  const takt = Math.floor(time / interval);
  const phase = time / interval - takt;
  return takt + smoothstep(phase / QUEUE_ADVANCE_SHARE);
}

/**
 * Neuer Zähler `shift` (Plätze) nach dem Weiterstellen der Anzeigezeit von `previousTime` auf `time`: je Takt wächst er um
 * `step`, innerhalb des Takts weich. Ohne Fortschritt der Zeit (Pause) bleibt er.
 */
export function advanceShift(shift: number, previousTime: number, time: number, interval: number, step: number): number {
  if (!(time > previousTime) || step <= 0) return shift;
  return shift + step * (boardingProgress(time, interval) - boardingProgress(previousTime, interval));
}

/**
 * Plätze, um die die Schlange je Takt vorrückt: eine Gruppe (`seats`) mal Belegung `fraction` der Fahrzeuge, geteilt durch
 * die Verdichtung k = `waiting / zone` (zwischen 1 und `QUEUE_RATIO`: bei noch längeren Schlangen rückt die Anzeige nicht
 * langsamer vor, damit man die Bewegung sieht).
 */
export function queueStep(seats: number, fraction: number, waiting: number, zone: number): number {
  const k = Math.min(QUEUE_RATIO, Math.max(1, waiting / Math.max(1, zone)));
  return (Math.max(1, seats) * Math.min(1, Math.max(0, fraction))) / k;
}

/** Nummer der ersten gezeigten Figur: Wer vorn angekommen ist (Nummer unter `shift`), ist eingestiegen und verschwunden. */
export function queueTicketBase(shift: number): number {
  return Math.ceil(shift - 1e-9);
}

/**
 * Platz (auch gebrochen, 0 = Wartelinie vorn) der Figur mit der laufenden Nummer `ticket` bei Zähler `shift` und `count`
 * gezeigten Figuren: (ticket − shift) mod count. Bei steigendem `shift` rückt jede Figur stetig nach vorn; wer vorn
 * ankommt, taucht hinten am Zoneneingang wieder auf (mit der Nummer `ticket + count`).
 */
export function queueFigureSlot(ticket: number, shift: number, count: number): number {
  if (count <= 0) return 0;
  const r = (ticket - shift) % count;
  return r < 0 ? r + count : r;
}

/** Station, an der ein Platz der Überlauf-Traube steht (Stationskoordinaten). */
export interface OverflowSlot {
  readonly side: number;
  readonly along: number;
}

/**
 * Platz `index` der Überlauf-Traube: Reihen zu drei Figuren hinter dem Zoneneingang (vom Weg der Schlange weg, also gegen
 * die Laufrichtung `entry.headingSide/headingAlong` des ersten Wegstücks).
 */
export function overflowSlot(index: number, entry: Pick<QueuePose, 'side' | 'along' | 'headingSide' | 'headingAlong'>): OverflowSlot {
  const row = Math.floor(index / OVERFLOW_COLUMNS) + 1;
  const column = (index % OVERFLOW_COLUMNS) - (OVERFLOW_COLUMNS - 1) / 2;
  const back = row * OVERFLOW_ROW_SPACING;
  const across = column * OVERFLOW_COLUMN_SPACING;
  return {
    side: entry.side - entry.headingSide * back - entry.headingAlong * across,
    along: entry.along - entry.headingAlong * back + entry.headingSide * across,
  };
}
