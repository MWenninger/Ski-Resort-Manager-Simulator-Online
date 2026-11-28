import { describe, expect, it } from 'vitest';
import { BACKDROP_RING, BACKDROP_STEP, backdropSource, createBackdropHeight } from './backdrop';
import { EDGE_FOG_FULL } from '../render/atmosphere-model';
import { generateMountain } from './generate';

describe('Kulisse um die Karte', () => {
  const terrain = generateMountain(7);
  const heightAt = createBackdropHeight(terrain, 7);
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;

  it('Raster passt: Karte und Ring sind ganze Vielfache der Kantenlänge', () => {
    expect(terrain.width % BACKDROP_STEP).toBe(0);
    expect(terrain.depth % BACKDROP_STEP).toBe(0);
    expect(BACKDROP_RING % BACKDROP_STEP).toBe(0);
  });

  it('Ring reicht über den vollständigen Randnebel hinaus', () => {
    expect(BACKDROP_RING).toBeGreaterThanOrEqual(EDGE_FOG_FULL + 200);
  });

  it('am Kartenrand gleich der Karte, auch innerhalb der Karte', () => {
    for (const [x, z] of [[halfX, 0], [-halfX, 300], [0, halfZ], [200, -halfZ], [halfX, halfZ], [10, 20]] as const) {
      expect(heightAt(x, z)).toBe(terrain.heightAt(x, z));
    }
  });

  it('außen endlich, nicht unter dem Talboden und ohne Sprung zum Nachbarpunkt', () => {
    for (let d = 1; d <= BACKDROP_RING; d += 97) {
      const h = heightAt(halfX + d, 123);
      expect(Number.isFinite(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(terrain.minHeight - 10);
      expect(Math.abs(heightAt(halfX + d + BACKDROP_STEP, 123) - h) / BACKDROP_STEP).toBeLessThan(1.5);
    }
  });

  it('Spiegelpunkt: innen der Punkt selbst, an Seiten und Gipfelrand gespiegelt, vor dem Talrand festgehalten', () => {
    expect(backdropSource(terrain, 120, -340)).toEqual({ x: 120, z: -340 });
    expect(backdropSource(terrain, halfX + 250, 100)).toEqual({ x: halfX - 250, z: 100 });
    expect(backdropSource(terrain, -halfX - 250, 100)).toEqual({ x: -halfX + 250, z: 100 });
    expect(backdropSource(terrain, 40, -halfZ - 300)).toEqual({ x: 40, z: -halfZ + 300 });
    expect(backdropSource(terrain, 40, halfZ + 300)).toEqual({ x: 40, z: halfZ });
    expect(backdropSource(terrain, -halfX - 100, -halfZ - 200)).toEqual({ x: -halfX + 100, z: -halfZ + 200 });
  });

  it('Gipfel am oberen Rand werden nicht als Prisma nach hinten verlängert', () => {
    // Höchster Punkt des oberen Randes: dahinter fällt die Kulisse ab wie die Karte davor (gespiegelt), statt die Randhöhe zu halten.
    let peakX = 0;
    for (let x = -halfX; x <= halfX; x += 20) if (terrain.heightAt(x, -halfZ) > terrain.heightAt(peakX, -halfZ)) peakX = x;
    const top = terrain.heightAt(peakX, -halfZ);
    const drop = top - terrain.baseHeightAt(peakX, -halfZ + 300);
    expect(drop).toBeGreaterThan(300);
    expect(heightAt(peakX, -halfZ - 300)).toBeLessThan(top - drop / 2);
  });

  it('ist deterministisch', () => {
    expect(createBackdropHeight(terrain, 7)(halfX + 900, -500)).toBe(heightAt(halfX + 900, -500));
  });
});
