// Umlauf der Fahrzeuge (Bügel, Sessel, Kabinen) für die Darstellung, ohne Three.js.
// Die Fahrzeuge laufen auf der Anzeigeuhr (src/app/display-clock.ts), nicht auf der Spielzeit; lift-render.ts
// zeichnet sie, src/skiers/view.ts setzt die Figuren in genau dieselben Sessel. Reine Funktionen, liest nur.
//
// Kuppelbare Lifte (6er, 8er, Gondel) fahren in den Stationen langsamer. Umgesetzt als reine,
// stückweise lineare Abbildung einer virtuellen Strecke u (läuft gleichmäßig mit `speed`, darauf stehen die Fahrzeuge im
// festen Abstand `spacing`) auf die echte Strecke s des Umlaufs: In den Stationsbereichen gilt ds/du = Verhältnis < 1,
// sonst 1. Außerhalb der Stationen bleiben Tempo und Abstand also wie vorher; in der Station rücken die Fahrzeuge zusammen.
// Der Umlauf dauert dadurch etwas länger, der Takt an der Einstiegslinie (Fahrzeuge je Minute = Kapazität) bleibt gleich.
// Die Simulation (src/skiers/sim.ts, network.ts) kennt diese Datei nicht: ihre Fahrzeiten ändern sich nicht
// (der Architekturtest R6 erzwingt das). Inzwischen in core/, weil auch skiers/exit-flow.ts sie braucht.
import type { Lift, LiftType } from './state';
import { middleStationProgress, seatSpacing, STATION_LENGTH, type RidePath } from './geometry';

// Sitzplätze je Fahrzeug, Sitzbreite und Seilversatz stehen in src/core/station-layout.ts (Verwender holen sie dort).
import { CABLE_OFFSET, SEATS_PER_CARRIER } from './station-layout';

/** Tempo der Fahrzeuge auf den geraden Stücken in der Station, Anteil der Seilgeschwindigkeit (nur kuppelbare Lifte). */
export const STATION_SPEED_RATIO = 0.3;
/**
 * Tempo in der Wendekurve, Anteil der Seilgeschwindigkeit (nur kuppelbare Lifte). Höher als auf den geraden Stücken: Bei
 * 0,3 stünden zwei Sessel in der engen Kurve so dicht, dass sich ihre inneren Enden durchdringen (6er, 8er).
 */
export const TURN_SPEED_RATIO = 0.5;

/** Kuppelbare Lifte: werden in den Stationen vom Seil gelöst und fahren langsam vor. */
export const DETACHABLE: Readonly<Record<LiftType, boolean>> = {
  drag: false,
  chair4: false,
  chair6: true,
  chair8: true,
  gondola: true,
};

/** Länge der Wendekurve in der Station (m): Halbkreis mit dem Radius des Seilversatzes. */
function turnLength(type: LiftType): number {
  return Math.PI * CABLE_OFFSET[type];
}

export interface CarrierLayout {
  readonly count: number;
  /** Abstand zweier Fahrzeuge auf dem virtuellen Umlauf (m); außerhalb der Stationen ist das der echte Abstand. */
  readonly spacing: number;
  /** Länge einer Wendekurve in der Station (m); der Umlauf besteht aus Bergfahrt, Kurve oben, Talfahrt, Kurve unten. */
  readonly turn: number;
  /** Echte Länge des Umlaufs (m): 2 × Fahrlinie + 2 × Wendekurve. */
  readonly loop: number;
  /** Länge des virtuellen Umlaufs (m) = `count` × `spacing`; gleich `loop`, wenn nicht gebremst wird. */
  readonly virtualLoop: number;
  /** Knicke der Abbildung virtuelle → echte Strecke: aufsteigend, erster Eintrag 0/0, letzter `loop`/`virtualLoop`. */
  readonly realStops: readonly number[];
  readonly virtualStops: readonly number[];
}

/** Ein Abschnitt des echten Umlaufs [from, to) mit seinem Tempo-Verhältnis. */
interface SlowSpan {
  from: number;
  to: number;
  ratio: number;
}

