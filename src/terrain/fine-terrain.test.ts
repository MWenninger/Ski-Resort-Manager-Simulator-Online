// Feines Gelände um den Fahrer: Fein-Bereich, Geomorph-Rampe, Fein-Kacheln gegen die Rechenfläche und zeitlich
// verteilter Aufbau im TileGrid. Läuft mit einer echten `THREE.Scene` ohne Renderer.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Terrain } from '../core/terrain';
import { generateMountain } from './generate';
import { buildFineGroundTile, buildGroundTile, fineTerrainAllowed, TileGrid } from './ground-render';
import {
  FINE_RAMP,
  FINE_STEP,
  GROUND_TILE_SIZE,
  fineFocusTiles,
  fineMeshHeightAt,
  fineRampWeight,
  meshHeightAt,
  meshTriangleIndex,
  type FineArea,
} from './mesh-grid';

const terrain = generateMountain(7);
const density = (): number => 0;
const halfX = terrain.width / 2;
const halfZ = terrain.depth / 2;

/** Unabhängige Vergleichsfläche: Netz mit Kantenlänge `step`, gleiche Diagonale (wie `meshAt` im Messlauf fine-terrain). */
function meshAt(t: Terrain, step: number, x: number, z: number): number {
  const fx = (x + t.width / 2) / step;
  const fz = (z + t.depth / 2) / step;
  const i = Math.min(Math.floor(fx), Math.round(t.width / step) - 1);
  const j = Math.min(Math.floor(fz), Math.round(t.depth / step) - 1);
  const tx = fx - i;
  const tz = fz - j;
  const at = (ii: number, jj: number): number => t.heightAt(-t.width / 2 + ii * step, -t.depth / 2 + jj * step);
  const h00 = at(i, j);
  const h11 = at(i + 1, j + 1);
  if (meshTriangleIndex(tx, tz) === 0) {
    const h10 = at(i + 1, j);
    return h00 + (h10 - h00) * tx + (h11 - h10) * tz;
  }
  const h01 = at(i, j + 1);
  return h00 + (h01 - h00) * tz + (h11 - h01) * tx;
}

/** Feste Pseudo-Folge in [0, 1) (kein Math.random). */
const frac = (k: number, a: number): number => (k * a) % 1;

