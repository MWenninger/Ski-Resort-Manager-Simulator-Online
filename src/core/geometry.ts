// Gemeinsame Geometrie und Regeln, die mehrere Module gleich rechnen müssen
// (z. B. Seil-Linie: Lift-Darstellung und Gäste im Sessel). Reine Mathematik.
import type { Difficulty, Lift, LiftType, Vec2, Vec3 } from './state';
import { planCableSegment, STATION_EXIT_MIN_CLEARANCE } from './cable-planning';
import type { CableSupport, ClearanceRelief } from './cable-planning';
import { distance } from './polyline';
import type { Terrain } from './terrain';
import { CHAIR_DECK_DROP, STATION_DECK_RISE } from './station-height';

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
 * Normale Seilhöhe der Sessellifte über dem Gelände auf der Strecke (m): Mindesthöhe der Stützen, Ende des Ein-/Ausfahrtsprofils.
 * Inzwischen (Maßstab: ein Mensch ist 1,8 m) echte 4,5 m. Bis Paket Z2 war das auch die
 * Seilhöhe in der Station (Deck 2,0 m); seither liegt das Seil in der Station tief (`CHAIR_STATION_CABLE_HEIGHT`) und steigt
 * erst nach der Halle über `CABLE_RISE_LENGTH` auf diese Höhe an.
 */
export const CABLE_HEIGHT = 4.5;
/** Gondel: normale Seilhöhe auf der Strecke (m, Mindesthöhe der Stützen); inzwischen nicht mehr in der Station (`GONDOLA_STATION_CABLE_HEIGHT`). */
export const GONDOLA_CABLE_HEIGHT = 6;
/**
 * Gäste sitzen so weit unter dem Seil (Sessellifte, Fahrlinie bis Sitzpunkt). Inzwischen 2,0 m (vorher 4,6 m für die
 * 2,5-fach große sitzende Figur): Sitzfläche 1,8 m unter dem Seil, die Mütze der sitzenden Figur (1,33 m über dem Sitzpunkt)
 * bleibt rund 0,67 m unter dem Seil, darüber die Haube des Sessels (src/resort/lift-vehicles.ts).
 */
export const SEAT_OFFSET = 2;
/**
 * Mindestluft Seil–Gelände der Sessellifte (m) auf der freien Strecke. Inzwischen 4,5 m = Seilhöhe an der Station (vorher
 * 10 m): der Sitz hängt dann mindestens 2,5 m, die Skispitzen gut 2 m über dem Schnee.
 */
export const CHAIR_CLEARANCE = 4.5;
/** Schlepplift: Höhe des Förderseils über dem Gelände (m); die Bügel hängen bis zum Gast herab. */
export const DRAG_ROPE_HEIGHT = 3.5;
/** Schlepplift: Abstand der Stichproben der Fahrlinie entlang des Geländes (m, waagerecht). */
export const DRAG_SAMPLE_SPACING = 10;

/**
 * Wie die Fahrlinie eines Lifttyps verläuft. Die Fahrlinie ist die Linie, an der die Fahrzeuge
 * (Sessel, Kabinen, Bügel) hängen bzw. auf der die Gäste gezogen werden; Lift-Darstellung und Gäste
 * rechnen beide mit liftRidePath, damit sie deckungsgleich bleiben.
 */
