// Mittelstation mit Knick (Zeichnung): Die Seile der Gondel dürfen keine Hallenwand schneiden, sondern laufen gerade durch die
// offenen Stirnseiten. Geprüft an der echten Fahrlinie (`liftRidePath`) und den Seilsträngen, wie `createLiftVisual` sie legt
// (Fahrlinie ± `CABLE_OFFSET` quer zur gemittelten Richtung), gegen die Wände der Hallenabschnitte aus `hallSections`.
import { describe, expect, it } from 'vitest';
import { liftRidePath, rightOf } from '../core/geometry';
import { pointDirections } from '../core/pylon-spots';
import { stationFrame } from '../core/station-frame';
import { CABLE_OFFSET, STATION_SPECS } from '../core/station-layout';
import { createLiftUsage, type Lift, type Vec2 } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import { hallSections, stationBend, type HallSection } from './station-bend';
import { ROOF_OVERHANG, stationWallMid } from './station-kit-render';

const terrain = createFixtureTerrain();
const SPEC = STATION_SPECS.gondola;
const OFFSET = CABLE_OFFSET.gondola;
const WALL_MID = stationWallMid(SPEC.width / 2);

function gondola(middleX: number, middleZ = 60): Lift {
  return {
    id: 'g',
    type: 'gondola',
    bottom: { x: 0, z: 260 },
    top: { x: 0, z: -140 },
    middle: { x: middleX, z: middleZ },
    capacityPerMinute: 60,
    speed: 5,
    builtAt: 0,
    feeder: false,
    usage: createLiftUsage(0),
  };
}

/** Beide Seilstränge im Bereich der Mittelstation (Einfahrt → Mitte → Ausfahrt) als Linienzüge (x, z). */
function strandsInMiddleStation(lift: Lift): Vec2[][] {
  const path = liftRidePath(terrain, lift);
  const dirs = pointDirections(path);
  const from = path.stationExits[1] ?? 0;
  const to = path.stationExits[2] ?? 0;
  return [1, -1].map((side) => {
    const line: Vec2[] = [];
    for (let i = from; i <= to; i++) {
      const p = path.points[i];
      const d = dirs[i] ?? { x: 0, z: 1 };
      if (!p) continue;
      const right = rightOf(d);
      line.push({ x: p.x + right.x * OFFSET * side, z: p.z + right.z * OFFSET * side });
    }
    return line;
  });
}

/** Wände der Abschnitte als Strecken (Mittellinie der Wand), ohne die Wandöffnung der Anstell-Zone. */
function wallSegments(sections: readonly HallSection[]): [Vec2, Vec2][] {
  const out: [Vec2, Vec2][] = [];
  for (const section of sections) {
    for (const [sign, range] of [[1, section.walls.left], [-1, section.walls.right]] as const) {
      const at = (along: number): Vec2 => ({
        x: section.center.x + section.dir.z * sign * WALL_MID + section.dir.x * along,
        z: section.center.z - section.dir.x * sign * WALL_MID + section.dir.z * along,
      });
      out.push([at(range[0]), at(range[1])]);
    }
  }
  return out;
}

function cross(o: Vec2, a: Vec2, b: Vec2): number {
  return (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
}

function intersects(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  return cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
}

function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
}

/** Kleinster Abstand der Linienzüge zu den Wänden; negativ, wenn ein Strang eine Wand kreuzt. */
function clearance(strands: readonly Vec2[][], walls: readonly [Vec2, Vec2][]): number {
  let best = Infinity;
  for (const line of strands) {
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i];
      const b = line[i + 1];
      if (!a || !b) continue;
      for (const [c, d] of walls) {
        if (intersects(a, b, c, d)) return -1;
        const steps = 40;
        for (let k = 0; k <= steps; k++) best = Math.min(best, distanceToSegment({ x: a.x + ((b.x - a.x) * k) / steps, z: a.z + ((b.z - a.z) * k) / steps }, c, d));
      }
    }
  }
  return best;
}

function sectionsOf(lift: Lift): HallSection[] {
  const frame = stationFrame(lift, 'middle');
  return hallSections(frame.center, frame.dir, SPEC.width, SPEC.length, ROOF_OVERHANG, stationBend(lift));
}

/** Mittelstation seitlich verschoben: Knick nach rechts und links, von sanft bis stark. */
const MIDDLE_X = [-200, -100, -40, -15, 15, 40, 100, 200];

