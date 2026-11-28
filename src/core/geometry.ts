// Gemeinsame Geometrie und Regeln, die mehrere Module gleich rechnen müssen
// (z. B. Seil-Linie: Lift-Darstellung und Gäste im Sessel). Reine Mathematik.
import type { Difficulty, Lift, LiftType, Vec2, Vec3 } from './state';
import { planCableSegment, STATION_EXIT_MIN_CLEARANCE } from './cable-planning';
import type { CableSupport, ClearanceRelief } from './cable-planning';
import { distance } from './polyline';
import type { Terrain } from './terrain';

// Re-Exporte: Seilplanung steht in cable-planning.ts, Linienzug-Mathematik in polyline.ts.
export {
  CABLE_MAX_DESCENT_SLOPE,
  cableTooHigh,
  cableViolation,
  STATION_EXIT_MIN_CLEARANCE,
  SUPPORT_MAX_SPACING,
  SUPPORT_SURCHARGE_FROM,
  SUPPORT_TALL_HEIGHT,
  SUPPORT_TALL_SPACING,
} from './cable-planning';
export type { CableSupport, ClearanceRelief } from './cable-planning';
export { distance, pointAlongPolyline, pointOnPath, polylineLength } from './polyline';
export type { PathPoint, PathPose } from './polyline';

/**
 * Rechts von der waagerechten Fahrtrichtung `d` (Einheitsvektor, Karte von oben: x nach rechts, z nach unten, Norden = −z).
 * Achtung: In three.js ist die Modell-x-Achse bei Blick in +z LINKS; die rechte Seite ist (−d.z, d.x), nicht (d.z, −d.x).
 */
export function rightOf(d: { x: number; z: number }): { x: number; z: number } {
  return { x: -d.z, z: d.x };
}

/** Links von der waagerechten Fahrtrichtung `d` (Gegenstück zu `rightOf`): (d.z, −d.x). */
export function leftOf(d: { x: number; z: number }): { x: number; z: number } {
  return { x: d.z, z: -d.x };
}

/** Waagerechter Einheitsvektor in Richtung (dx, dz); bei Länge 0 der Nullvektor geteilt durch 1, also (0, 0). */
export function unitVec2(dx: number, dz: number): { x: number; z: number } {
  const length = Math.hypot(dx, dz) || 1;
  return { x: dx / length, z: dz / length };
}

/**
 * Höhe des Seils über dem Gelände an Tal- und Bergstation, in Metern (Sessellifte). Wieder 12 m (zwischenzeitlich
 * kurz 7 m: die Stützen wirkten so hoch wie ein Gast). Die Station ist entsprechend hoch gebaut
 * (siehe station-layout.ts), das Deck liegt in Sitzhöhe = Seilhöhe − SEAT_OFFSET − `CHAIR_DECK_DROP` (station-specs.ts).
 */
export const CABLE_HEIGHT = 12;
/** Gondel: Höhe der Fahrlinie über dem Gelände an den Stationen (m); wieder 16 m. */
export const GONDOLA_CABLE_HEIGHT = 16;
/**
 * Gäste sitzen so weit unter dem Seil (Sessellifte, Fahrlinie bis Sitzpunkt). Inzwischen 4,6 m (vorher 2,5 m): Die
 * Gäste sitzen jetzt im Sessel (sitzende Figur, Maßstab 2,5, rund 4,2 m vom Sitzpunkt bis zur Mütze); mit 2,5 m ragte der
 * Kopf durch Haube und Seil. Der Sessel (src/resort/lift-vehicles.ts) hängt entsprechend tiefer.
 */
export const SEAT_OFFSET = 4.6;
/** Mindestluft Seil–Gelände der Sessellifte (m): Sitzabstand plus Platz für die hängenden Ski (vorher 4 m bei 2,5 m Sitzabstand). */
export const CHAIR_CLEARANCE = 10;
/** Schlepplift: Höhe des Förderseils über dem Gelände (m); die Bügel hängen bis zum Gast herab. */
export const DRAG_ROPE_HEIGHT = 7;
/** Schlepplift: Abstand der Stichproben der Fahrlinie entlang des Geländes (m, waagerecht). */
export const DRAG_SAMPLE_SPACING = 10;