export interface LiftLineSpec {
  /**
   * Normale Höhe der Fahrlinie über dem Gelände auf der Strecke (m): Mindesthöhe der Stützen und der Anstiegsstütze hinter der
   * Station; bei followsTerrain an jeder Stelle. Bis Paket Z2 zugleich die Seilhöhe in der Station.
   */
  readonly lineHeight: number;
  /**
   * Höhe der Fahrlinie über dem (ebenen) Gelände in Stationsmitte (m): Station am Boden, Deck `STATION_DECK_RISE`
   * über dem Schnee. Das Seil läuft in der Halle waagerecht auf dieser Höhe und steigt danach zur Anstiegsstütze an.
   */
  readonly stationHeight: number;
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
 * Höchste Seilhöhe der Sessellifte über dem Gelände (m), an den Stützen und zwischen ihnen (* vorher 30 m nur an den Stützen). Braucht das Gelände mehr, schmiegt sich das Seil in diesem Abschnitt ans Gelände
 * (mehr, niedrigere Stützen); der Bau wird nicht abgelehnt.
 */
export const SUPPORT_MAX_HEIGHT = 15;
/** Höchste Seilhöhe der Gondeln über dem Gelände (m), an den Stützen und dazwischen (vorher 40 m nur an den Stützen). */
export const GONDOLA_SUPPORT_MAX_HEIGHT = 20;
/**
 * Gondel: Abstand der Gäste unter dem Seil (Kabinenboden, m) und Mindestluft zum Gelände (m). Inzwischen 3,3 m (Gehänge
 * rund 0,9 m plus Kabine 2,4 m; vorher 6,3) und 5 m (vorher 8): der Kabinenboden hängt auf der Strecke wie bisher mindestens
 * 1,7 m über dem Gelände.
 */
export const GONDOLA_SEAT_OFFSET = 3.3;
export const GONDOLA_CHAIR_CLEARANCE = 5;
/**
 * Seilhöhe in der Station über dem ebenen Gelände (m): Die Station steht am Boden, das Deck liegt
 * `STATION_DECK_RISE` (0,35 m) über dem Schnee. Sessel: Sitzpunkt `CHAIR_DECK_DROP` über dem Deck (0,85 m über dem Schnee),
 * Seil `SEAT_OFFSET` darüber = 2,85 m. Gondel: Kabinenboden auf Deckhöhe, Seil `GONDOLA_SEAT_OFFSET` darüber = 3,65 m.
 */
export const CHAIR_STATION_CABLE_HEIGHT = STATION_DECK_RISE + CHAIR_DECK_DROP + SEAT_OFFSET;
export const GONDOLA_STATION_CABLE_HEIGHT = STATION_DECK_RISE + GONDOLA_SEAT_OFFSET;
/**
 * Ein-/Ausfahrtsprofil: Hinter der Hallenstirn (Aus-/Einfahrtspunkt) steigt das Seil auf dieser waagerechten Länge
 * (m) gerade von der Stationsseilhöhe zur ersten Stütze (Anstiegsstütze) auf normaler Seilhöhe an. Auf kurzen Abschnitten
 * kürzer (siehe `riseLength`), mindestens `CABLE_RISE_MIN_LENGTH`; darunter gibt es keine Anstiegsstütze.
 */
export const CABLE_RISE_LENGTH = 20;
export const CABLE_RISE_MIN_LENGTH = 5;
/** So viel freie Strecke (m) bleibt mindestens zwischen den beiden Anstiegsstützen eines Abschnitts. */
const CABLE_RISE_GAP = 10;
/** Abtastschritt (m) des Ein-/Ausfahrtsprofils für die Bodenfreiheit der Fahrzeuge. */
const CABLE_RISE_STEP = 1;
/** Stufe (m), in der die Anstiegsstütze angehoben wird, bis die Fahrzeuge frei bleiben. */
const CABLE_RISE_LIFT_STEP = 0.25;
/** Gondel: Breite der Kabine (m, 8er-Kabine, inzwischen; vorher 4,8); Quelle für `buildCabin` und das Einsteigen (`CABIN_HALF_WIDTH`). */
export const GONDOLA_CABIN_WIDTH = 2;
export const LIFT_LINE_SPECS: Readonly<Record<LiftType, LiftLineSpec>> = {
  // Schlepplift: Gäste stehen auf dem Boden, die Fahrlinie ist das Gelände selbst.
  drag: { lineHeight: 0, stationHeight: 0, riderOffset: 0, followsTerrain: true, clearance: 0, maxSupportHeight: 0 },
  chair4: { lineHeight: CABLE_HEIGHT, stationHeight: CHAIR_STATION_CABLE_HEIGHT, riderOffset: SEAT_OFFSET, followsTerrain: false, clearance: CHAIR_CLEARANCE, maxSupportHeight: SUPPORT_MAX_HEIGHT },
  chair6: { lineHeight: CABLE_HEIGHT, stationHeight: CHAIR_STATION_CABLE_HEIGHT, riderOffset: SEAT_OFFSET, followsTerrain: false, clearance: CHAIR_CLEARANCE, maxSupportHeight: SUPPORT_MAX_HEIGHT },
  chair8: { lineHeight: CABLE_HEIGHT, stationHeight: CHAIR_STATION_CABLE_HEIGHT, riderOffset: SEAT_OFFSET, followsTerrain: false, clearance: CHAIR_CLEARANCE, maxSupportHeight: SUPPORT_MAX_HEIGHT },
  // Gondel: höheres Seil, die Kabine hängt tief darunter; der Gast steht auf dem Kabinenboden.
  gondola: { lineHeight: GONDOLA_CABLE_HEIGHT, stationHeight: GONDOLA_STATION_CABLE_HEIGHT, riderOffset: GONDOLA_SEAT_OFFSET, followsTerrain: false, clearance: GONDOLA_CHAIR_CLEARANCE, maxSupportHeight: GONDOLA_SUPPORT_MAX_HEIGHT },
};

/**
 * Länge der Liftstationen in Fahrtrichtung (m) je Typ. Steht hier und nicht in station-layout.ts, weil die Fahrlinie
 * sie braucht (waagerechte Stationsstrecke) und station-layout.ts schon aus dieser Datei liest (kein
 * Kreis-Import); `STATION_SPECS.length` übernimmt diese Werte.
 *
 * Inzwischen (Maßstab 1,8 m) echte Maße (vorher 9/20/22/25/30). Untergrenzen: die Wandöffnung der Anstell-Zone passt in
 * die Halle (Länge ≥ 2 · (`LOAD_ALONG` + `QUEUE_GATE_SETBACK` + Vorlauf der Drehkreuze), 4er rund 8,6 m), und bei den
 * kuppelbaren Liften (6er, 8er, Gondel) stehen zwei langsam vorrückende Fahrzeuge (`STATION_SPEED_RATIO` 0,3 × Abstand
 * rund 29–30 m, also 9 m) in der halben Halle hintereinander: halbe Länge ≥ 9 m.
 */
export const STATION_LENGTH: Readonly<Record<LiftType, number>> = {
  drag: 5,
  chair4: 12,
  chair6: 20,
  chair8: 22,
  gondola: 22,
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
  /**
   * Indizes in `points` der Anstiegsstützen: je freiem Seilabschnitt die erste Stütze hinter der Ausfahrt und die
   * letzte vor der Einfahrt, dort endet das Ein-/Ausfahrtsprofil. Sie stehen auch in `supports`. Fehlen bei sehr kurzen
   * Abschnitten (unter 2 · `CABLE_RISE_MIN_LENGTH` + Abstand) und beim Schlepplift.
   */
  readonly riseSupports: readonly number[];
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
 * Inzwischen ist die Stationsseilhöhe `stationHeight` (Station am Boden); hinter der Hallenstirn steigt das Seil gerade zur
 * Anstiegsstütze (`riseSupports`, `CABLE_RISE_LENGTH`) auf normale Seilhöhe, die Stützenplanung läuft zwischen den Anstiegsstützen.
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
  const riseSupports: number[] = [];
  // Stationsmitte auf Stationsseilhöhe (Paket Z2: tief, Station am Boden); Schlepplift: beides 0, die Linie ist das Gelände.
  const at = (p: Vec2, height: number): Vec3 => ({ x: p.x, y: terrain.heightAt(p.x, p.z) + height, z: p.z });
  const half = STATION_LENGTH[lift.type] / 2;
  let leaving: Vec3 | null = null;
  for (let s = 0; s < stations.length; s++) {
    const b = stations[s];
    if (!b) continue;
    const a = stations[s - 1];
    const center = at(b, spec.stationHeight);
    if (a && spec.followsTerrain) {
      const n = Math.max(1, Math.ceil(distance(a, b) / DRAG_SAMPLE_SPACING));
      for (let i = 1; i < n; i++) points.push(at({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n }, spec.lineHeight));
    } else if (a && leaving) {
      const entering = stationExitPoint(terrain, b, a, center.y, half);
      // Ein-/Ausfahrtsprofil: je eine Anstiegsstütze hinter der Ausfahrt und vor der Einfahrt; die Stützenplanung
      // läuft nur zwischen ihnen. Auf sehr kurzen Abschnitten ohne Anstiegsstützen direkt von Station zu Station (wie vor Z2).
      const rise = riseLength(leaving, entering);
      const riseOut = rise > 0 ? riseSupport(terrain, leaving, entering, rise, spec) : null;
      const riseIn = rise > 0 ? riseSupport(terrain, entering, leaving, rise, spec) : null;
      const from = riseOut ? supportPoint(riseOut) : leaving;
      const to = riseIn ? supportPoint(riseIn) : entering;
      const relief: ClearanceRelief[] = [
        { at: from, radius: half },
        { at: to, radius: half },
      ];
      const plan = planCableSegment(terrain, from, to, spec, relief);
      const chain = [...(riseOut ? [riseOut] : []), ...plan.supports, ...(riseIn ? [riseIn] : [])];
      for (const support of chain) {
        if (support === riseOut || support === riseIn) riseSupports.push(points.length);
        supports.push(support);
        points.push(supportPoint(support));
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
  return { points, cumulative, length, stationProgress, riderOffset: spec.riderOffset, supports, stationExits, riseSupports };
}

function supportPoint(support: CableSupport): Vec3 {
  return { x: support.x, y: support.cableY, z: support.z };
}

/**
 * Länge des Ein-/Ausfahrtsprofils (m, waagerecht ab der Hallenstirn) für den freien Abschnitt `leaving` → `entering`:
 * `CABLE_RISE_LENGTH`, auf kurzen Abschnitten so kurz, dass zwischen den beiden Anstiegsstützen `CABLE_RISE_GAP` frei bleibt;
 * 0 (keine Anstiegsstützen), wenn das unter `CABLE_RISE_MIN_LENGTH` fiele.
 */
function riseLength(leaving: Vec3, entering: Vec3): number {
  const free = Math.hypot(entering.x - leaving.x, entering.z - leaving.z);
  const length = Math.min(CABLE_RISE_LENGTH, (free - CABLE_RISE_GAP) / 2);
  return length >= CABLE_RISE_MIN_LENGTH ? length : 0;
}

/**
 * Anstiegsstütze hinter dem Aus-/Einfahrtspunkt `exit` in Richtung `toward`: `length` Meter waagerecht weiter, auf
 * normaler Seilhöhe (`lineHeight` über dem Gelände). Die Seilgerade `exit` → Stütze hält dabei überall mindestens die Luft, die das
 * Seil am Ausfahrtspunkt hat (höchstens `stationHeight`): die Fahrzeuge kommen dem Schnee auf dem Anstieg nie näher als in der
 * Station; wo das Gelände das verlangt, wird die Stütze angehoben. Wäre sie dann höher als `maxSupportHeight`, wird das Profil in
 * 5-m-Schritten kürzer (bis `CABLE_RISE_MIN_LENGTH`), die Stütze bleibt höchstens `maxSupportHeight` hoch.
 */
function riseSupport(terrain: Terrain, exit: Vec3, toward: Vec2, length: number, spec: LiftLineSpec): CableSupport {
  const span = Math.hypot(toward.x - exit.x, toward.z - exit.z);
  const dx = span > 0 ? (toward.x - exit.x) / span : 0;
  const dz = span > 0 ? (toward.z - exit.z) / span : 1;
  const keep = Math.min(spec.stationHeight, exit.y - terrain.heightAt(exit.x, exit.z));
  for (let len = length; ; len -= 5) {
    const x = exit.x + dx * len;
    const z = exit.z + dz * len;
    const ground = terrain.heightAt(x, z);
    let y = ground + spec.lineHeight;
    for (let d = CABLE_RISE_STEP; d < len; d += CABLE_RISE_STEP) {
      const need = terrain.heightAt(exit.x + dx * d, exit.z + dz * d) + keep;
      // Seil bei d: exit.y + (y − exit.y) · d / len ≥ need.
      const bound = exit.y + ((need - exit.y) * len) / d;
      if (bound > y) y = Math.ceil((bound - ground) / CABLE_RISE_LIFT_STEP) * CABLE_RISE_LIFT_STEP + ground;
    }
    const ceiling = ground + Math.max(spec.lineHeight, spec.maxSupportHeight);
    if (y <= ceiling + 1e-9 || len - 5 < CABLE_RISE_MIN_LENGTH) {
      const cableY = Math.min(y, ceiling);
      return { x, z, cableY, height: cableY - ground };
    }
  }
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