describe('Fein-Bereich (mesh-grid.ts)', () => {
  it('3 × 3 Kacheln um die Kachel des Punkts, Rechteck auf Kachelgrenzen', () => {
    const area = fineFocusTiles(terrain, 10, 10);
    expect(area.ti1 - area.ti0).toBe(2);
    expect(area.tj1 - area.tj0).toBe(2);
    expect(area.x1 - area.x0).toBe(3 * GROUND_TILE_SIZE);
    expect(area.z1 - area.z0).toBe(3 * GROUND_TILE_SIZE);
    expect(10).toBeGreaterThan(area.x0 + GROUND_TILE_SIZE);
    expect(10).toBeLessThan(area.x1 - GROUND_TILE_SIZE);
  });

  it('am Kartenrand und in den Ecken nach innen geschoben, weiter 3 × 3', () => {
    for (const [x, z] of [
      [-halfX + 1, -halfZ + 1],
      [halfX - 1, halfZ - 1],
      [-halfX - 500, 0],
      [0, halfZ + 500],
    ] as const) {
      const area = fineFocusTiles(terrain, x, z);
      expect(area.ti1 - area.ti0).toBe(2);
      expect(area.tj1 - area.tj0).toBe(2);
      expect(area.x0).toBeGreaterThanOrEqual(-halfX);
      expect(area.x1).toBeLessThanOrEqual(halfX);
      expect(area.z0).toBeGreaterThanOrEqual(-halfZ);
      expect(area.z1).toBeLessThanOrEqual(halfZ);
    }
    expect(fineFocusTiles(terrain, -halfX + 1, -halfZ + 1).x0).toBe(-halfX);
    expect(fineFocusTiles(terrain, halfX - 1, halfZ - 1).z1).toBe(halfZ);
  });

  it('Gewicht: 1 am Rand und außerhalb, 0 ab der Rampenbreite im Inneren', () => {
    const area = fineFocusTiles(terrain, 0, 0);
    expect(fineRampWeight(area, area.x0, area.z0 + 600)).toBe(1);
    expect(fineRampWeight(area, area.x0 - 50, 0)).toBe(1);
    expect(fineRampWeight(area, area.x0 + FINE_RAMP, area.z0 + 600)).toBe(0);
    const mid = fineRampWeight(area, area.x0 + FINE_RAMP / 2, area.z0 + 600);
    expect(mid).toBeGreaterThan(0.4);
    expect(mid).toBeLessThan(0.6);
  });

  const area = fineFocusTiles(terrain, 100, 300);

  it('w = 1 überall: Fein-Fläche gleich meshHeightAt (1e-9)', () => {
    let worst = 0;
    for (let k = 0; k < 3000; k++) {
      const x = area.x0 + frac(k, 0.6180339887) * (area.x1 - area.x0);
      const z = area.z0 + frac(k, 0.7548776662) * (area.z1 - area.z0);
      worst = Math.max(worst, Math.abs(fineMeshHeightAt(terrain, area, x, z, () => 1) - meshHeightAt(terrain, x, z)));
    }
    expect(worst).toBeLessThan(1e-9);
  });

  it('Außenrand (auch Kantenmitten der 10-m-Zellen) gleich dem 20-m-Netz: kein Riss', () => {
    let worst = 0;
    for (let s = 0; s <= area.x1 - area.x0; s += FINE_STEP / 2) {
      for (const [x, z] of [
        [area.x0 + s, area.z0],
        [area.x0 + s, area.z1],
        [area.x0, area.z0 + s],
        [area.x1, area.z0 + s],
      ] as const) {
        worst = Math.max(worst, Math.abs(fineMeshHeightAt(terrain, area, x, z) - meshHeightAt(terrain, x, z)));
      }
    }
    expect(worst).toBeLessThan(1e-9);
  });

  it('im Inneren (Abstand ≥ Rampe) gleich der unabhängigen 10-m-Fläche', () => {
    let worst = 0;
    const inner = FINE_RAMP + FINE_STEP; // eine Zelle Abstand, damit alle drei Knoten w = 0 haben
    for (let k = 0; k < 3000; k++) {
      const x = area.x0 + inner + frac(k, 0.6180339887) * (area.x1 - area.x0 - 2 * inner);
      const z = area.z0 + inner + frac(k, 0.7548776662) * (area.z1 - area.z0 - 2 * inner);
      worst = Math.max(worst, Math.abs(fineMeshHeightAt(terrain, area, x, z) - meshAt(terrain, FINE_STEP, x, z)));
    }
    expect(worst).toBeLessThan(1e-9);
  });

  it('außerhalb des Bereichs meshHeightAt', () => {
    const x = area.x1 + 37;
    const z = area.z0 + 123;
    expect(fineMeshHeightAt(terrain, area, x, z)).toBe(meshHeightAt(terrain, x, z));
  });

  it('stetig über Kachelgrenzen im Inneren und über den Bereichsrand', () => {
    const eps = 1e-6;
    let worst = 0;
    for (let s = 3; s < area.z1 - area.z0; s += 7.3) {
      for (const x of [area.x0 + GROUND_TILE_SIZE, area.x0 + 2 * GROUND_TILE_SIZE, area.x1, area.x0]) {
        const z = area.z0 + s;
        worst = Math.max(worst, Math.abs(fineMeshHeightAt(terrain, area, x - eps, z) - fineMeshHeightAt(terrain, area, x + eps, z)));
      }
    }
    expect(worst).toBeLessThan(1e-3);
  });
});

