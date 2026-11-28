import { describe, expect, it } from 'vitest';
import { generateTerrain } from './index';
import { MountainTerrain } from './generate';
import { meshHeightAt } from './mesh-grid';
import { testMountain } from '../testing/mountain';

const SAMPLES: readonly [number, number][] = [
  [0, 1500],
  [-800, 400],
  [600, -300],
  [-1200, -1200],
  [1500, -1800],
  [37, -913],
];

describe('generateTerrain', () => {
  const terrain = testMountain(12345);

  it('liefert bei gleichem Seed identische Höhen', () => {
    const again = generateTerrain(12345);
    for (const [x, z] of SAMPLES) expect(again.heightAt(x, z)).toBe(terrain.heightAt(x, z));
    expect(again.treeLine).toBe(terrain.treeLine);
    expect(again.arrival).toEqual(terrain.arrival);
  });

  it('liefert bei anderem Seed andere Höhen', () => {
    const other = testMountain(999);
    const differences = SAMPLES.filter(([x, z]) => Math.abs(other.heightAt(x, z) - terrain.heightAt(x, z)) > 1);
    expect(differences.length).toBeGreaterThanOrEqual(3);
  });

  it('hat Kartengröße 6000 m × 4000 m und Alpen-Höhen', () => {
    expect(terrain.width).toBe(6000);
    expect(terrain.depth).toBe(4000);
    for (const seed of [1, 2, 3, 42]) {
      const t = testMountain(seed);
      expect(t.minHeight).toBeGreaterThan(950);
      expect(t.minHeight).toBeLessThan(1100);
      expect(t.maxHeight).toBeGreaterThan(2500);
      expect(t.maxHeight).toBeLessThan(3400);
      expect(t.treeLine).toBeGreaterThanOrEqual(1630);
      expect(t.treeLine).toBeLessThanOrEqual(1770);
    }
  });

  it('hat den Talboden vorne (+z) niedriger als hinten (-z)', () => {
    let front = 0;
    let back = 0;
    for (let x = -1900; x <= 1900; x += 100) {
      front += terrain.heightAt(x, 1600);
      back += terrain.heightAt(x, -1700);
    }
    expect(back / 39).toBeGreaterThan(front / 39 + 800);
  });

  it('hat einen flachen Talboden im vorderen Viertel', () => {
    for (let x = -1900; x <= 1900; x += 100) {
      for (let z = 1300; z <= 1950; z += 50) {
        expect(terrain.slopeAt(x, z)).toBeLessThan(0.12);
        expect(terrain.zoneAt(x, z)).toBe('valley');
      }
    }
  });

  it('ordnet die Zonen passend zur Höhe zu', () => {
    let lowestAlpine = Infinity;
    for (let z = -1990; z <= 1990; z += 40) {
      for (let x = -1990; x <= 1990; x += 40) {
        const h = terrain.heightAt(x, z);
        const zone = terrain.zoneAt(x, z);
        if (zone === 'forest') expect(h).toBeLessThan(terrain.treeLine);
        if (zone === 'meadow') expect(h).toBeGreaterThanOrEqual(terrain.treeLine);
        if (zone === 'valley') expect(h).toBeLessThan(terrain.minHeight + 120);
        if (zone === 'highAlpine') {
          // Hochalpin ist entweder oben oder sehr steil (Fels).
          if (h < terrain.treeLine) expect(terrain.slopeAt(x, z)).toBeGreaterThanOrEqual(1);
          else lowestAlpine = Math.min(lowestAlpine, h);
        }
      }
    }
    expect(lowestAlpine).toBeGreaterThanOrEqual(terrain.treeLine);
  });

  it('hat am höchsten Punkt Hochalpin und im Tal die Talzone', () => {
    let best = { x: 0, z: 0, h: -Infinity };
    for (let z = -2000; z <= 2000; z += 20) {
      for (let x = -2000; x <= 2000; x += 20) {
        const h = terrain.heightAt(x, z);
        if (h > best.h) best = { x, z, h };
      }
    }
    expect(terrain.zoneAt(best.x, best.z)).toBe('highAlpine');
    expect(best.z).toBeLessThan(0);
  });

  it('legt den Ankunftsort bebaubar ins Tal nahe der Kartenmitte', () => {
    for (const seed of [1, 2, 3, 42, 12345]) {
      const t = testMountain(seed);
      const { x, z } = t.arrival;
      expect(t.contains(x, z)).toBe(true);
      expect(t.isBuildable(x, z)).toBe(true);
      expect(t.zoneAt(x, z)).toBe('valley');
      expect(z).toBeGreaterThan(1000);
      expect(Math.abs(x)).toBeLessThan(400);
    }
  });

  it('hat Gelände in allen drei Gefälleklassen', () => {
    for (const seed of [1, 2, 3, 42, 12345]) {
      const t = testMountain(seed);
      let blue = 0;
      let red = 0;
      let black = 0;
      let total = 0;
      for (let z = -1995; z <= 1000; z += 10) {
        for (let x = -1995; x <= 1995; x += 10) {
          const s = t.slopeAt(x, z);
          total++;
          if (s >= 0.15 && s < 0.25) blue++;
          else if (s >= 0.25 && s <= 0.4) red++;
          else if (s > 0.4 && s <= 0.9) black++;
        }
      }
      // Jeweils mindestens 5 % der Berghälfte, damit man alle Pistenfarben bauen kann.
      expect(blue / total).toBeGreaterThan(0.05);
      expect(red / total).toBeGreaterThan(0.1);
      expect(black / total).toBeGreaterThan(0.1);
    }
  });

  it('klemmt Abfragen außerhalb der Karte auf den Rand', () => {
    expect(terrain.heightAt(5000, 0)).toBe(terrain.heightAt(3000, 0));
    expect(terrain.heightAt(-9000, -9000)).toBe(terrain.heightAt(-3000, -2000));
    expect(terrain.heightAt(100, 2500)).toBe(terrain.heightAt(100, 2000));
    expect(Number.isFinite(terrain.slopeAt(4000, -3000))).toBe(true);
    expect(terrain.contains(3000, -2000)).toBe(true);
    expect(terrain.contains(2001, 0)).toBe(true);
    expect(terrain.contains(3001, 0)).toBe(false);
    expect(terrain.contains(0, 2001)).toBe(false);
    expect(terrain.isBuildable(3500, 0)).toBe(false);
  });

  it('lehnt zu steilen Fels als Bauplatz ab', () => {
    let steep = 0;
    for (let z = -1990; z <= 0; z += 20) {
      for (let x = -1990; x <= 1990; x += 20) {
        if (terrain.slopeAt(x, z) > 0.9) {
          steep++;
          expect(terrain.isBuildable(x, z)).toBe(false);
        }
      }
    }
    expect(steep).toBeGreaterThan(0);
  });

  it('interpoliert stetig zwischen Rasterpunkten', () => {
    const a = terrain.heightAt(123.4, -456.7);
    const b = terrain.heightAt(123.5, -456.7);
    expect(Math.abs(a - b)).toBeLessThan(0.5);
  });

  it('passt das Darstellungs-Mesh auf wenige Meter zu heightAt', () => {
    // Auf bebaubarem Gelände höchstens 5 m; an den Felswänden ganz oben (unbebaubar, Gefälle um 2) bis 8 m.
    let max = 0;
    let maxBuildable = 0;
    let sum = 0;
    let count = 0;
    for (let z = -1997; z <= 1997; z += 7.3) {
      for (let x = -1997; x <= 1997; x += 7.3) {
        const d = Math.abs(meshHeightAt(terrain, x, z) - terrain.heightAt(x, z));
        max = Math.max(max, d);
        if (terrain.isBuildable(x, z)) maxBuildable = Math.max(maxBuildable, d);
        sum += d;
        count++;
      }
    }
    expect(sum / count).toBeLessThan(0.5);
    expect(maxBuildable).toBeLessThan(5);
    expect(max).toBeLessThan(8);
  });

  it('erzeugt den Berg schnell genug', () => {
    // Rechenzeit (CPU) statt Uhrzeit, damit parallel laufende Tests das Ergebnis nicht verfälschen. Das Raster ist seit der
    // Kartenerweiterung 601 × 401 Punkte; unbelastet dauert die Erzeugung rund 0,6 s, im Browser etwa so lange.
    type Usage = { user: number; system: number };
    const proc = (globalThis as { process?: { cpuUsage(previous?: Usage): Usage } }).process;
    const wall = performance.now();
    const before = proc?.cpuUsage();
    const t = generateTerrain(777);
    const used = proc?.cpuUsage(before);
    const ms = used ? (used.user + used.system) / 1000 : performance.now() - wall;
    expect(t).toBeInstanceOf(MountainTerrain);
    // Nur grober Schutz vor einer Verzögerung um Größenordnungen (unbelastet ~0,6 s); die Grenze hängt von der Maschine ab, daher großzügig.
    expect(ms).toBeLessThan(10_000);
  });

  it('erlaubt Methoden als einzelne Funktionen', () => {
    const { heightAt, zoneAt } = terrain;
    expect(heightAt(0, 0)).toBe(terrain.heightAt(0, 0));
    expect(zoneAt(0, 1500)).toBe('valley');
  });
});
