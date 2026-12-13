// Knick der Mittelstation (reine Geometrie der Zeichnung, kein three): Die Fahrlinie läuft in die Mittelstation entlang der
// Richtung des unteren Abschnitts hinein und entlang der Richtung des oberen wieder hinaus (`liftRidePath`, core/geometry.ts),
// die Halle steht aber auf der Winkelhalbierenden (`stationFrame`, core/station-frame.ts). Bei einem Knick schnitten die Seile
// darum Wände und Dach. Die Zeichnung baut die Halle deshalb in zwei Hälften, je eine in Richtung ihres Seilabschnitts, die an
// der Mitte (`along` = 0 der Winkelhalbierenden) auf Gehrung zusammenstoßen: Die Außenwand ist dort um `half · tan(δ)` länger,
// die Innenwand um ebenso viel kürzer (δ = halber Knickwinkel). Ohne Knick (oder ohne Mittelstation) bleibt es bei einer
// geraden Halle. Fahrlinie, Anstell-Zone, Technikraum und Hindernisse des Fahrmodus bleiben unberührt (Winkelhalbierende).
import { unitVec2 } from '../core/geometry';
import type { Lift, Vec2 } from '../core/state';

/** Kleinster Knickwinkel (rad), ab dem die Halle geteilt wird; darunter beträgt der Seitenversatz am Hallenende unter 0,1 m. */
export const BEND_MIN_TURN = (1 * Math.PI) / 180;
/** Größter halber Knickwinkel (rad), mit dem die Gehrung gerechnet wird (begrenzt die Verlängerung der Außenwand). */
const BEND_MAX_HALF_TURN = (60 * Math.PI) / 180;
/** Zugabe an den Gehrungsenden (m): Wände und Dachrand überlappen sich leicht, damit an der Fuge kein Spalt bleibt. */
const MITRE_OVERLAP = 0.3;

/** Richtungen (Einheitsvektoren, waagerecht) des einlaufenden und des auslaufenden Seilabschnitts der Mittelstation. */
export interface StationBend {
  readonly entry: Vec2;
  readonly exit: Vec2;
}

/** Knick der Mittelstation von `lift`, oder null (keine Mittelstation oder Knick unter `BEND_MIN_TURN`). */
export function stationBend(lift: Pick<Lift, 'bottom' | 'top' | 'middle'>): StationBend | null {
  const middle = lift.middle;
  if (!middle) return null;
  const entry = unitVec2(middle.x - lift.bottom.x, middle.z - lift.bottom.z);
  const exit = unitVec2(lift.top.x - middle.x, lift.top.z - middle.z);
  const bend = { entry, exit };
  return Math.abs(bendTurn(bend)) < BEND_MIN_TURN ? null : bend;
}

/** Vorzeichenbehafteter Knickwinkel (rad): positiv, wenn der Lift von oben gesehen nach rechts abbiegt. */
export function bendTurn(bend: StationBend): number {
  const { entry: a, exit: b } = bend;
  return Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);
}

/** Halbe Hallenbreite mal 1 / cos(δ): Abstand der Gehrungspunkte von der Mitte (Aufhängung der Scheibenträger an den Wänden). */
export function mitreWiden(bend: StationBend): number {
  return 1 / Math.cos(Math.min(Math.abs(bendTurn(bend)) / 2, BEND_MAX_HALF_TURN));
}

/** Bereich in Fahrtrichtung (m, von … bis, bezogen auf die Mitte des Abschnitts). */
export type AlongRange = readonly [number, number];

/**
 * Ein gerader Hallenabschnitt: Bezugspunkt, Fahrtrichtung und die Bereiche in Fahrtrichtung. Wände je Seite (Seitenzählung wie
 * `at3`, station-kit-render.ts: `left` = +1 = Talfahrt-Strang, `right` = −1 = Bergfahrt-Seite mit der Öffnung zur Anstell-Zone).
 */