/**
 * Wie die Fahrlinie eines Lifttyps verläuft. Die Fahrlinie ist die Linie, an der die Fahrzeuge
 * (Sessel, Kabinen, Bügel) hängen bzw. auf der die Gäste gezogen werden; Lift-Darstellung und Gäste
 * rechnen beide mit liftRidePath, damit sie deckungsgleich bleiben.
 */
export interface LiftLineSpec {
  /** Höhe der Fahrlinie über dem Gelände an den Stationen (m); bei followsTerrain an jeder Stelle. */
  readonly lineHeight: number;
  /** Der Gast (Füße) ist so weit unter der Fahrlinie. */
  readonly riderOffset: number;
  /** true: Fahrlinie folgt dem Gelände (Schlepplift); false: gerade Seilabschnitte zwischen den Stationen. */
  readonly followsTerrain: boolean;
  /** Mindestluft zwischen Gelände und Seil (m); beim Schlepplift ohne Bedeutung (die Fahrlinie ist das Gelände). */
  readonly clearance: number;
  /**
   * Höchste Seilhöhe über dem Gelände (m), an den Stützen und überall dazwischen (seit 1.3.5). Höher wird nicht gebaut:
   * das Seil bekommt in diesem Abschnitt mehr, niedrigere Stützen und schmiegt sich ans Gelände.
   */
  readonly maxSupportHeight: number;
}

/**
 * Höchste Seilhöhe der Sessellifte über dem Gelände (m), an den Stützen und zwischen ihnen (vorher 30 m nur an den Stützen). Braucht das Gelände mehr, schmiegt sich das Seil in diesem Abschnitt ans Gelände
 * (mehr, niedrigere Stützen); der Bau wird nicht abgelehnt.
 */
export const SUPPORT_MAX_HEIGHT = 15;
/** Höchste Seilhöhe der Gondeln über dem Gelände (m), an den Stützen und dazwischen (vorher 40 m nur an den Stützen). */
export const GONDOLA_SUPPORT_MAX_HEIGHT = 20;
/** Gondel: Abstand der Gäste unter dem Seil (Kabinenboden) und Mindestluft zum Gelände (m). */
export const GONDOLA_SEAT_OFFSET = 6.3;
export const GONDOLA_CHAIR_CLEARANCE = 8;
/** Gondel: Breite der Kabine (m); Quelle für `buildCabin` und das Einsteigen (`CABIN_HALF_WIDTH`). */
export const GONDOLA_CABIN_WIDTH = 4.8;
export const LIFT_LINE_SPECS: Readonly<Record<LiftType, LiftLineSpec>> = {
  // Schlepplift: Gäste stehen auf dem Boden, die Fahrlinie ist das Gelände selbst.
  drag: { lineHeight: 0, riderOffset: 0, followsTerrain: true, clearance: 0, maxSupportHeight: 0 },
  chair4: { lineHeight: CABLE_HEIGHT, riderOffset: SEAT_OFFSET, followsTerrain: false, clearance: CHAIR_CLEARANCE, maxSupportHeight: SUPPORT_MAX_HEIGHT },
  chair6: { lineHeight: CABLE_HEIGHT, riderOffset: SEAT_OFFSET, followsTerrain: false, clearance: CHAIR_CLEARANCE, maxSupportHeight: SUPPORT_MAX_HEIGHT },
  chair8: { lineHeight: CABLE_HEIGHT, riderOffset: SEAT_OFFSET, followsTerrain: false, clearance: CHAIR_CLEARANCE, maxSupportHeight: SUPPORT_MAX_HEIGHT },
  // Gondel: höheres Seil, die Kabine hängt tief darunter; der Gast steht auf dem Kabinenboden.
  gondola: { lineHeight: GONDOLA_CABLE_HEIGHT, riderOffset: GONDOLA_SEAT_OFFSET, followsTerrain: false, clearance: GONDOLA_CHAIR_CLEARANCE, maxSupportHeight: GONDOLA_SUPPORT_MAX_HEIGHT },
};

