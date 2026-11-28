// Kartenerweiterung: Der Berg setzt sich links und rechts der Grundkarte fort, mit Gipfeln, Felsstreifen,
// Steigungsgrenze und deterministisch.
import { describe, expect, it } from 'vitest';
import { testMountain } from '../testing/mountain';
import { generateMountain, GRID_NX, GRID_NZ, MAP_DEPTH, MAP_WIDTH, MAX_BUILD_SLOPE, ROCK_BAND_Z } from './generate';

describe('Karte 6.000 m × 4.000 m', () => {
  const terrain = testMountain(4242);

  it('Maße und Raster', () => {
    expect(terrain.width).toBe(MAP_WIDTH);
    expect(terrain.depth).toBe(MAP_DEPTH);
    expect(MAP_WIDTH).toBe(6000);
    expect(MAP_DEPTH).toBe(4000);
    expect(GRID_NX).toBe(601);
    expect(GRID_NZ).toBe(401);
    expect(terrain.heights.length).toBe(601 * 401);
    expect(terrain.slopes.length).toBe(601 * 401);
    expect(terrain.contains(3000, 2000)).toBe(true);
    expect(terrain.contains(-3000, -2000)).toBe(true);
    expect(terrain.contains(3000.5, 0)).toBe(false);
    expect(terrain.contains(0, -2000.5)).toBe(false);
  });

  it('die Erweiterungen sind Berg: vorne Tal, hinten hoch, überall endlich', () => {
    for (const side of [-1, 1]) {
      let front = 0;
      let back = 0;
      let n = 0;
      for (let x = 2050; x <= 2950; x += 100, n++) {
        front += terrain.heightAt(side * x, 1700);
        back += terrain.heightAt(side * x, -1800);
      }
      expect(back / n).toBeGreaterThan(front / n + 600);
    }
    for (let z = -2000; z <= 2000; z += 100) {
      for (let x = -3000; x <= 3000; x += 100) expect(Number.isFinite(terrain.heightAt(x, z))).toBe(true);
    }
  });

  it('kein Sprung an der Grenze zur Grundkarte (x = ±2000)', () => {
    for (const side of [-1, 1]) {
      for (let z = -1700; z <= 1900; z += 50) {
        const inner = terrain.heightAt(side * 1990, z);
        const outer = terrain.heightAt(side * 2010, z);
        // 20 m Abstand: höchstens das Gefälle der Steigungsgrenze, nicht mehr
        expect(Math.abs(inner - outer)).toBeLessThan(20 * 1.4);
      }
    }
  });

  it('der Talboden vorne ist auch in den Erweiterungen flach', () => {
    for (const side of [-1, 1]) {
      for (let x = 2100; x <= 2900; x += 100) {
        for (let z = 1500; z <= 1950; z += 50) expect(terrain.slopeAt(side * x, z)).toBeLessThan(0.15);
      }
    }
  });

  it('gleicher Seed ergibt in den Erweiterungen dieselben Höhen, anderer Seed andere', () => {
    const again = generateMountain(4242);
    const other = testMountain(999);
    let differences = 0;
    for (let z = -1900; z <= 1900; z += 200) {
      for (const x of [-2900, -2500, -2100, 2100, 2500, 2900]) {
        expect(again.heightAt(x, z)).toBe(terrain.heightAt(x, z));
        if (Math.abs(other.heightAt(x, z) - terrain.heightAt(x, z)) > 1) differences++;
      }
    }
    expect(differences).toBeGreaterThan(30);
  });

  it('Felsstreifen und Steigungsgrenze gelten über die ganze Breite (mehrere Seeds)', () => {
    for (const seed of [1, 42]) {
      const t = testMountain(seed);
      let rockInBand = 0;
      for (let z = -2000; z <= 2000; z += 20) {
        for (let x = -3000; x <= 3000; x += 20) {
          if (z < ROCK_BAND_Z) {
            if (t.zoneAt(x, z) === 'highAlpine') rockInBand++;
          } else if (z >= ROCK_BAND_Z + 20) {
            // darunter: Fels gibt es nicht, und überall lässt sich bauen (höchstens 90 % Gefälle)
            expect(t.zoneAt(x, z)).not.toBe('highAlpine');
            expect(t.slopeAt(x, z)).toBeLessThanOrEqual(MAX_BUILD_SLOPE);
          }
        }
      }
      // Die Gipfel stehen auch in den Erweiterungen am oberen Rand: dort gibt es Fels im Streifen.
      let rockInWings = 0;
      for (let z = -2000; z < ROCK_BAND_Z; z += 20) {
        for (const x of [...Array.from({ length: 50 }, (_, i) => -3000 + i * 20), ...Array.from({ length: 50 }, (_, i) => 2020 + i * 20)]) {
          if (t.zoneAt(x, z) === 'highAlpine') rockInWings++;
        }
      }
      expect(rockInBand).toBeGreaterThan(0);
      expect(rockInWings).toBeGreaterThan(0);
    }
  });

  it('die Erweiterungen haben alle drei Gefälleklassen (mehrere Seeds)', () => {
    for (const seed of [1, 2, 3, 42, 12345]) {
      const t = testMountain(seed);
      for (const side of [-1, 1]) {
        let blue = 0;
        let red = 0;
        let black = 0;
        let total = 0;
        for (let z = ROCK_BAND_Z + 20; z <= 1000; z += 10) {
          for (let x = 2010; x <= 2990; x += 10) {
            const s = t.slopeAt(side * x, z);
            total++;
            if (s >= 0.15 && s < 0.25) blue++;
            else if (s >= 0.25 && s <= 0.4) red++;
            else if (s > 0.4 && s <= 0.9) black++;
          }
        }
        expect(blue / total).toBeGreaterThan(0.03);
        expect(red / total).toBeGreaterThan(0.1);
        expect(black / total).toBeGreaterThan(0.08);
      }
    }
  });

  it('Terraforming-Schlüssel in der Erweiterung wirken dort (Raster 601 × 401)', () => {
    // Zelle (0, 200) = x −3000, z 0; Zelle (600, 0) = x 3000, z −2000
    const t = terrain.withDeltas({ '0,200': 10, '600,0': -5, '100,200': 7 }, 1);
    expect(t.heightAt(-3000, 0) - t.baseHeightAt(-3000, 0)).toBeCloseTo(10, 6);
    expect(t.heightAt(3000, -2000) - t.baseHeightAt(3000, -2000)).toBeCloseTo(-5, 6);
    // Zelle 100 liegt bei x = −2000, der Grenze der Grundkarte
    expect(t.heightAt(-2000, 0) - t.baseHeightAt(-2000, 0)).toBeCloseTo(7, 6);
    expect(t.heightAt(0, 0)).toBe(terrain.heightAt(0, 0));
  });
});