/** Alle Dreiecke einer Geometrie an Schwerpunkt und Innenpunkten gegen eine Höhenfunktion. */
function worstDeviation(geometry: THREE.BufferGeometry, height: (x: number, z: number) => number): number {
  const position = geometry.getAttribute('position');
  let worst = 0;
  for (let t = 0; t < position.count; t += 3) {
    for (const [a, b, c] of [
      [1 / 3, 1 / 3, 1 / 3],
      [0.7, 0.2, 0.1],
      [0.1, 0.1, 0.8],
    ] as const) {
      const x = position.getX(t) * a + position.getX(t + 1) * b + position.getX(t + 2) * c;
      const z = position.getZ(t) * a + position.getZ(t + 1) * b + position.getZ(t + 2) * c;
      const y = position.getY(t) * a + position.getY(t + 1) * b + position.getY(t + 2) * c;
      worst = Math.max(worst, Math.abs(y - height(x, z)));
    }
  }
  return worst;
}

describe('Fein-Kacheln (buildFineGroundTile)', () => {
  const area: FineArea = fineFocusTiles(terrain, 100, 300);

  it('jede Fein-Kachel liegt auf fineMeshHeightAt (Float32-Rundung < 1 cm), Normalen nach oben', () => {
    for (let tj = area.tj0; tj <= area.tj1; tj++) {
      for (let ti = area.ti0; ti <= area.ti1; ti++) {
        const geometry = buildFineGroundTile(terrain, terrain, density, area, ti, tj);
        expect(geometry.getAttribute('position').count).toBe(40 * 40 * 6);
        expect(worstDeviation(geometry, (x, z) => fineMeshHeightAt(terrain, area, x, z))).toBeLessThan(0.01);
        const normal = geometry.getAttribute('normal');
        for (let v = 0; v < normal.count; v += 3) expect(normal.getY(v)).toBeGreaterThan(0);
        expect(geometry.getAttribute('profileColor').count).toBe(geometry.getAttribute('position').count);
        expect(geometry.getAttribute('unbuildable').count).toBe(geometry.getAttribute('position').count);
        geometry.dispose();
      }
    }
  });

  it('gemeinsame Kanten benachbarter Fein-Kacheln haben dieselben Höhen', () => {
    const left = buildFineGroundTile(terrain, terrain, density, area, area.ti0, area.tj0 + 1);
    const right = buildFineGroundTile(terrain, terrain, density, area, area.ti0 + 1, area.tj0 + 1);
    const edgeX = area.x0 + GROUND_TILE_SIZE;
    const heightsOn = (geometry: THREE.BufferGeometry): Map<number, number> => {
      const position = geometry.getAttribute('position');
      const out = new Map<number, number>();
      for (let v = 0; v < position.count; v++) if (position.getX(v) === edgeX) out.set(position.getZ(v), position.getY(v));
      return out;
    };
    const a = heightsOn(left);
    const b = heightsOn(right);
    expect(a.size).toBe(41);
    for (const [z, y] of a) expect(b.get(z)).toBe(y);
  });

  it('am Bereichsrand: Farbe gleich der Grobkachel (Rampengewicht 1, keine Farbkante)', () => {
    // Eckkachel des Bereichs gegen die zugehörige Grobkachel: Dreiecke direkt am Außenrand haben w ≈ 1 am Schwerpunkt.
    const fine = buildFineGroundTile(terrain, terrain, density, area, area.ti0, area.tj0);
    const coarse = buildGroundTile(terrain, terrain, density, area.ti0 * 20, area.tj0 * 20, 20, 20);
    const fineColor = fine.getAttribute('color');
    const coarseColor = coarse.getAttribute('color');
    // Erstes Fein-Dreieck (Zelle 0,0, Dreieck 0) liegt im ersten Grob-Dreieck (Zelle 0,0, Dreieck 0).
    const w = fineRampWeight(area, area.x0 + (FINE_STEP * 2) / 3, area.z0 + FINE_STEP / 3);
    expect(w).toBeGreaterThan(0.99);
    for (let c = 0; c < 3; c++) expect(Math.abs(fineColor.getComponent(0, c) - coarseColor.getComponent(0, c))).toBeLessThan(0.01);
  });

  it('Rechenzeit einer Fein-Kachel (Node) wird gemessen', () => {
    const runs = 5;
    // Uhr nur in dieser Testdatei (Messung, keine Spiellogik).
    const start = performance.now();
    for (let k = 0; k < runs; k++) buildFineGroundTile(terrain, terrain, density, area, area.ti0 + (k % 3), area.tj0 + 1).dispose();
    const fineMs = (performance.now() - start) / runs;
    const startCoarse = performance.now();
    for (let k = 0; k < runs; k++) buildGroundTile(terrain, terrain, density, (area.ti0 + (k % 3)) * 20, (area.tj0 + 1) * 20, 20, 20).dispose();
    const coarseMs = (performance.now() - startCoarse) / runs;
    console.log(`Fein-Kachel (40 × 40 Zellen, 3200 Dreiecke): ${fineMs.toFixed(1)} ms; Grobkachel (20 × 20): ${coarseMs.toFixed(1)} ms`);
    expect(fineMs).toBeLessThan(1000);
  });
});