export interface HallSection {
  readonly center: Vec2;
  readonly dir: Vec2;
  /** Grundplatte und Querbögen des Dachs. */
  readonly plate: AlongRange;
  /** Tonnendach, Längsrippen. */
  readonly roof: AlongRange;
  readonly walls: { readonly left: AlongRange; readonly right: AlongRange };
  /** Offene Stirnseiten (Vorzeichen von `along`): dort steht der Dachüberstand mit Randbogen; Dachrand und Rinne laufen bis zum Dachüberstand. */
  readonly openEnds: readonly (-1 | 1)[];
  /** Stirnseite, an der das Fallrohr steht. */
  readonly pipeEnd: -1 | 1;
  /** Die Wandöffnung der Anstell-Zone liegt in diesem Abschnitt (Mittelstation: im einlaufenden Teil). */
  readonly entrance: boolean;
}

/**
 * Hallenabschnitte einer Station mit Mittelpunkt `center`, der Hallenrichtung `dir` (Winkelhalbierende), `width` × `length` und
 * `overhang` Dachüberstand: ohne Knick ein Abschnitt (die gerade Halle, wie sie immer gebaut wurde), mit Knick zwei.
 */
export function hallSections(center: Vec2, dir: Vec2, width: number, length: number, overhang: number, bend: StationBend | null): HallSection[] {
  const half = length / 2;
  if (!bend) {
    const whole: AlongRange = [-half, half];
    return [{ center, dir, plate: whole, roof: [-half - overhang, half + overhang], walls: { left: whole, right: whole }, openEnds: [-1, 1], pipeEnd: -1, entrance: true }];
  }
  const turn = bendTurn(bend);
  const reach = (width / 2) * Math.tan(Math.min(Math.abs(turn) / 2, BEND_MAX_HALF_TURN));
  // Innen liegt die Seite, zu der die Bahn abbiegt: nach rechts abbiegend die rechte Wand (`right`), sonst die linke.
  const innerRight = turn > 0;
  // Einlaufender Teil: Stirn bei −half, Fuge bei 0. Außenwand reicht um `reach` über die Mitte, Innenwand endet `reach` davor.
  const entry = (outer: number): AlongRange => [-half, outer];
  const entryOuter = reach + MITRE_OVERLAP;
  const entryInner = -reach + MITRE_OVERLAP;
  // Auslaufender Teil: Stirn bei +half, Fuge bei 0, gespiegelt.
  const exit = (outer: number): AlongRange => [outer, half];
  const exitOuter = -reach - MITRE_OVERLAP;
  const exitInner = reach - MITRE_OVERLAP;
  return [
    {
      center,
      dir: bend.entry,
      plate: [-half, reach],
      roof: [-half - overhang, entryOuter],
      walls: innerRight ? { left: entry(entryOuter), right: entry(entryInner) } : { left: entry(entryInner), right: entry(entryOuter) },
      openEnds: [-1],
      pipeEnd: -1,
      entrance: true,
    },
    {
      center,
      dir: bend.exit,
      plate: [-reach, half],
      roof: [exitOuter, half + overhang],
      walls: innerRight ? { left: exit(exitOuter), right: exit(exitInner) } : { left: exit(exitInner), right: exit(exitOuter) },
      openEnds: [1],
      pipeEnd: 1,
      entrance: false,
    },
  ];
}

/** Eckpunkte (x, z) der Grundplatten aller Abschnitte, für die Geländehöhe unter der Halle (tiefster Punkt des Sockels). */
export function hallFootprint(sections: readonly HallSection[], width: number): Vec2[] {
  const out: Vec2[] = [];
  for (const s of sections) {
    const right = { x: -s.dir.z, z: s.dir.x };
    for (const along of s.plate) {
      for (const side of [-width / 2, 0, width / 2]) {
        out.push({ x: s.center.x + s.dir.x * along + right.x * side, z: s.center.z + s.dir.z * along + right.z * side });
      }
    }
  }
  return out;
}
