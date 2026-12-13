// Stützenliste eines Lifts: EINE Liste der Standorte aller Zwischenstützen, die die
// Zeichnung (`src/resort/lift-render.ts`) und die Hindernisse des Fahrmodus (`src/rider/obstacles.ts`) beide lesen.
// Die Fahrlinie (`liftRidePath`) und damit die Gäste-Simulation bleiben unberührt: die Liste ist eine eigene, nur lesende Funktion.
//
// Schlepplift: Stützen an Stichproben der Fahrlinie, etwa alle `PYLON_SPACING` Meter. Seilbahnen: je freiem Seilabschnitt
// (Ausfahrt → Einfahrt) die vom Spiel gesetzten Stützen (`RidePath.supports`: die Zwischenpunkte der Fahrlinie, inzwischen
// samt Anstiegsstützen) und auf langen geraden Stücken zwischen zwei Stützen zusätzlich Stützen in regelmäßigem Abstand (nur für
// Stücke, die länger als anderthalb Abstände sind).
import { DRAG_ROPE_HEIGHT, LIFT_LINE_SPECS, liftRidePath, unitVec2, type RidePath } from './geometry';
import { PYLON_SPACING } from './pylon-dims';
import type { Lift, LiftType, Vec2, Vec3 } from './state';
import type { Terrain } from './terrain';

/** Eine Stütze: Fußpunkt (x, z), absolute Seilhöhe und waagerechte Fahrtrichtung des Seils an dieser Stelle. */
export interface PylonSpot {
  readonly x: number;
  readonly z: number;
  readonly cableY: number;
  readonly dir: Vec2;
}

/** Fahrtrichtung an jedem Punkt der Fahrlinie: Richtung des Abschnitts, an Ecken gemittelt. */
export function pointDirections(path: RidePath): Vec2[] {
  return path.points.map((p, i) => {
    const prev = path.points[i - 1];
    const next = path.points[i + 1];
    const a = prev ? unitVec2(p.x - prev.x, p.z - prev.z) : null;
    const b = next ? unitVec2(next.x - p.x, next.z - p.z) : null;
    if (a && b) return unitVec2(a.x + b.x, a.z + b.z);
    return a ?? b ?? { x: 0, z: 1 };
  });
}

/** Stützen aus einer fertigen Fahrlinie `path` eines Lifts vom Typ `type` (in der Reihenfolge entlang der Strecke). */
export function liftPylonSpots(path: RidePath, type: LiftType, pointDirs: readonly Vec2[] = pointDirections(path)): PylonSpot[] {
  const spacing = PYLON_SPACING[type];
  const spots: PylonSpot[] = [];
  if (LIFT_LINE_SPECS[type].followsTerrain) {
    // Schlepplift: Stützen an Stichproben der Fahrlinie; das Förderseil hängt `DRAG_ROPE_HEIGHT` über dem Gelände.
    let lastAlong = 0;
    for (let i = 1; i < path.points.length - 1; i++) {
      const along = path.cumulative[i] ?? 0;
      if (along - lastAlong < spacing || path.length - along < spacing / 2) continue;
      lastAlong = along;
      const p = path.points[i];
      if (p) spots.push({ x: p.x, z: p.z, cableY: p.y + DRAG_ROPE_HEIGHT, dir: pointDirs[i] ?? { x: 0, z: 1 } });
    }
    return spots;
  }
  for (let section = 0; section + 1 < path.stationExits.length; section += 2) {
    const from = path.stationExits[section] ?? 0;
    const to = path.stationExits[section + 1] ?? path.points.length - 1;
    // Zwischenpunkte der Fahrlinie sind die gesetzten Stützen (inzwischen immer mit den beiden Anstiegsstützen hinter der
    // Ausfahrt und vor der Einfahrt); Seilhöhe und Stützenhöhe folgen dem Profil. Gerade Seilstücke zwischen zwei Stützen (bzw.
    // ohne Stützen zwischen Ausfahrt und Einfahrt) bekommen Stützen in regelmäßigem Abstand; die Stücke vom Hallenende zur
    // Anstiegsstütze nicht (dort steigt das Seil an).
    const interior = to - from > 1;
    const first = interior ? from + 1 : from;
    const last = interior ? to - 1 : to;
    for (let i = first; i <= last; i++) {
      const p = path.points[i];
      if (interior && p) spots.push({ x: p.x, z: p.z, cableY: p.y, dir: pointDirs[i] ?? { x: 0, z: 1 } });
      if (i < last) fillStraight(spots, path.points[i], path.points[i + 1], spacing);
    }
    if (!interior) fillStraight(spots, path.points[from], path.points[to], spacing);
  }
  return spots;
}

/** Stützen in regelmäßigem Abstand `spacing` auf dem geraden Seilstück a → b (nur, wenn es länger als anderthalb Abstände ist). */
function fillStraight(spots: PylonSpot[], a: Vec3 | undefined, b: Vec3 | undefined, spacing: number): void {
  if (!a || !b) return;
  const dir = unitVec2(b.x - a.x, b.z - a.z);
  const count = Math.max(0, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / spacing) - 1);
  for (let k = 1; k <= count; k++) {
    const t = k / (count + 1);
    spots.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, cableY: a.y + (b.y - a.y) * t, dir });
  }
}

/** Stützen eines Lifts im Gelände `terrain` (nutzt die zwischengespeicherte Fahrlinie `liftRidePath`). */
export function pylonSpotsFor(terrain: Terrain, lift: Pick<Lift, 'type' | 'bottom' | 'top' | 'middle'>): PylonSpot[] {
  return liftPylonSpots(liftRidePath(terrain, lift), lift.type);
}
