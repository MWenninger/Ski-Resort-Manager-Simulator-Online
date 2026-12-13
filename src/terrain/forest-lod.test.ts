// Belege zu W1L-e (Mangel C3): Dreiecke je Waldstufe und die Rechnung „Dreiecke je Bild“ an typischen Kamerapunkten.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { qualityProfile, type Quality } from '../app/settings';
import { testMountain } from '../testing/mountain';
import { createForestResources } from './forest-render';
import { treeLodLimits, treeLodMembership, treeLodRanges } from './tree-lod';
import { placeTrees } from './trees';

function triangles(geometry: THREE.BufferGeometry): number {
  return (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
}

function height(geometry: THREE.BufferGeometry): { min: number; max: number } {
  geometry.computeBoundingBox();
  return { min: geometry.boundingBox!.min.y, max: geometry.boundingBox!.max.y };
}

describe('Wald: Dreiecke je Stufe', () => {
  const resources = createForestResources();
  const full = resources.fullGeometries.map(triangles);
  const mid = resources.midGeometries.map(triangles);
  const far = triangles(resources.farGeometry);

  it('Vollmodell rund 40 Dreiecke, Mittelmodell 12, Bildtafel 2', () => {
    expect(full).toEqual([43, 40]);
    expect(mid).toEqual([12, 12]);
    expect(far).toBe(2);
  });

  it('das Mittelmodell ist höchstens ein Drittel des Vollmodells und gleich hoch wie dieses (kein Springen in der Höhe)', () => {
    for (let species = 0; species < 2; species++) {
      expect(mid[species]!).toBeLessThanOrEqual(full[species]! / 3);
      const a = height(resources.fullGeometries[species]!);
      const b = height(resources.midGeometries[species]!);
      expect(Math.abs(a.max - b.max)).toBeLessThan(0.8);
      expect(b.min - a.min).toBeGreaterThan(0); // ohne Stamm
      expect(b.min).toBeLessThan(2.5);
    }
  });

  describe('Dreiecke je Bild im Hauptbild (Obergrenze ohne Sichtkegel-Aussortieren)', () => {
    const seed = 4242;
    const terrain = testMountain(seed);
    const trees = placeTrees(terrain, seed);
    // Mittelwert der Vollmodelle (jeder dritte Baum ist eine Fichte).
    const fullAverage = (2 * full[0]! + full[1]!) / 3;
    const midAverage = (mid[0]! + mid[1]!) / 2;

    /** Kamera: waagerechter Abstand `dz` zum Ankunftsort, `h` über dem Boden. */
    const frame = (quality: Quality, dz: number, h: number) => {
      const near = qualityProfile(quality).treeNearRange;
      const limits = treeLodLimits(treeLodRanges(near));
      const cx = 0;
      const cz = terrain.arrival.z + dz;
      const cy = terrain.heightAt(cx, cz) + h;
      const oldFar = (near + 150 + 40) ** 2;
      let nFull = 0;
      let nMid = 0;
      let nBillboard = 0;
      let nOld = 0;
      for (let k = 0; k < trees.count; k++) {
        const d2 = (trees.x[k]! - cx) ** 2 + (trees.y[k]! - cy) ** 2 + (trees.z[k]! - cz) ** 2;
        const member = treeLodMembership(d2, limits);
        if (member.full) nFull++;
        if (member.mid) nMid++;
        if (member.billboard) nBillboard++;
        if (d2 < oldFar) nOld++;
      }
      const now = nFull * fullAverage + nMid * midAverage + nBillboard * far;
      // Vorher: Vollmodelle bis Ende des Übergangsbands, Bildtafeln ab der Nahzone (alle Bäume weiter weg).
      const before = nOld * fullAverage + (trees.count - nOld) * far;
      return { nFull, nMid, nBillboard, now, before };
    };

    /** Typische Strategie- und Fahrpunkte (Abstand zum Ankunftsort, Höhe über dem Boden); Berg `testMountain(4242)`. */
    const typical: readonly (readonly [number, number])[] = [
      [-400, 300],
      [0, 300],
      [400, 300],
      [0, 20],
      [-400, 8],
      [-800, 600],
    ];

    it('hoch: höchstens 200.000 Dreiecke (ohne Schatten) an allen typischen Punkten, vorher mindestens dreimal so viel', () => {
      for (const [dz, h] of typical) {
        const r = frame('high', dz, h);
        expect(r.now, `dz ${dz} h ${h}`).toBeLessThanOrEqual(200_000);
      }
      const worst = frame('high', -400, 300);
      expect(worst.before / worst.now).toBeGreaterThan(3);
    });

    it('mittel und niedrig liegen darunter', () => {
      for (const [dz, h] of typical) {
        const high = frame('high', dz, h).now;
        expect(frame('medium', dz, h).now, `dz ${dz} h ${h}`).toBeLessThanOrEqual(high);
        expect(frame('low', dz, h).now, `dz ${dz} h ${h}`).toBeLessThanOrEqual(frame('medium', dz, h).now);
      }
    });

    it('auch mitten im dichten Wald (300 m über dem Wald, 1.200 m oberhalb des Ankunftsorts) bleibt die Obergrenze unter 260.000', () => {
      expect(frame('high', -1200, 300).now).toBeLessThan(260_000);
    });
  });
});