/**
 * Länge der Liftstationen in Fahrtrichtung (m) je Typ. Steht hier und nicht in station-layout.ts, weil die Fahrlinie
 * sie braucht (waagerechte Stationsstrecke) und station-layout.ts schon aus dieser Datei liest (kein
 * Kreis-Import); `STATION_SPECS.length` übernimmt diese Werte.
 */
export const STATION_LENGTH: Readonly<Record<LiftType, number>> = {
  drag: 9,
  chair4: 20,
  chair6: 22,
  chair8: 25,
  gondola: 30,
};
/** Die waagerechte Stationsstrecke ist höchstens dieser Anteil des Abschnitts zur Nachbarstation (kurze Lifte). */
const STATION_EXIT_MAX_SHARE = 0.4;
/** Schritt (m), in dem das Gelände unter der waagerechten Stationsstrecke abgetastet wird. */
const STATION_EXIT_STEP = 1;
/** Kürzeste waagerechte Stationsstrecke (m): kein Punkt der Fahrlinie fällt mit der Stationsmitte zusammen. */
const STATION_EXIT_MIN = 1;


/** Was die Geometrie von einem Lift braucht. */
export type LiftLine = Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>;

/** Fahrlinie eines Lifts als räumlicher Linienzug mit Längen. */
export interface RidePath {
  readonly points: readonly Vec3[];
  /** Räumliche Länge vom Anfang bis zu points[i]. */
  readonly cumulative: readonly number[];
  /** Gesamtlänge in Metern (räumlich). */
  readonly length: number;
  /** Fortschritt (0 bis 1) an jeder Station: [0, 1] bzw. [0, Mitte, 1]. */
  readonly stationProgress: readonly number[];
  readonly riderOffset: number;
  /**
   * Vom Spiel gesetzte Zwischenstützen (nur Seilbahnen mit nicht geradem Seil; sonst leer). Die Fahrlinie läuft
   * gerade von Stütze zu Stütze; `points` enthält sie.
   */
  readonly supports: readonly CableSupport[];
  /**
   * Indizes in `points` der Aus- und Einfahrtspunkte der Stationen, aufsteigend: Talstation aus, (Mittelstation
   * ein, aus,) Bergstation ein. Zwischen Stationsmitte und diesem Punkt liegt das Seil waagerecht auf Stationsseilhöhe.
   * Freie Seilabschnitte laufen von `stationExits[2k]` bis `stationExits[2k + 1]`. Schlepplift: leer.
   */
  readonly stationExits: readonly number[];
}

/** Stationen in Fahrtrichtung: Tal, ggf. Mitte, Berg. */
export function liftStations(lift: Pick<Lift, 'bottom' | 'top' | 'middle'>): Vec2[] {
  return lift.middle ? [lift.bottom, lift.middle, lift.top] : [lift.bottom, lift.top];
}

/**
 * Fahrlinie eines Lifts. Teuer bei Schleppliften (Stichproben) und bei Seilbahnen, deren gerades Seil das Gelände
 * berührt (Stützenplanung): Ergebnis zwischenspeichern. Ist das gerade Seil frei, bleibt es gerade (wie zuvor);
 * sonst legt das Spiel Stützen (`supports`); ist das Gelände zu hoch oder zu steil dafür, schmiegt sich das Seil an das Gelände (`hugTerrain`).
 *
 * Inzwischen läuft das Seil (nicht beim Schlepplift) in jeder Station waagerecht auf Stationsseilhöhe (Gelände in
 * Stationsmitte + `lineHeight`) bis zum Aus- bzw. Einfahrtspunkt an der Hallenstirn (halbe Stationslänge
 * `STATION_LENGTH` in Richtung des jeweiligen Abschnitts, `stationExits`); erst dort beginnt die Seilführung mit Stützen.
 */
