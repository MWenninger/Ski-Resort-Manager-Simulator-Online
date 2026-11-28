import { describe, expect, it } from 'vitest';
import { createFixtureTerrain } from '../core/testing/fixture';
import { intersectTerrain } from './ray';

const terrain = createFixtureTerrain();

function expectOnTerrain(hit: { x: number; y: number; z: number }): void {
  expect(hit.y).toBeCloseTo(terrain.heightAt(hit.x, hit.z), 6);
}

describe('Strahl-Schnitt mit dem Gelände', () => {
  it('trifft den Hang genau (Hang: Höhe = (200 - z) · 0,3)', () => {
    // Von (0, 300, 400) schräg nach vorn-unten auf den Hang bei z < 200.
    const origin = { x: 0, y: 300, z: 400 };
    const direction = { x: 0, y: -1, z: -1 };
    const hit = intersectTerrain(terrain, { origin, direction });
    expect(hit).not.toBeNull();
    if (!hit) return;
    // Analytisch: y = 300 - s, z = 400 - s, y = (200 - z) · 0,3 → 300 - s = (s - 200) · 0,3 → s = 360/1,3
    const s = 360 / 1.3;
    expect(hit.z).toBeCloseTo(400 - s, 4);
    expect(hit.y).toBeCloseTo(300 - s, 4);
    expectOnTerrain(hit);
  });

  it('trifft den flachen Talboden', () => {
    const hit = intersectTerrain(terrain, { origin: { x: 100, y: 500, z: 300 }, direction: { x: 0, y: -1, z: 0 } });
    expect(hit).toEqual({ x: 100, y: 0, z: 300 });
  });

  it('funktioniert mit nicht normierter Richtung und aus großer Höhe', () => {
    const hit = intersectTerrain(terrain, { origin: { x: -200, y: 1000, z: 100 }, direction: { x: 0, y: -2, z: -1 } });
    expect(hit).not.toBeNull();
    if (hit) expectOnTerrain(hit);
  });

  it('liefert null, wenn der Strahl nach oben oder am Gelände vorbei geht', () => {
    expect(intersectTerrain(terrain, { origin: { x: 0, y: 50, z: 0 }, direction: { x: 0, y: 1, z: -1 } })).toBeNull();
    // Waagerecht weit über dem Hang
    expect(intersectTerrain(terrain, { origin: { x: 0, y: 900, z: 400 }, direction: { x: 0, y: 0, z: -1 } })).toBeNull();
    // Abwärts, aber neben der Karte
    expect(intersectTerrain(terrain, { origin: { x: 2000, y: 300, z: 0 }, direction: { x: 0, y: -1, z: 0 } })).toBeNull();
  });

  it('liefert null, wenn der Ursprung schon unter dem Gelände liegt', () => {
    expect(intersectTerrain(terrain, { origin: { x: 0, y: 10, z: 0 }, direction: { x: 0, y: -1, z: 0 } })).toBeNull();
  });

  it('trifft den Hang auch von der Seite her kommend (Eintritt in die Karte)', () => {
    // Von außerhalb der Karte schräg hinein; der Treffer muss auf der Karte liegen.
    const hit = intersectTerrain(terrain, { origin: { x: 900, y: 200, z: 0 }, direction: { x: -1, y: -0.2, z: 0 } });
    expect(hit).not.toBeNull();
    if (!hit) return;
    expect(terrain.contains(hit.x, hit.z)).toBe(true);
    expectOnTerrain(hit);
  });
});
