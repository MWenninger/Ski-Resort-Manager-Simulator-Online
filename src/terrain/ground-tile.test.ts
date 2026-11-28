// Boden-Kacheln gegen die Rechenfläche: Die wirkliche Geometrie von `buildGroundTile` muss mit `meshHeightAt` übereinstimmen
// (sonst schweben Lifte und Gäste auf halben Dreiecken), und beide nutzen dieselbe Zerlegung aus mesh-grid.ts.
import { describe, expect, it } from 'vitest';
import { generateMountain } from './generate';
import { buildGroundTile, TILE_CELLS } from './ground-render';
import { MESH_CELL_TRIANGLES, MESH_STEP, meshHeightAt, meshTriangleIndex } from './mesh-grid';

const terrain = generateMountain(7);
const density = (): number => 0;

/** Schwerpunkt und drei weitere Punkte im Inneren eines Dreiecks (Schwerpunktkoordinaten). */
const SAMPLES: readonly (readonly [number, number, number])[] = [
  [1 / 3, 1 / 3, 1 / 3],
  [0.6, 0.2, 0.2],
  [0.2, 0.6, 0.2],
  [0.2, 0.2, 0.6],
];

function checkTile(i0: number, j0: number, nx: number, nz: number): void {
  const geometry = buildGroundTile(terrain, terrain, density, i0, j0, nx, nz);
  const position = geometry.getAttribute('position');
  expect(position.count).toBe(nx * nz * 6);
  const normal = geometry.getAttribute('normal');
  let checked = 0;
  for (let t = 0; t < position.count; t += 3) {
    const p = [0, 1, 2].map((k) => ({ x: position.getX(t + k), y: position.getY(t + k), z: position.getZ(t + k) }));
    // Nach oben gewandt (gegen den Uhrzeigersinn von oben gesehen).
    expect(normal.getY(t), `Dreieck ${t / 3}: Normale zeigt nicht nach oben`).toBeGreaterThan(0);
    for (const [a, b, c] of SAMPLES) {
      const x = p[0]!.x * a + p[1]!.x * b + p[2]!.x * c;
      const z = p[0]!.z * a + p[1]!.z * b + p[2]!.z * c;
      const y = p[0]!.y * a + p[1]!.y * b + p[2]!.y * c;
      // Float32-Höhen der Kachel gegen Float64-Rechnung: wenige Millimeter Abweichung sind Rundung, kein Formfehler.
      expect(Math.abs(y - meshHeightAt(terrain, x, z)), `Dreieck ${t / 3} bei (${x.toFixed(1)}, ${z.toFixed(1)})`).toBeLessThan(0.01);
      checked += 1;
    }
  }
  expect(checked).toBe(nx * nz * 2 * SAMPLES.length);
}

describe('buildGroundTile gegen meshHeightAt', () => {
  it('Kachel in der Mitte der Karte', () => {
    checkTile(6 * TILE_CELLS, 4 * TILE_CELLS, TILE_CELLS, TILE_CELLS);
  });

  it('Kachel an der Ecke (Tal, linker Rand) und am gegenüberliegenden Rand', () => {
    checkTile(0, 0, TILE_CELLS, TILE_CELLS);
    const cellsX = Math.round(terrain.width / MESH_STEP);
    const cellsZ = Math.round(terrain.depth / MESH_STEP);
    checkTile(cellsX - TILE_CELLS, cellsZ - TILE_CELLS, TILE_CELLS, TILE_CELLS);
  });

  it('kleine Kachel (3 × 7 Zellen)', () => {
    checkTile(100, 50, 3, 7);
  });
});

describe('Zerlegung der Zelle (mesh-grid.ts)', () => {
  it('zwei Dreiecke entlang der Diagonale (0,0)–(1,1); der Schwerpunkt liegt im jeweiligen Dreieck', () => {
    expect(MESH_CELL_TRIANGLES).toHaveLength(2);
    for (const triangle of MESH_CELL_TRIANGLES) {
      const keys = triangle.corners.map(([di, dj]) => `${di},${dj}`);
      expect(keys).toContain('0,0');
      expect(keys).toContain('1,1');
      const [cx, cz] = triangle.centroid;
      const mean = (index: 0 | 1): number => triangle.corners.reduce((sum, corner) => sum + corner[index], 0) / 3;
      expect(cx / 3).toBeCloseTo(mean(0), 12);
      expect(cz / 3).toBeCloseTo(mean(1), 12);
      expect(meshTriangleIndex(cx / 3, cz / 3)).toBe(MESH_CELL_TRIANGLES.indexOf(triangle));
    }
  });
});