export function liftRidePath(terrain: Terrain, lift: LiftLine): RidePath {
  const key = ridePathKey(lift);
  let cache = ridePathCache.get(terrain);
  if (!cache || cache.revision !== terrain.revision) {
    cache = { revision: terrain.revision, entries: new Map() };
    ridePathCache.set(terrain, cache);
  }
  const hit = cache.entries.get(key);
  if (hit) return hit;
  const path = computeRidePath(terrain, lift);
  // Kleiner Zwischenspeicher: Die Bau-Vorschau rechnet dieselbe Fahrlinie mehrfach je Mausbewegung (Prüfung,
  // Preis, Anzeige); der älteste Eintrag fliegt bei Überlauf heraus. Das Ergebnis wird nur gelesen, nie verändert.
  if (cache.entries.size >= RIDE_PATH_CACHE_SIZE) {
    const oldest = cache.entries.keys().next().value;
    if (oldest !== undefined) cache.entries.delete(oldest);
  }
  cache.entries.set(key, path);
  return path;
}

/** So viele Fahrlinien merkt sich `liftRidePath` je Gelände (und Revision der Änderungsschicht). */
const RIDE_PATH_CACHE_SIZE = 16;
const ridePathCache = new WeakMap<Terrain, { revision: number; entries: Map<string, RidePath> }>();

function ridePathKey(lift: LiftLine): string {
  const { bottom, middle, top } = lift;
  return `${lift.type}|${bottom.x},${bottom.z}|${middle ? `${middle.x},${middle.z}` : ''}|${top.x},${top.z}`;
}

function computeRidePath(terrain: Terrain, lift: LiftLine): RidePath {
  const spec = LIFT_LINE_SPECS[lift.type];
  const stations = liftStations(lift);
  const points: Vec3[] = [];
  const stationIndex: number[] = [];
  const stationExits: number[] = [];
  const supports: CableSupport[] = [];
  const at = (p: Vec2): Vec3 => ({ x: p.x, y: terrain.heightAt(p.x, p.z) + spec.lineHeight, z: p.z });
  const half = STATION_LENGTH[lift.type] / 2;
  let leaving: Vec3 | null = null;
  for (let s = 0; s < stations.length; s++) {
    const b = stations[s];
    if (!b) continue;
    const a = stations[s - 1];
    const center = at(b);
    if (a && spec.followsTerrain) {
      const n = Math.max(1, Math.ceil(distance(a, b) / DRAG_SAMPLE_SPACING));
      for (let i = 1; i < n; i++) points.push(at({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n }));
    } else if (a && leaving) {
      const entering = stationExitPoint(terrain, b, a, center.y, half);
      const relief: ClearanceRelief[] = [
        { at: leaving, radius: half },
        { at: entering, radius: half },
      ];
      const plan = planCableSegment(terrain, leaving, entering, spec, relief);
      for (const support of plan.supports) {
        supports.push(support);
        points.push({ x: support.x, y: support.cableY, z: support.z });
      }
      stationExits.push(points.length);
      points.push(entering);
    }
    stationIndex.push(points.length);
    points.push(center);
    const c = stations[s + 1];
    if (c && !spec.followsTerrain) {
      leaving = stationExitPoint(terrain, b, c, center.y, half);
      stationExits.push(points.length);
      points.push(leaving);
    }
  }
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const prev = cumulative[i - 1] ?? 0;
    cumulative.push(a && b ? prev + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) : prev);
  }
  const length = cumulative[cumulative.length - 1] ?? 0;
  const stationProgress = stationIndex.map((i) => (length > 0 ? (cumulative[i] ?? 0) / length : 0));
  return { points, cumulative, length, stationProgress, riderOffset: spec.riderOffset, supports, stationExits };
}

/**
 * Aus- bzw. Einfahrtspunkt der Station `center` in Richtung der Nachbarstation `toward`, auf Stationsseilhöhe `cableY`:
 * nach `half` Metern (waagerecht), höchstens STATION_EXIT_MAX_SHARE des Abschnitts; liegt das Gelände unter der Strecke
 * höher als `cableY` − STATION_EXIT_MIN_CLEARANCE (steiler Hang), endet die Strecke davor (mindestens STATION_EXIT_MIN).
 */