/**
 * Langsame Abschnitte des Umlaufs (echte Strecke s ab der Talstation, bergauf zuerst): Tal- und Bergstation je halbe
 * Stationslänge auf beiden Strängen plus Wendekurve, bei einer Mittelstation (`middleAlong`) ±halbe Stationslänge auf beiden
 * Strängen. Abschnitte über das Umlaufende hinaus werden geteilt.
 */
function slowSpans(type: LiftType, length: number, turn: number, middleAlong: number | null): SlowSpan[] {
  if (!DETACHABLE[type]) return [];
  const loop = 2 * length + 2 * turn;
  const half = Math.min(STATION_LENGTH[type] / 2, length / 2);
  const raw: SlowSpan[] = [
    // Tal: Talfahrt kommt an, Wendekurve, Bergfahrt fährt aus (umschließt s = 0).
    { from: loop - turn - half, to: loop - turn, ratio: STATION_SPEED_RATIO },
    { from: loop - turn, to: loop, ratio: TURN_SPEED_RATIO },
    { from: 0, to: half, ratio: STATION_SPEED_RATIO },
    // Berg: Bergfahrt kommt an, Wendekurve, Talfahrt fährt aus.
    { from: length - half, to: length, ratio: STATION_SPEED_RATIO },
    { from: length, to: length + turn, ratio: TURN_SPEED_RATIO },
    { from: length + turn, to: length + turn + half, ratio: STATION_SPEED_RATIO },
  ];
  if (middleAlong !== null && middleAlong > 0 && middleAlong < length) {
    const down = length + turn + (length - middleAlong);
    raw.push({ from: middleAlong - half, to: middleAlong + half, ratio: STATION_SPEED_RATIO });
    raw.push({ from: down - half, to: down + half, ratio: STATION_SPEED_RATIO });
  }
  // Auf den Umlauf [0, loop) zurechtschneiden (geteilt an den Enden).
  const spans: SlowSpan[] = [];
  for (const span of raw) {
    for (const shift of [-loop, 0, loop]) {
      const from = Math.max(0, span.from + shift);
      const to = Math.min(loop, span.to + shift);
      if (to > from) spans.push({ from, to, ratio: span.ratio });
    }
  }
  return spans;
}

/** Knicke der Abbildung aus den langsamen Abschnitten: überlappende Abschnitte nehmen das kleinere Verhältnis. */
function buildStops(loop: number, spans: readonly SlowSpan[]): { realStops: number[]; virtualStops: number[] } {
  const cuts = new Set<number>([0, loop]);
  for (const span of spans) {
    cuts.add(span.from);
    cuts.add(span.to);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const realStops: number[] = [0];
  const virtualStops: number[] = [0];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1] ?? 0;
    const b = sorted[i] ?? a;
    if (b - a <= 1e-9) continue;
    const mid = (a + b) / 2;
    let ratio = 1;
    for (const span of spans) if (mid >= span.from && mid < span.to) ratio = Math.min(ratio, span.ratio);
    realStops.push(b);
    virtualStops.push((virtualStops[virtualStops.length - 1] ?? 0) + (b - a) / ratio);
  }
  return { realStops, virtualStops };
}

/**
 * Anzahl und Abstand der Fahrzeuge: Abstand = Geschwindigkeit × 60 / Kapazität × Plätze (m) auf dem virtuellen Umlauf,
 * also außerhalb der Stationen. `middleAlong`: Lage der Mittelstation auf der Fahrlinie (m), sonst weglassen.
 */
export function chairLayout(
  lift: Pick<Lift, 'type' | 'speed' | 'capacityPerMinute'>,
  cableLength3d: number,
  middleAlong: number | null = null,
): CarrierLayout {
  const seats = SEATS_PER_CARRIER[lift.type];
  // Absicherung nur hier in der Darstellung: Kapazität mindestens 1, Abstand mindestens 1 m.
  const nominal = Math.max(1, seatSpacing(lift.speed, Math.max(1, lift.capacityPerMinute)) * seats);
  const turn = turnLength(lift.type);
  const loop = cableLength3d * 2 + turn * 2;
  const { realStops, virtualStops } = buildStops(loop, slowSpans(lift.type, cableLength3d, turn, middleAlong));
  const virtualLoop = virtualStops[virtualStops.length - 1] ?? loop;
  const count = Math.max(2, Math.round(virtualLoop / nominal));
  return { count, spacing: virtualLoop / count, turn, loop, virtualLoop, realStops, virtualStops };
}