describe('TileGrid: Fein-Gelände um den Fahrer', () => {
  const make = (enabled = true) => {
    const scene = new THREE.Scene();
    const flag = { enabled };
    const grid = new TileGrid(scene, terrain, density, new THREE.MeshBasicMaterial(), { fineEnabled: () => flag.enabled });
    const coarseCount = scene.children.length;
    const fineMeshes = () => scene.children.filter((child) => child.name === 'terrain-ground-fine');
    /** Grobkacheln, die nicht gezeichnet werden (durch Fein-Kacheln ersetzt): alle minus die der sichtbaren Block- und Einzel-Meshes. */
    const totalTiles = scene.children.reduce((sum, child) => sum + (child.userData.tiles as number), 0);
    const hiddenCoarse = () =>
      totalTiles - scene.children.filter((child) => child.name === 'terrain-ground' && child.visible).reduce((sum, child) => sum + (child.userData.tiles as number), 0);
    return { scene, grid, flag, coarseCount, fineMeshes, hiddenCoarse };
  };

  it('ohne Fokus nichts Feines; groundHeightAt = meshHeightAt', () => {
    const { grid, fineMeshes } = make();
    expect(grid.fineReady()).toBe(false);
    expect(fineMeshes()).toHaveLength(0);
    expect(grid.update()).toBe(false);
    expect(grid.groundHeightAt(12.3, 45.6)).toBe(meshHeightAt(terrain, 12.3, 45.6));
  });

  it('höchstens eine Kachel je update; Umschalten erst nach der neunten, dann Zeichnung und Höhe gemeinsam', () => {
    const { grid, fineMeshes, hiddenCoarse } = make();
    grid.setFocus(100, 300);
    const area = fineFocusTiles(terrain, 100, 300);
    // Ein Punkt im Inneren (w = 0), an dem 10-m- und 20-m-Fläche sich unterscheiden.
    let px = 100;
    let pz = 300;
    for (let k = 0; k < 200; k++) {
      const x = area.x0 + 400 + frac(k, 0.618) * 400;
      const z = area.z0 + 400 + frac(k, 0.754) * 400;
      if (Math.abs(meshAt(terrain, FINE_STEP, x, z) - meshHeightAt(terrain, x, z)) > 0.05) {
        px = x;
        pz = z;
        break;
      }
    }
    for (let k = 1; k <= 8; k++) {
      expect(grid.update()).toBe(true);
      expect(grid.fineReady()).toBe(false);
      expect(fineMeshes()).toHaveLength(0);
      expect(hiddenCoarse()).toBe(0);
      expect(grid.groundHeightAt(px, pz)).toBe(meshHeightAt(terrain, px, pz));
    }
    expect(grid.update()).toBe(true);
    expect(grid.fineReady()).toBe(true);
    expect(fineMeshes()).toHaveLength(9);
    expect(hiddenCoarse()).toBe(9);
    expect(grid.groundHeightAt(px, pz)).toBe(fineMeshHeightAt(terrain, area, px, pz));
    expect(grid.groundHeightAt(px, pz)).not.toBe(meshHeightAt(terrain, px, pz));
    expect(grid.update()).toBe(false);
  });

  it('gleiche Kachel: kein Neuaufbau; Kachelwechsel: alter Bereich bleibt bis zum Umschalten stehen', () => {
    const { grid, fineMeshes, hiddenCoarse } = make();
    grid.setFocus(100, 300);
    while (grid.update());
    const before = fineMeshes();
    grid.setFocus(150, 320); // dieselbe Kachel
    expect(grid.update()).toBe(false);
    expect(fineMeshes()).toEqual(before);
    grid.setFocus(100 + GROUND_TILE_SIZE, 300);
    expect(grid.fineReady()).toBe(false);
    for (let k = 0; k < 8; k++) {
      grid.update();
      expect(fineMeshes()).toEqual(before);
    }
    grid.update();
    expect(grid.fineReady()).toBe(true);
    const after = fineMeshes();
    expect(after).toHaveLength(9);
    expect(after.some((mesh) => before.includes(mesh))).toBe(false);
    expect(hiddenCoarse()).toBe(9);
  });

  it('zurück in den gezeigten Bereich bricht den offenen Aufbau ab', () => {
    const { grid } = make();
    grid.setFocus(100, 300);
    while (grid.update());
    grid.setFocus(100 + GROUND_TILE_SIZE, 300);
    grid.update();
    grid.setFocus(100, 300);
    expect(grid.fineReady()).toBe(true);
    expect(grid.update()).toBe(false);
  });

  it('clearFocus und dispose stellen die Szene wieder her', () => {
    const { scene, grid, coarseCount, hiddenCoarse, fineMeshes } = make();
    grid.setFocus(100, 300);
    while (grid.update());
    expect(fineMeshes()).toHaveLength(9);
    grid.clearFocus();
    expect(scene.children.length).toBe(coarseCount);
    expect(hiddenCoarse()).toBe(0);
    expect(grid.fineReady()).toBe(false);
    grid.setFocus(100, 300);
    while (grid.update());
    grid.dispose();
    expect(scene.children.length).toBe(0);
  });

  it('niedrige Qualität: setFocus wirkt nicht und räumt Feines ab', () => {
    expect(fineTerrainAllowed('low')).toBe(false);
    expect(fineTerrainAllowed('medium')).toBe(true);
    expect(fineTerrainAllowed('high')).toBe(true);
    const off = make(false);
    off.grid.setFocus(100, 300);
    expect(off.grid.update()).toBe(false);
    expect(off.fineMeshes()).toHaveLength(0);
    const on = make(true);
    on.grid.setFocus(100, 300);
    while (on.grid.update());
    on.flag.enabled = false;
    on.grid.setFocus(100, 300);
    expect(on.fineMeshes()).toHaveLength(0);
    expect(on.hiddenCoarse()).toBe(0);
  });

  it('Terraforming im Bereich tauscht die Geometrie der berührten Fein-Kachel sofort, offene Kacheln kommen zurück in die Warteschlange', () => {
    const { grid, fineMeshes } = make();
    grid.setFocus(100, 300);
    while (grid.update());
    const meshes = fineMeshes() as THREE.Mesh[];
    const geometries = meshes.map((mesh) => mesh.geometry);
    grid.rebuild([{ x0: 100, z0: 300, x1: 110, z1: 310 }]);
    const changed = meshes.filter((mesh, i) => mesh.geometry !== geometries[i]).length;
    expect(changed).toBeGreaterThanOrEqual(1);
    expect(changed).toBeLessThanOrEqual(4);
    // Im Aufbau: eine schon gebaute Kachel wird verworfen und neu eingereiht (eine Runde mehr bis zum Umschalten).
    grid.setFocus(100 + GROUND_TILE_SIZE, 300);
    grid.update(); // baut die mittlere Kachel (die mit (500, 300))
    grid.rebuild([{ x0: 500, z0: 300, x1: 510, z1: 310 }]);
    let rounds = 0;
    while (grid.update()) rounds += 1;
    expect(rounds).toBe(9);
    expect(grid.fineReady()).toBe(true);
  });
});
