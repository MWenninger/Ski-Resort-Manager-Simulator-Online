// Koordinatensystem der Liftstationen in der Welt, aus station-layout.ts herausgelöst.
import type { Lift, Vec2 } from './state';
import { rightOf, unitVec2 } from './geometry';

/** Welche Station des Lifts (die Bergstation hat keine Zone). */
export type StationKind = 'bottom' | 'middle';

/** Koordinatensystem einer Station in der Welt: Mitte auf der Fahrlinie, Fahrtrichtung (bergauf) und rechts davon. */
export interface StationFrame {
  readonly center: Vec2;
  /** Waagerechte Fahrtrichtung (Einheitsvektor), genau wie die Darstellung in src/resort/lift-render.ts. */
  readonly dir: Vec2;
  /** Rechts von `dir` (Karte von oben): (−dir.z, dir.x), die Seite der Bergfahrt. */
  readonly right: Vec2;
}

/**
 * Koordinatensystem der Talstation (`'bottom'`), der Mittelstation (`'middle'`) oder der Bergstation (`'top'`) eines
 * Lifts. Fahrtrichtung wie in lift-render.ts: Richtung zur nächsten Station (Bergstation: von der vorigen Station her); an der
 * Mittelstation Mittel aus Richtung zur Mitte und Richtung von dort weiter.
 */
export function stationFrame(lift: Pick<Lift, 'bottom' | 'top' | 'middle'>, which: StationKind | 'top'): StationFrame {
  let center: Vec2;
  let dir: Vec2;
  if (which === 'bottom') {
    center = lift.bottom;
    const next = lift.middle ?? lift.top;
    dir = unitVec2(next.x - lift.bottom.x, next.z - lift.bottom.z);
  } else if (which === 'top') {
    center = lift.top;
    const previous = lift.middle ?? lift.bottom;
    dir = unitVec2(lift.top.x - previous.x, lift.top.z - previous.z);
  } else {
    if (!lift.middle) throw new Error('Der Lift hat keine Mittelstation');
    center = lift.middle;
    const a = unitVec2(lift.middle.x - lift.bottom.x, lift.middle.z - lift.bottom.z);
    const b = unitVec2(lift.top.x - lift.middle.x, lift.top.z - lift.middle.z);
    dir = unitVec2(a.x + b.x, a.z + b.z);
  }
  return { center, dir, right: rightOf(dir) };
}

/** Punkt (`side`, `along`) der Stationskoordinaten in Weltkoordinaten (x, z). */
export function toWorld(frame: StationFrame, side: number, along: number): Vec2 {
  return { x: frame.center.x + frame.right.x * side + frame.dir.x * along, z: frame.center.z + frame.right.z * side + frame.dir.z * along };
}

/** Richtung (`side`, `along`) der Stationskoordinaten in Weltkoordinaten (ohne Verschiebung). */
export function toWorldDir(frame: StationFrame, side: number, along: number): Vec2 {
  return { x: frame.right.x * side + frame.dir.x * along, z: frame.right.z * side + frame.dir.z * along };
}
