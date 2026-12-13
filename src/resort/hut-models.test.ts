import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { HUT_TYPES, hutClearingRadius, hutMaxLevel } from '../core/huts';
import type { Hut, HutType } from '../core/state';
import { HUT_SCALE, LODGE_WIDTHS, createHutResources, createHutVisual } from './hut-render';

function bounds(geometries: readonly THREE.BufferGeometry[]): THREE.Box3 {
  const box = new THREE.Box3();
  for (const geometry of geometries) {
    geometry.computeBoundingBox();
    if (geometry.boundingBox) box.union(geometry.boundingBox);
  }
  return box;
}

/** Alle Kombinationen aus Typ und Ausbaustufe. */
const MODELS: { type: HutType; level: number }[] = HUT_TYPES.flatMap((type) => Array.from({ length: hutMaxLevel(type) }, (_, i) => ({ type, level: i + 1 })));

describe('Hütten-Modelle (ein festes Modell je Typ und Stufe)', () => {
  const resources = createHutResources();

  it('Berghütte in drei Stufen, Gipfelrestaurant in einer', () => {
    expect(MODELS.map((m) => `${m.type}:${m.level}`)).toEqual(['lodge:1', 'lodge:2', 'lodge:3', 'summit:1']);
    expect(LODGE_WIDTHS).toHaveLength(hutMaxLevel('lodge'));
  });

  it('jedes Modell hat feste und leuchtende Teile mit gültigen Scheitelpunkten und Farben', () => {
    for (const { type, level } of MODELS) {
      const parts = resources.partsFor(type, level);
      expect(parts.length, type).toBe(2);
      for (const part of parts) {
        const position = part.geometry.getAttribute('position');
        expect(position.count, type).toBeGreaterThan(0);
        expect(part.geometry.getAttribute('color').count, type).toBe(position.count);
        for (const value of position.array) expect(Number.isFinite(value), type).toBe(true);
      }
    }
  });

  it('die Modelle unterscheiden sich, wachsen mit der Stufe und werden je Typ und Stufe nur einmal gebaut', () => {
    const count = (type: HutType, level: number): number => resources.partsFor(type, level)[0]?.geometry.getAttribute('position').count ?? 0;
    const counts = MODELS.map((m) => count(m.type, m.level));
    expect(new Set(counts).size).toBe(MODELS.length);
    expect(count('lodge', 2)).toBeGreaterThan(count('lodge', 1));
    expect(count('lodge', 3)).toBeGreaterThan(count('lodge', 2));
    expect(resources.partsFor('summit', 1)).toBe(resources.partsFor('summit', 1));
    expect(resources.partsFor('lodge', 2)).toBe(resources.partsFor('lodge', 2));
    // Ohne Stufe gilt Stufe 1; ungültige Stufen werden begrenzt (Gipfelrestaurant hat nur eine).
    expect(resources.partsFor('lodge')).toBe(resources.partsFor('lodge', 1));
    expect(resources.partsFor('summit', 3)).toBe(resources.partsFor('summit', 1));
    expect(resources.partsFor('lodge', 9)).toBe(resources.partsFor('lodge', 3));
  });

  it('Maße: Berghütte wird je Stufe breiter (Tiefe gleich), Grundfläche innerhalb der baumfreien Fläche, Front nach +z', () => {
    const sizes = new Map<string, THREE.Vector3>();
    for (const { type, level } of MODELS) {
      const box = bounds(resources.partsFor(type, level).map((p) => p.geometry));
      const size = box.getSize(new THREE.Vector3());
      sizes.set(`${type}:${level}`, size);
      // Oberhalb des Geländes: mindestens 3 m, höchstens 16 m (Skala 1,0); Sockel reicht unter den Boden.
      expect(box.max.y, `${type}:${level}`).toBeGreaterThan(3);
      expect(box.max.y, `${type}:${level}`).toBeLessThan(16);
      expect(box.min.y, `${type}:${level}`).toBeLessThan(0);
      // Grundfläche: der baumfreie Radius deckt die weiteste Ecke ab und lässt höchstens rund 5 m Kronenrand (Reichweite + ca. 3 m).
      const reach = Math.max(Math.hypot(box.min.x, box.min.z), Math.hypot(box.max.x, box.min.z), Math.hypot(box.min.x, box.max.z), Math.hypot(box.max.x, box.max.z));
      const ratio = hutClearingRadius(type, level) / (reach * HUT_SCALE);
      expect(ratio, `${type}:${level}`).toBeGreaterThanOrEqual(1);
      expect(hutClearingRadius(type, level) - reach * HUT_SCALE, `${type}:${level}`).toBeLessThanOrEqual(5);
      // Terrasse oder Veranda ragen nach vorn (+z) mehr als nach hinten.
      expect(box.max.z, `${type}:${level}`).toBeGreaterThan(Math.abs(box.min.z));
    }
    const width = (level: number): number => sizes.get(`lodge:${level}`)?.x ?? 0;
    const depth = (level: number): number => sizes.get(`lodge:${level}`)?.z ?? 0;
    expect(width(2)).toBeGreaterThan(width(1) + 3);
    expect(width(3)).toBeGreaterThan(width(2) + 3);
    expect(depth(3)).toBeCloseTo(depth(1), 5);
  });

  it('Visual je Typ und Stufe: Gruppe mit zwei Netzen, vergrößert und gedreht, merkt die Stufe', () => {
    const terrain = { heightAt: () => 10 } as unknown as Parameters<typeof createHutVisual>[1];
    for (const { type, level } of MODELS) {
      const hut: Hut = { id: 'hut-1', type, level, position: { x: 5, z: 6 }, rotation: 1, builtAt: 0 };
      const visual = createHutVisual(hut, terrain, resources);
      expect(visual.group.children).toHaveLength(2);
      expect(visual.group.scale.x).toBe(HUT_SCALE);
      expect(visual.group.rotation.y).toBe(1);
      expect(visual.group.position.y).toBe(10);
      expect(visual.level).toBe(level);
    }
  });
});