/**
 * Umlauf eines Lifts aus seiner Fahrlinie: Länge (mindestens 1 m), Lage der Mittelstation auf der Fahrlinie und die Aufteilung
 * der Fahrzeuge. Eine gemeinsame Quelle für die Darstellung der Lifte (src/resort/lift-render.ts) und der Gäste
 * (src/skiers/lift-flow.ts), damit die Figuren in den gezeichneten Sesseln sitzen.
 */
export function liftCarrierSetup(
  lift: Pick<Lift, 'type' | 'speed' | 'capacityPerMinute'>,
  path: RidePath,
): { readonly length: number; readonly middleAlong: number | null; readonly layout: CarrierLayout } {
  const length = Math.max(1, path.length);
  const middleProgress = middleStationProgress(path);
  const middleAlong = middleProgress === null ? null : middleProgress * length;
  return { length, middleAlong, layout: chairLayout(lift, length, middleAlong) };
}

/** Abschnitt i der Knicke, in dem `value` liegt (in `stops`, aufsteigend). */
function stopIndex(stops: readonly number[], value: number): number {
  const last = stops.length - 2;
  for (let i = 0; i < last; i++) if (value < (stops[i + 1] ?? Infinity)) return i;
  return Math.max(0, last);
}

/** Echte Strecke s (0 bis `loop`) zur virtuellen Strecke u (0 bis `virtualLoop`). Stetig, streng monoton. */
export function realFromVirtual(layout: CarrierLayout, u: number): number {
  const { realStops, virtualStops } = layout;
  const i = stopIndex(virtualStops, u);
  const u0 = virtualStops[i] ?? 0;
  const u1 = virtualStops[i + 1] ?? u0;
  const s0 = realStops[i] ?? 0;
  const s1 = realStops[i + 1] ?? s0;
  return u1 > u0 ? s0 + ((u - u0) * (s1 - s0)) / (u1 - u0) : s0;
}

/** Virtuelle Strecke u zur echten Strecke s (Umkehrung von `realFromVirtual`). */
export function virtualFromReal(layout: CarrierLayout, s: number): number {
  const { realStops, virtualStops } = layout;
  const i = stopIndex(realStops, s);
  const u0 = virtualStops[i] ?? 0;
  const u1 = virtualStops[i + 1] ?? u0;
  const s0 = realStops[i] ?? 0;
  const s1 = realStops[i + 1] ?? s0;
  return s1 > s0 ? u0 + ((s - s0) * (u1 - u0)) / (s1 - s0) : u0;
}

export interface CarrierPosition {
  /** Strecke ab der Talstation auf der Fahrlinie (0 bis Länge), bergauf wie bergab. */
  readonly along: number;
  readonly goingUp: boolean;
  /** Laufende Nummer des Umlaufs; wechselt, wenn das Fahrzeug unten wieder losfährt (bei `along` = 0, vor der Einstiegslinie). */
  readonly lap: number;
  /** In der Wendekurve einer Station (dann ist `along` 0 bzw. die Länge): Ende und Fortschritt 0 bis 1 in der Kurve; sonst null. */
  readonly turning: { readonly end: 'top' | 'bottom'; readonly t: number } | null;
}

/**
 * Lage von Fahrzeug `index` zur Anzeigezeit `displayTime`: Es fährt mit `lift.speed` Metern je Anzeige-Spielsekunde
 * auf dem virtuellen Umlauf; die echte Lage (bergauf, Kurve oben, bergab, Kurve unten; Länge 2 × `length` + 2 ×
 * `layout.turn`) folgt daraus über `realFromVirtual` (in den Stationen kuppelbarer Lifte langsamer).
 */
