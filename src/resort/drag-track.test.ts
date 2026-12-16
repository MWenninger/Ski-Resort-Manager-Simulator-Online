import { describe, expect, it } from 'vitest';
import { LOAD_ALONG } from '../core/station-specs';
import {
  DRAG_TRACK_ALPHA,
  DRAG_TRACK_COLUMNS,
  DRAG_TRACK_END_MARGIN,
  DRAG_TRACK_LATERAL,
  dragTrackIndexCount,
  dragTrackKey,
  dragTrackSections,
  dragTrackVertexCount,
  writeDragTrackIndices,
} from './drag-track';

const lift = { id: 'l1', type: 'drag' as const, bottom: { x: 0, z: 0 }, top: { x: 0, z: 300 } };

describe('Schlepplift-Spur', () => {
  it('nur Schlepplifte haben eine Spur', () => {
    expect(dragTrackSections({ ...lift, type: 'chair4' })).toEqual([]);
    expect(dragTrackSections(lift).length).toBeGreaterThan(10);
  });

  it('die Spur liegt auf dem Bergfahrt-Strang (rechts der Fahrtrichtung) zwischen Einstieg und kurz vor der Bergstation', () => {
    const sections = dragTrackSections(lift);
    const first = sections[0]!;
    const last = sections[sections.length - 1]!;
    // Fahrtrichtung +z: rechts ist (−1, 0).
    expect(first.rightX).toBeCloseTo(-1, 9);
    expect(first.x).toBeCloseTo(-1, 9);
    expect(first.z).toBeCloseTo(LOAD_ALONG.drag, 9);
    expect(last.z).toBeCloseTo(300 - DRAG_TRACK_END_MARGIN, 9);
  });

  it('zu kurze Trassen haben keine Spur', () => {
    expect(dragTrackSections({ ...lift, top: { x: 0, z: 14 } })).toEqual([]);
  });

  it('Querschnitt: zwei Rillen, Ränder durchsichtig, Alpha und Querlage gleich lang', () => {
    expect(DRAG_TRACK_LATERAL).toHaveLength(DRAG_TRACK_COLUMNS);
    expect(DRAG_TRACK_ALPHA).toHaveLength(DRAG_TRACK_COLUMNS);
    expect(DRAG_TRACK_ALPHA[0]).toBe(0);
    expect(DRAG_TRACK_ALPHA[DRAG_TRACK_COLUMNS - 1]).toBe(0);
    for (let c = 1; c < DRAG_TRACK_COLUMNS; c++) expect(DRAG_TRACK_LATERAL[c]!).toBeGreaterThan(DRAG_TRACK_LATERAL[c - 1]!);
  });

  it('Indizes: sieben Vierecke je Abschnitt, alle Indizes im Eckpunktbereich', () => {
    const sections = 5;
    const indices = new Array<number>(dragTrackIndexCount(sections)).fill(-1);
    const end = writeDragTrackIndices(indices, 0, 0, sections);
    expect(end).toBe(indices.length);
    expect(indices.length).toBe((sections - 1) * (DRAG_TRACK_COLUMNS - 1) * 6);
    for (const i of indices) {
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(dragTrackVertexCount(sections));
    }
  });

  it('die Kennung ändert sich mit Lage und Gelände, nicht mit anderen Liften', () => {
    const a = dragTrackKey([lift], 1);
    expect(dragTrackKey([lift], 2)).not.toBe(a);
    expect(dragTrackKey([{ ...lift, top: { x: 5, z: 300 } }], 1)).not.toBe(a);
    expect(dragTrackKey([lift, { id: 'x', type: 'chair4', bottom: { x: 1, z: 1 }, top: { x: 9, z: 9 } }], 1)).toBe(a);
  });
});
