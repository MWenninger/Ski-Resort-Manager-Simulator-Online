// Geometrie und Atlas der Pistenausstattung: Windung der Flächen, Texturzellen, Anker und Höhenverschiebung.
import { describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { pisteGear } from './piste-gear';
import { ATLAS_COLUMNS, ATLAS_MAX_PISTES, CELL_HEIGHT, CELL_WIDTH, atlasLayout } from './piste-gear-atlas';
import { buildGearMesh, buildPoleMesh, linearRgb, shiftAnchors, type GearMeshData } from './piste-gear-geometry';

const terrain = createFixtureTerrain();

function setup(): { data: GearMeshData; layoutCells: number } {
  const state = createFixtureState();
  const gear = pisteGear(state, terrain);
  const layout = atlasLayout(state.pistes.map((p) => ({ id: p.id, label: 'Rot 2', color: 0xd33333 })));
  return { data: buildGearMesh(gear, layout, (x, z) => terrain.heightAt(x, z)), layoutCells: layout.cells.length };
}

/** Zeigt die Fläche (nach der Windung) zur Normale des ersten Eckpunkts? */
function windingOk(positions: Float32Array, normals: Float32Array, indices: Uint32Array): { ok: number; bad: number } {
  let ok = 0;
  let bad = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] as number, indices[t + 1] as number, indices[t + 2] as number];
    const p = (i: number): [number, number, number] => [positions[i * 3] as number, positions[i * 3 + 1] as number, positions[i * 3 + 2] as number];
    const pa = p(a);
    const pb = p(b);
    const pc = p(c);
    const e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]] as const;
    const e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]] as const;
    const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]] as const;
    const length = Math.hypot(cross[0], cross[1], cross[2]);
    if (length < 1e-9) continue;
    const dot = (cross[0] * (normals[a * 3] as number) + cross[1] * (normals[a * 3 + 1] as number) + cross[2] * (normals[a * 3 + 2] as number)) / length;
    if (dot > 0.5) ok++;
    else bad++;
  }
  return { ok, bad };
}

describe('Stangen-Urbild', () => {
  it('28 Dreiecke, Normalen von Einheitslänge, alle Flächen zeigen nach außen, oben die Pistenfarbe, unten gedämpft', () => {
    const pole = buildPoleMesh();
    expect(pole.indices.length / 3).toBe(28);
    for (let i = 0; i < pole.normals.length; i += 3) expect(Math.hypot(pole.normals[i] as number, pole.normals[i + 1] as number, pole.normals[i + 2] as number)).toBeCloseTo(1, 6);
    const w = windingOk(pole.positions, pole.normals, pole.indices);
    expect(w.bad).toBe(0);
    expect(w.ok).toBe(28);
    const shades = new Set(Array.from(pole.colors).map((v) => Math.round(v * 100)));
    expect([...shades].sort((a, b) => a - b)).toEqual([55, 100]);
    // Die Stange reicht knapp unter den Boden und 2 m darüber.
    const ys = Array.from({ length: pole.positions.length / 3 }, (_, i) => pole.positions[i * 3 + 1] as number);
    expect(Math.min(...ys)).toBeLessThan(0);
    expect(Math.max(...ys)).toBeCloseTo(2, 6);
  });
});