describe('Mittelstation mit Knick: Seile durch die Stirnseiten', () => {
  it('ohne Knick bleibt es bei der geraden Halle', () => {
    const lift = gondola(0);
    expect(stationBend(lift)).toBeNull();
    const sections = sectionsOf(lift);
    expect(sections).toHaveLength(1);
    expect(sections[0]?.plate).toEqual([-SPEC.length / 2, SPEC.length / 2]);
    // Lifte ohne Mittelstation haben nie einen Knick.
    const { middle: _middle, ...plain } = gondola(0);
    expect(stationBend(plain)).toBeNull();
  });

  it('Vergleich: in der alten geraden Halle schnitten die Seile ab etwa 20 Grad Knick die Wand', () => {
    const wallHits = MIDDLE_X.filter((x) => {
      const lift = gondola(x);
      const frame = stationFrame(lift, 'middle');
      const straight = hallSections(frame.center, frame.dir, SPEC.width, SPEC.length, ROOF_OVERHANG, null);
      return clearance(strandsInMiddleStation(lift), wallSegments(straight)) < 0.5;
    });
    expect(wallHits.length).toBeGreaterThanOrEqual(6);
  });

  it('geteilte Halle: kein Seil schneidet eine Wand und der Abstand bleibt wie bei der geraden Station', () => {
    const straightClearance = WALL_MID - OFFSET;
    for (const x of MIDDLE_X) {
      const lift = gondola(x);
      expect(stationBend(lift), `x=${x}`).not.toBeNull();
      const sections = sectionsOf(lift);
      expect(sections, `x=${x}`).toHaveLength(2);
      const gap = clearance(strandsInMiddleStation(lift), wallSegments(sections));
      expect(gap, `x=${x}: Abstand Seil–Wand`).toBeGreaterThanOrEqual(straightClearance - 0.15);
    }
  });

  it('Seilachse und Hallenachse fallen zusammen: Ein- und Ausfahrtspunkt liegen auf der Achse ihrer Hälfte', () => {
    for (const x of MIDDLE_X) {
      const lift = gondola(x);
      const path = liftRidePath(terrain, lift);
      const sections = sectionsOf(lift);
      const centre = path.points[(path.stationExits[1] ?? 0) + 1];
      expect(centre).toBeDefined();
      [path.points[path.stationExits[1] ?? 0], path.points[path.stationExits[2] ?? 0]].forEach((p, k) => {
        const section = sections[k];
        if (!p || !section || !centre) throw new Error('Punkt fehlt');
        // Quer zur Achse der Hälfte: Abstand von der Geraden durch die Stationsmitte in Richtung der Hälfte.
        const lateral = (p.x - centre.x) * -section.dir.z + (p.z - centre.z) * section.dir.x;
        expect(Math.abs(lateral), `x=${x}, Hälfte ${k}`).toBeLessThan(1e-6);
      });
    }
  });

  it('Gehrung: Außenwand länger, Innenwand kürzer als die Mitte; Stirnseiten bleiben offen', () => {
    for (const x of [-100, 100]) {
      const lift = gondola(x);
      const [entry, exit] = sectionsOf(lift);
      if (!entry || !exit) throw new Error('zwei Hälften erwartet');
      const entryWalls = [entry.walls.left[1], entry.walls.right[1]];
      const exitWalls = [exit.walls.left[0], exit.walls.right[0]];
      expect(Math.max(...entryWalls)).toBeGreaterThan(0);
      expect(Math.min(...entryWalls)).toBeLessThan(0);
      expect(Math.min(...exitWalls)).toBeLessThan(0);
      expect(Math.max(...exitWalls)).toBeGreaterThan(0);
      // Außen und innen liegen spiegelbildlich: die Summe der Enden beider Wände ist nur die doppelte Überlappung.
      expect(entryWalls[0]! + entryWalls[1]!).toBeCloseTo(0.6, 6);
      expect(entry.walls.left[0]).toBe(-SPEC.length / 2);
      expect(exit.walls.right[1]).toBe(SPEC.length / 2);
      expect(entry.openEnds).toEqual([-1]);
      expect(exit.openEnds).toEqual([1]);
      expect(entry.entrance).toBe(true);
      expect(exit.entrance).toBe(false);
    }
  });
});
