// Schlepplift-Spur (rein, ohne three/DOM): die Rille, die die Bügel und die Ski der Fahrenden entlang der Schlepplift-Trasse
// in den Schnee ziehen. Die Linie liegt auf dem Bergfahrt-Strang (rechts der Fahrtrichtung um `CABLE_OFFSET.drag`, wie die Gäste in
// `skiers/emit-riders.ts`), zwischen Einstieg an der Talstation und kurz vor der Bergstation. Der Querschnitt hat zwei weiche Rillen
// für die Ski und einen schwachen Mittelsteg. Die Zeichnung steht in `rider/drag-track-render.ts` (nur im Fahrmodus).
import { LOAD_ALONG, CABLE_OFFSET } from '../core/station-specs';
import { rightOf, unitVec2 } from '../core/geometry';
import type { Lift, Vec2 } from '../core/state';

/** Abstand der Querschnitte entlang der Trasse (m). */
export const DRAG_TRACK_SPACING = 4;
/** Abstand zur Bergstation, an dem die Spur endet (m). */
export const DRAG_TRACK_END_MARGIN = 12;
/** Querlage der Spalten von der Strangmitte (m, rechts positiv) und Deckkraft vor dem Beleuchten: zwei Rillen, schwacher Steg. */
export const DRAG_TRACK_LATERAL: readonly number[] = [-0.34, -0.24, -0.12, -0.05, 0.05, 0.12, 0.24, 0.34];
export const DRAG_TRACK_ALPHA: readonly number[] = [0, 0.5, 0.5, 0.14, 0.14, 0.5, 0.5, 0];
/** Spalten je Querschnitt. */
export const DRAG_TRACK_COLUMNS = DRAG_TRACK_LATERAL.length;
/** Farbe der Rille (RGB 0 … 1, vor Beleuchtung): etwas dunkler und blauer als der Schnee. */
export const DRAG_TRACK_TINT: readonly [number, number, number] = [0.46, 0.57, 0.74];

/** Ein Querschnitt: Punkt auf dem Strang und Querrichtung (rechts, Einheitsvektor). */
export interface DragSection {
  x: number;
  z: number;
  rightX: number;
  rightZ: number;
}

/** Querschnitte der Spur eines Schlepplifts (leer bei anderen Typen oder zu kurzer Trasse). */
export function dragTrackSections(lift: Pick<Lift, 'type' | 'bottom' | 'top'>): DragSection[] {
  if (lift.type !== 'drag') return [];
  const dir = unitVec2(lift.top.x - lift.bottom.x, lift.top.z - lift.bottom.z);
  const right = rightOf(dir);
  const length = Math.hypot(lift.top.x - lift.bottom.x, lift.top.z - lift.bottom.z);
  const from = LOAD_ALONG.drag;
  const to = length - DRAG_TRACK_END_MARGIN;
  if (to - from < DRAG_TRACK_SPACING) return [];
  const rows = Math.max(1, Math.ceil((to - from) / DRAG_TRACK_SPACING));
  const sections: DragSection[] = [];
  for (let i = 0; i <= rows; i++) {
    const along = from + ((to - from) * i) / rows;
    sections.push({
      x: lift.bottom.x + dir.x * along + right.x * CABLE_OFFSET.drag,
      z: lift.bottom.z + dir.z * along + right.z * CABLE_OFFSET.drag,
      rightX: right.x,
      rightZ: right.z,
    });
  }
  return sections;
}

/** Kennung der Schlepplifte (Lage), zu der die Spur zuletzt gebaut wurde; ändert sie sich, wird neu gebaut. */
export function dragTrackKey(lifts: readonly Pick<Lift, 'id' | 'type' | 'bottom' | 'top'>[], terrainRevision: number): string {
  let key = String(terrainRevision);
  for (const lift of lifts) if (lift.type === 'drag') key += `|${lift.id}:${lift.bottom.x},${lift.bottom.z}>${lift.top.x},${lift.top.z}`;
  return key;
}

/** Eckpunkt-Zahl einer Spur mit `sections` Querschnitten. */
export function dragTrackVertexCount(sections: number): number {
  return sections * DRAG_TRACK_COLUMNS;
}

/** Index-Zahl einer Spur mit `sections` Querschnitten: sieben Vierecke je Abschnitt zwischen zwei Querschnitten. */
export function dragTrackIndexCount(sections: number): number {
  return Math.max(0, sections - 1) * (DRAG_TRACK_COLUMNS - 1) * 6;
}

/** Schreibt die Dreiecke einer Spur mit `sections` Querschnitten ab Eckpunkt `base` in `out` ab `offset`; liefert das Ende. */
export function writeDragTrackIndices(out: Uint32Array | number[], offset: number, base: number, sections: number): number {
  let k = offset;
  for (let s = 1; s < sections; s++) {
    const prev = base + (s - 1) * DRAG_TRACK_COLUMNS;
    const cur = prev + DRAG_TRACK_COLUMNS;
    for (let c = 0; c < DRAG_TRACK_COLUMNS - 1; c++) {
      out[k++] = prev + c;
      out[k++] = prev + c + 1;
      out[k++] = cur + c;
      out[k++] = prev + c + 1;
      out[k++] = cur + c + 1;
      out[k++] = cur + c;
    }
  }
  return k;
}

/** Punkt (x, z) der Spalte `column` im Querschnitt. */
export function dragTrackPoint(section: DragSection, column: number, out: Vec2): Vec2 {
  const lateral = DRAG_TRACK_LATERAL[column] ?? 0;
  out.x = section.x + section.rightX * lateral;
  out.z = section.z + section.rightZ * lateral;
  return out;
}
