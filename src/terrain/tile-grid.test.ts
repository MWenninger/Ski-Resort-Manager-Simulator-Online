// Kachelwechsel nach Terraforming: nur berührte Kacheln werden neu gebaut, die Szene behält dieselben Meshes.
// Läuft mit einer echten `THREE.Scene` ohne Renderer (kein DOM nötig).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BACKDROP_STEP, touchesMapEdge } from './backdrop';
import { generateMountain } from './generate';
import { SUPER_TILES, TILE_CELLS, TileGrid } from './ground-render';
import { MESH_STEP } from './mesh-grid';

describe('TileGrid: Kachelwechsel', () => {
  const terrain = generateMountain(7);
  const make = () => {
    const scene = new THREE.Scene();
    const grid = new TileGrid(scene, terrain, () => 0, new THREE.MeshBasicMaterial());
    return { scene, grid };
  };
  const tileSize = TILE_CELLS * MESH_STEP;

  it('zeichnet 2 × 2 Kacheln als ein Block-Mesh: so viele Meshes wie Blöcke, zusammen alle Kacheln', () => {
    const { scene } = make();
    const tilesX = Math.ceil(terrain.width / MESH_STEP / TILE_CELLS);
    const tilesZ = Math.ceil(terrain.depth / MESH_STEP / TILE_CELLS);
    expect(scene.children.length).toBe(Math.ceil(tilesX / SUPER_TILES) * Math.ceil(tilesZ / SUPER_TILES));
    expect(scene.children.reduce((sum, child) => sum + (child.userData.tiles as number), 0)).toBe(tilesX * tilesZ);
    // Zeichenaufrufe des Bodens ohne Fein-Bereich höchstens je ein Aufruf je Block (statt je Kachel).
    expect(scene.children.length).toBeLessThanOrEqual((tilesX * tilesZ) / (SUPER_TILES * SUPER_TILES) + tilesX + tilesZ);
  });

  it('ein kleiner Bereich in der Kartenmitte baut nur wenige Kacheln neu (die Geometrie wechselt, das Mesh bleibt)', () => {
    const { scene, grid } = make();
    const before = scene.children.map((child) => (child as THREE.Mesh).geometry);
    const meshes = [...scene.children];
    const region = { x0: 0, z0: 0, x1: 30, z1: 30 };
    const touched = grid.tilesTouching([region]);
    expect(touched.size).toBeGreaterThanOrEqual(1);
    expect(touched.size).toBeLessThanOrEqual(4);
    grid.rebuild([region]);
    expect(scene.children).toEqual(meshes);
    // Neu gebaut werden nur die Blöcke der berührten Kacheln (höchstens so viele wie Kacheln).
    const changed = scene.children.filter((child, i) => (child as THREE.Mesh).geometry !== before[i]).length;
    expect(changed).toBeGreaterThanOrEqual(1);
    expect(changed).toBeLessThanOrEqual(touched.size);
  });

  it('ein Bereich über die ganze Karte baut jede Kachel neu', () => {
    const { scene, grid } = make();
    const before = scene.children.map((child) => (child as THREE.Mesh).geometry);
    grid.rebuild([{ x0: -terrain.width, z0: -terrain.depth, x1: terrain.width, z1: terrain.depth }]);
    expect(scene.children.every((child, i) => (child as THREE.Mesh).geometry !== before[i])).toBe(true);
  });

  it('ein Bereich an einer Kachelgrenze zieht die Nachbarkachel mit (eine Zelle Rand)', () => {
    const { grid } = make();
    const edge = -terrain.width / 2 + tileSize;
    expect(grid.tilesTouching([{ x0: edge - 1, z0: tileSize / 2 - terrain.depth / 2, x1: edge - 1, z1: tileSize / 2 - terrain.depth / 2 }]).size).toBe(2);
  });

  it('dispose entfernt alle Kacheln aus der Szene', () => {
    const { scene, grid } = make();
    grid.dispose();
    expect(scene.children.length).toBe(0);
  });
});

describe('Kulisse: Neuaufbau bei Änderungen am Kartenrand', () => {
  const terrain = generateMountain(7);
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;

  it('Änderungen in der Kartenmitte lassen die Kulisse stehen', () => {
    expect(touchesMapEdge(terrain, [{ x0: -50, z0: -50, x1: 50, z1: 50 }])).toBe(false);
  });

  it('Änderungen am Rand (bis eine Kantenlänge davor) bauen sie neu', () => {
    expect(touchesMapEdge(terrain, [{ x0: halfX - 10, z0: 0, x1: halfX, z1: 10 }])).toBe(true);
    expect(touchesMapEdge(terrain, [{ x0: -halfX, z0: 0, x1: -halfX + 10, z1: 10 }])).toBe(true);
    expect(touchesMapEdge(terrain, [{ x0: 0, z0: halfZ - BACKDROP_STEP, x1: 10, z1: halfZ - BACKDROP_STEP + 1 }])).toBe(true);
    expect(touchesMapEdge(terrain, [{ x0: 0, z0: -halfZ + BACKDROP_STEP, x1: 10, z1: 10 }])).toBe(true);
  });

  it('ein Bereich über mehrere: ein Treffer genügt', () => {
    expect(touchesMapEdge(terrain, [{ x0: 0, z0: 0, x1: 1, z1: 1 }, { x0: halfX - 1, z0: 0, x1: halfX, z1: 1 }])).toBe(true);
  });
});
