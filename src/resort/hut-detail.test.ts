// Wächter G3: Terrassen-Kleinteile der Hütten stehen frei (nicht auf Tischen, Bänken, Sitzplätzen oder in der Türlücke), innerhalb von
// Veranda bzw. Terrasse, und sind im gebauten Modell enthalten (nahe Stufe).
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  HUT_DOOR_GAP,
  LODGE_DEPTH,
  LODGE_PORCH_CENTER_Z,
  LODGE_PORCH_DEPTH,
  SUMMIT_DECK_HEIGHT,
  SUMMIT_TERRACE_EXTRA_WIDTH,
  SUMMIT_WIDTH,
  lodgePorchWidth,
  terraceSeats,
} from '../core/building-dims';
import { LODGE_FLOOR_RISE } from '../core/building-dims';
import { LOUNGER_LENGTH, LOUNGER_WIDTH, UMBRELLA_RADIUS, lodgeDetails, summitDetails, tableZone, type TerraceDetails } from './hut-detail';
import { createHutResources } from './hut-render';

function checkFree(details: TerraceDetails, type: 'lodge' | 'summit', level: number): void {
  const zone = tableZone(type, level);
  for (const l of details.loungers) {
    // Liegestuhl neben der Tischreihe, nicht darauf.
    const x0 = l.x - LOUNGER_WIDTH / 2;
    const x1 = l.x + LOUNGER_WIDTH / 2;
    expect(x1 <= zone.span[0] || x0 >= zone.span[1], `${type} ${level}: Liegestuhl bei x=${l.x} frei von Tischen/Bänken`).toBe(true);
  }
  for (const u of details.umbrellas) {
    // Der Schirmstock (dünn) steht ebenfalls frei von den Tischen.
    expect(u.x <= zone.span[0] || u.x >= zone.span[1], `${type} ${level}: Schirmstock bei x=${u.x}`).toBe(true);
  }
  // Nichts steht in der Türlücke (Mitte, ±0,9 m).
  for (const item of [...details.loungers, ...details.umbrellas]) expect(Math.abs(item.x)).toBeGreaterThan(HUT_DOOR_GAP / 2 + LOUNGER_WIDTH);
}

describe('Terrassen-Kleinteile der Hütten', () => {
  it('Berghütte: Liegestühle und Schirme an den Verandaenden, innerhalb der Veranda, frei von Tischen, Bänken und Sitzplätzen', () => {
    for (const level of [1, 2, 3]) {
      const details = lodgeDetails(level);
      expect(details.loungers).toHaveLength(2);
      expect(details.umbrellas).toHaveLength(2);
      checkFree(details, 'lodge', level);
      const porchHalf = lodgePorchWidth(level) / 2;
      const z0 = LODGE_PORCH_CENTER_Z - LODGE_PORCH_DEPTH / 2;
      const z1 = LODGE_PORCH_CENTER_Z + LODGE_PORCH_DEPTH / 2;
      for (const l of details.loungers) {
        expect(Math.abs(l.x) + LOUNGER_WIDTH / 2).toBeLessThanOrEqual(porchHalf);
        expect(l.z - LOUNGER_LENGTH / 2).toBeGreaterThanOrEqual(z0);
        expect(l.z + LOUNGER_LENGTH / 2).toBeLessThanOrEqual(z1);
        expect(l.y).toBeGreaterThan(LODGE_FLOOR_RISE);
      }
      // Kein Sitzplatz der Terrasse liegt unter dem Liegestuhl.
      for (const seat of terraceSeats('lodge', level)) {
        for (const l of details.loungers) expect(Math.abs(seat.x - l.x) > LOUNGER_WIDTH / 2 + 0.2 || Math.abs(seat.z - l.z) > LOUNGER_LENGTH / 2).toBe(true);
      }
      // Der Skiständer steht neben dem Haus auf dem Boden, vor der Wand, außerhalb der Veranda (links, der Fahnenmast steht rechts).
      expect(details.rack.x + details.rack.length / 2).toBeLessThan(-porchHalf);
      expect(details.rack.z).toBeGreaterThan(LODGE_DEPTH / 2 - 1);
      expect(details.rack.pairs.length).toBeGreaterThanOrEqual(5);
      // Schirmdach bleibt unter dem Dach des Hauses (Traufe 5,6 m): Stock und Dach zusammen unter 3,8 m über der Veranda.
      for (const u of details.umbrellas) expect(u.y + 2.6).toBeLessThan(5.6);
    }
  });

  it('Gipfelrestaurant: Liegestühle auf der Terrasse jenseits der Loungetische, Skiständer vor dem Gebäude außerhalb der Platte', () => {
    const details = summitDetails();
    expect(details.loungers).toHaveLength(2);
    checkFree(details, 'summit', 1);
    const half = (SUMMIT_WIDTH + SUMMIT_TERRACE_EXTRA_WIDTH) / 2;
    for (const l of details.loungers) {
      expect(Math.abs(l.x) + LOUNGER_WIDTH / 2).toBeLessThan(half);
      expect(l.y).toBe(SUMMIT_DECK_HEIGHT);
    }
    expect(details.rack.x - details.rack.length / 2).toBeGreaterThan(half);
    for (const seat of terraceSeats('summit')) {
      for (const l of details.loungers) expect(Math.abs(seat.x - l.x) > LOUNGER_WIDTH / 2 + 0.2 || Math.abs(seat.z - l.z) > LOUNGER_LENGTH / 2).toBe(true);
    }
    expect(UMBRELLA_RADIUS).toBeLessThan(1.5);
  });

  it('die Teile stecken im gebauten Modell der nahen Stufe (Eckpunkte am Liegestuhl und am Ständer)', () => {
    const resources = createHutResources();
    for (const [type, level] of [['lodge', 1], ['lodge', 3], ['summit', 1]] as const) {
      const details = type === 'lodge' ? lodgeDetails(level) : summitDetails();
      const position = resources.partsFor(type, level)[0]!.geometry.getAttribute('position') as THREE.BufferAttribute;
      const near = (x: number, z: number, r: number): boolean => {
        for (let i = 0; i < position.count; i++) if (Math.abs(position.getX(i) - x) < r && Math.abs(position.getZ(i) - z) < r) return true;
        return false;
      };
      for (const l of details.loungers) expect(near(l.x, l.z, 0.35), `${type}${level}: Liegestuhl`).toBe(true);
      expect(near(details.rack.x, details.rack.z, 0.1), `${type}${level}: Skiständer`).toBe(true);
    }
    resources.dispose();
  });
});