export function carrierPosition(
  displayTime: number,
  speed: number,
  layout: CarrierLayout,
  length: number,
  index: number,
): CarrierPosition {
  const turn = layout.turn;
  const virtualLoop = Math.max(1e-6, layout.virtualLoop);
  const total = Math.max(0, displayTime) * speed + index * layout.spacing;
  let lap = Math.floor(total / virtualLoop);
  let rest = total - lap * virtualLoop;
  // Rundung: liegt der Rest bis auf 1e-9 · Umlauf am Umlaufende (z. B. Zeit + eine Umlaufzeit), zählt schon der nächste
  // Umlauf; sonst stünde das Fahrzeug am Ende der unteren Wendekurve statt am Anfang der Bergfahrt.
  if (virtualLoop - rest < 1e-9 * virtualLoop) {
    lap++;
    rest = 0;
  }
  const s = realFromVirtual(layout, rest);
  if (s < length) return { along: s, goingUp: true, lap, turning: null };
  if (s < length + turn) return { along: length, goingUp: true, lap, turning: { end: 'top', t: (s - length) / Math.max(1e-6, turn) } };
  if (s < length * 2 + turn) return { along: length - (s - length - turn), goingUp: false, lap, turning: null };
  return { along: 0, goingUp: false, lap, turning: { end: 'bottom', t: Math.min(1, (s - length * 2 - turn) / Math.max(1e-6, turn)) } };
}

/** Das nächste Fahrzeug an der Einstiegslinie. */
export interface NextBoarding {
  /** Nummer des Fahrzeugs (wie in `carrierPosition`). */
  readonly index: number;
  /** Umlauf, auf dem es die Einstiegslinie erreicht (derselbe wie während der ganzen Bergfahrt). */
  readonly lap: number;
  /** Anzeige-Spielsekunden, bis es die Einstiegslinie erreicht (größer 0, höchstens `interval`). */
  readonly wait: number;
  /** Anzeige-Spielsekunden zwischen zwei Fahrzeugen an der Einstiegslinie (Takt). */
  readonly interval: number;
  /** Anzeigezeit, zu der es die Einstiegslinie erreicht. */
  readonly at: number;
}

/**
 * Nächstes Fahrzeug, das nach `displayTime` (echt danach) auf der Bergfahrt die Einstiegslinie `loadAlong` (m ab der
 * Talstation auf der Fahrlinie) erreicht. Null, wenn der Lift steht.
 */
export function nextBoarding(displayTime: number, speed: number, layout: CarrierLayout, length: number, loadAlong: number): NextBoarding | null {
  if (speed <= 0 || layout.spacing <= 0) return null;
  const line = virtualFromReal(layout, Math.min(Math.max(0, loadAlong), length));
  const time = Math.max(0, displayTime);
  // Fahrzeug i ist bei virtueller Strecke time·speed + i·spacing; es steht an der Linie, wenn das line + lap·virtualLoop ist.
  const x = (time * speed - line) / layout.spacing;
  // Echt danach: liegt die Rundung genau auf dem Einstieg (x fast ganzzahlig), zählt schon das folgende Fahrzeug.
  let n = Math.floor(x) + 1;
  if (n - x < 1e-9) n++;
  const index = (((-n) % layout.count) + layout.count) % layout.count;
  const lap = Math.round((n + index) / layout.count);
  const at = (line + n * layout.spacing) / speed;
  const interval = layout.spacing / speed;
  return { index, lap, wait: Math.min(interval, Math.max(1e-9, at - time)), interval, at };
}

/**
 * Plätze für Fahrende auf der Bergfahrt nach den Regeln der Simulation (ein Gast je Sitzabstand `seatSpacing`,
 * dieselbe Formel wie `boardingSpacing` in src/skiers/guest-sim/tuning.ts). Ohne Tempo oder Kapazität keine Plätze.
 */
export function riderSlots(lift: Pick<Lift, 'speed' | 'capacityPerMinute'>, length: number): number {
  if (lift.speed <= 0 || lift.capacityPerMinute <= 0) return 0;
  return length / seatSpacing(lift.speed, lift.capacityPerMinute);
}