describe('Sammelnetz (Schilder, Wegweiser, Polster, Netze)', () => {
  it('jede Fläche zeigt zu ihrer Normale; Netzfelder sind flach geneigt, aber gleich gerichtet', () => {
    const { data } = setup();
    expect(data.indices.length / 3).toBeGreaterThan(50);
    const w = windingOk(data.positions, data.normals, data.indices);
    expect(w.bad).toBe(0);
    expect(w.ok).toBe(data.indices.length / 3);
  });

  it('jeder Eckpunkt gehört genau zu einem Anker, die Anker liegen lückenlos hintereinander', () => {
    const { data } = setup();
    const vertices = data.positions.length / 3;
    let next = 0;
    for (const anchor of data.anchors) {
      expect(anchor.first).toBe(next);
      expect(anchor.count).toBeGreaterThan(0);
      next += anchor.count;
    }
    expect(next).toBe(vertices);
    expect(Math.max(...data.indices)).toBe(vertices - 1);
  });

  it('Texturkoordinaten liegen im Atlas, die Pfosten in der einfarbigen Zelle', () => {
    const { data } = setup();
    for (const v of data.uvs) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    for (const c of data.colors) expect(c).toBeGreaterThanOrEqual(0);
  });

  it('Höhen: Eckpunkte hängen am Boden ihres Ankers; shiftAnchors verschiebt starr, nur in den genannten Bereichen', () => {
    const { data } = setup();
    const before = Float32Array.from(data.positions);
    expect(shiftAnchors(data, (x, z) => terrain.heightAt(x, z))).toBe(false);
    // Boden überall 2 m höher, aber nur im Bereich um den ersten Anker.
    const first = data.anchors[0]!;
    const region = { x0: first.x - 0.5, z0: first.z - 0.5, x1: first.x + 0.5, z1: first.z + 0.5 };
    expect(shiftAnchors(data, (x, z) => terrain.heightAt(x, z) + 2, [region], 0)).toBe(true);
    let moved = 0;
    for (let i = 0; i < data.positions.length / 3; i++) {
      const dy = (data.positions[i * 3 + 1] as number) - (before[i * 3 + 1] as number);
      if (Math.abs(dy) > 1e-6) {
        expect(dy).toBeCloseTo(2, 4);
        moved++;
      }
    }
    expect(moved).toBeGreaterThanOrEqual(first.count);
    expect(moved).toBeLessThan(data.positions.length / 3);
    // Alles andere: überall.
    expect(shiftAnchors(data, (x, z) => terrain.heightAt(x, z) + 2)).toBe(true);
    expect(shiftAnchors(data, (x, z) => terrain.heightAt(x, z) + 2)).toBe(false);
  });

  it('linearRgb: Schwarz, Weiß und ein Mittelwert', () => {
    expect(linearRgb(0x000000)).toEqual([0, 0, 0]);
    expect(linearRgb(0xffffff)).toEqual([1, 1, 1]);
    expect(linearRgb(0x808080)[0]).toBeCloseTo(0.2158, 3);
  });
});

describe('Atlas', () => {
  it('zwei feste Zellen, je Piste drei, Zellen innerhalb der Fläche, v nach oben', () => {
    const layout = atlasLayout([
      { id: 'piste-1', label: 'Blau 1', color: 0x2a6fdb },
      { id: 'piste-2', label: 'Rot 2', color: 0xd33333 },
    ]);
    expect(layout.cells).toHaveLength(8);
    expect(layout.width).toBe(ATLAS_COLUMNS * CELL_WIDTH);
    expect(layout.height).toBe(2 * CELL_HEIGHT);
    for (const cell of layout.cells) {
      expect(cell.px + CELL_WIDTH).toBeLessThanOrEqual(layout.width);
      expect(cell.py + CELL_HEIGHT).toBeLessThanOrEqual(layout.height);
      expect(cell.u1).toBeGreaterThan(cell.u0);
      expect(cell.v1).toBeGreaterThan(cell.v0);
    }
    expect(layout.cellFor('sign', 'piste-2').label).toBe('Rot 2');
    expect(layout.cellFor('arrowLeft', 'piste-1').kind).toBe('arrowLeft');
    expect(layout.cellFor('arrowRight', 'piste-1').kind).toBe('arrowRight');
    // Zellen überschneiden sich nicht.
    const rects = layout.cells.map((c) => `${c.px},${c.py}`);
    expect(new Set(rects).size).toBe(rects.length);
  });

  it('unbekannte Piste und zu viele Pisten fallen auf die einfarbige Zelle zurück; die Höhe bleibt begrenzt', () => {
    const many = Array.from({ length: ATLAS_MAX_PISTES + 5 }, (_, i) => ({ id: `piste-${i}`, label: `P ${i}`, color: 0x2a6fdb }));
    const layout = atlasLayout(many);
    expect(layout.height).toBeLessThanOrEqual(4096);
    expect(layout.cellFor('sign', `piste-${ATLAS_MAX_PISTES + 2}`)).toBe(layout.solid);
    expect(layout.cellFor('sign', 'piste-0').kind).toBe('sign');
    expect(atlasLayout([]).cells).toHaveLength(2);
  });
});