function stationExitPoint(terrain: Terrain, center: Vec2, toward: Vec2, cableY: number, half: number): Vec3 {
  const span = distance(center, toward);
  const dx = span > 0 ? (toward.x - center.x) / span : 0;
  const dz = span > 0 ? (toward.z - center.z) / span : 1;
  const longest = Math.max(Math.min(STATION_EXIT_MIN, span / 2), Math.min(half, span * STATION_EXIT_MAX_SHARE));
  const blocked = (d: number): boolean => terrain.heightAt(center.x + dx * d, center.z + dz * d) > cableY - STATION_EXIT_MIN_CLEARANCE;
  let reach = longest;
  for (let d = STATION_EXIT_STEP; d < longest + STATION_EXIT_STEP; d += STATION_EXIT_STEP) {
    const probe = Math.min(d, longest);
    if (blocked(probe)) {
      reach = Math.max(Math.min(STATION_EXIT_MIN, longest), probe - STATION_EXIT_STEP);
      break;
    }
  }
  return { x: center.x + dx * reach, y: cableY, z: center.z + dz * reach };
}

/** Punkt auf der Fahrlinie bei Fortschritt `progress` (0 = Tal, 1 = Berg, geklemmt). */
export function ridePathPoint(path: RidePath, progress: number): Vec3 {
  const { points, cumulative, length } = path;
  const first = points[0];
  if (!first) return { x: 0, y: 0, z: 0 };
  const target = Math.min(1, Math.max(0, progress)) * length;
  // Binärsuche: größtes i mit cumulative[i] <= target.
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((cumulative[mid] ?? Infinity) <= target) lo = mid;
    else hi = mid - 1;
  }
  const a = points[lo] ?? first;
  const b = points[lo + 1];
  if (!b) return { x: a.x, y: a.y, z: a.z };
  const segment = (cumulative[lo + 1] ?? 0) - (cumulative[lo] ?? 0);
  const t = segment > 0 ? (target - (cumulative[lo] ?? 0)) / segment : 0;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

/** Position des Gastes (Füße) im Lift bei Fortschritt `progress`. */
export function riderPoint(path: RidePath, progress: number): Vec3 {
  const p = ridePathPoint(path, progress);
  return { x: p.x, y: p.y - path.riderOffset, z: p.z };
}

/** Fortschritt der Mittelstation (0 bis 1) oder null, wenn der Lift keine hat. Für Ein-/Ausstieg. */
export function middleStationProgress(path: RidePath): number | null {
  return path.stationProgress.length > 2 ? (path.stationProgress[1] ?? null) : null;
}

/**
 * Sitzabstand auf dem Seil (m): ein Platz je Geschwindigkeit × 60 / Kapazität (Personen je Minute), so dass genau die
 * Kapazität ankommt. Eine Formel für die Simulation (`boardingSpacing` in src/skiers/guest-sim/tuning.ts) und die
 * Darstellung (`chairLayout`, `riderSlots` in src/core/carrier-motion.ts). Ohne Absicherung: bei Kapazität 0 Infinity;
 * wer das ausschließen muss (Darstellung), prüft vorher. Rechenreihenfolge wie in der Simulation (Fingerabdruck).
 */
export function seatSpacing(speed: number, capacityPerMinute: number): number {
  return speed * (60 / capacityPerMinute);
}

/** Gefälle-Grenzen der Pistenarten: blau unter `BLUE_MAX_SLOPE`, rot bis einschließlich `RED_MAX_SLOPE`, schwarz darüber. */
export const BLUE_MAX_SLOPE = 0.25;
export const RED_MAX_SLOPE = 0.4;

/** Schwierigkeit aus dem Gefälle: blau < 25 %, rot ≤ 40 %, schwarz darüber. */
export function difficultyForSlope(slope: number): Difficulty {
  // Alles unter 25 % ist blau, auch 0 % (inzwischen dürfen blaue Pisten fast waagerecht sein).
  if (slope < BLUE_MAX_SLOPE) return 'blue';
  if (slope <= RED_MAX_SLOPE) return 'red';
  return 'black';
}

