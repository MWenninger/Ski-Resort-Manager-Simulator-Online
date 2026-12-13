import { describe, expect, it } from 'vitest';
import { qualityProfile, type Quality } from '../app/settings';
import { TREE_FADE_BAND, TREE_FADE_BAND_INNER } from './tree-fade';
import {
  bucketTrees,
  createTileLayout,
  FULL_RANGE_SHARE,
  MID_RANGE_SHARE,
  MESHES_PER_TILE,
  MID_TILE_SIZE,
  MODEL_TILE_SIZE,
  treeDrawCallBound,
  tileDistanceSquared,
  tileCoverage,
  tileFarDistanceSquared,
  tileIndexOf,
  TREE_LOD_MARGIN,
  treeLodLimits,
  treeLodMembership,
  treeLodRanges,
} from './tree-lod';

const QUALITIES: Quality[] = ['low', 'medium', 'high'];

describe('Detailstufen des Waldes: Reichweiten', () => {
  it('Anteile von treeNearRange: Voll vor Mittel, die beiden Übergangsbänder überlappen sich auf keiner Stufe', () => {
    expect(FULL_RANGE_SHARE).toBeLessThan(MID_RANGE_SHARE);
    for (const quality of QUALITIES) {
      const near = qualityProfile(quality).treeNearRange;
      const { fullEnd, midEnd } = treeLodRanges(near);
      expect(fullEnd).toBeCloseTo(near * FULL_RANGE_SHARE);
      expect(midEnd).toBeCloseTo(near * MID_RANGE_SHARE);
      // Das innere Band endet vor dem Beginn des äußeren: Voll und Bildtafel treffen nie in einem Pixel zusammen.
      expect(fullEnd + TREE_FADE_BAND_INNER).toBeLessThan(midEnd);
    }
  });

  it('wachsen mit der Qualitätsstufe', () => {
    const [low, medium, high] = QUALITIES.map((q) => treeLodRanges(qualityProfile(q).treeNearRange));
    expect(low!.fullEnd).toBeLessThan(medium!.fullEnd);
    expect(medium!.fullEnd).toBeLessThan(high!.fullEnd);
    expect(low!.midEnd).toBeLessThan(medium!.midEnd);
    expect(medium!.midEnd).toBeLessThan(high!.midEnd);
  });
});

describe('Detailstufen des Waldes: Verteilung', () => {
  const ranges = treeLodRanges(1300);
  const limits = treeLodLimits(ranges, TREE_LOD_MARGIN);
  const at = (d: number) => treeLodMembership(d * d, limits);

  it('jeder Abstand gehört mindestens einer Stufe (keine Lücke)', () => {
    for (let d = 0; d <= 3000; d += 1) {
      const m = at(d);
      expect(m.full || m.mid || m.billboard, `Abstand ${d}`).toBe(true);
    }
  });

  it('nah nur Voll, in der Mitte nur Mittel, fern nur Bildtafel', () => {
    expect(at(10)).toEqual({ full: true, mid: false, billboard: false });
    expect(at((ranges.fullEnd + ranges.midEnd) / 2 + 20)).toEqual({ full: false, mid: true, billboard: false });
    expect(at(ranges.midEnd + TREE_FADE_BAND + 200)).toEqual({ full: false, mid: false, billboard: true });
  });

  it('in den Bändern steht der Baum in beiden Stufen (der Shader blendet), mit Reserve für die Kamerabewegung', () => {
    for (const d of [ranges.fullEnd, ranges.fullEnd + TREE_FADE_BAND_INNER / 2, ranges.fullEnd + TREE_FADE_BAND_INNER]) {
      expect(at(d).full && at(d).mid, `innen ${d}`).toBe(true);
    }
    for (const d of [ranges.midEnd, ranges.midEnd + TREE_FADE_BAND / 2, ranges.midEnd + TREE_FADE_BAND]) {
      expect(at(d).mid && at(d).billboard, `außen ${d}`).toBe(true);
    }
    // Reserve: auch 40 m jenseits des Bandendes ist die Stufe noch da.
    expect(at(ranges.fullEnd + TREE_FADE_BAND_INNER + TREE_LOD_MARGIN - 1).full).toBe(true);
    expect(at(ranges.midEnd + TREE_FADE_BAND + TREE_LOD_MARGIN - 1).mid).toBe(true);
    expect(at(ranges.midEnd - TREE_LOD_MARGIN + 1).billboard).toBe(true);
  });

  it('niemals Vollmodell und Bildtafel zugleich', () => {
    for (const quality of QUALITIES) {
      const l = treeLodLimits(treeLodRanges(qualityProfile(quality).treeNearRange));
      expect(l.fullMaxSquared).toBeLessThanOrEqual(l.billboardMinSquared);
    }
  });
});

describe('Detailstufen des Waldes: Kacheln', () => {
  const layout = createTileLayout(6000, 4000, 400);

  it('Raster deckt die Karte, Punkte außerhalb fallen auf die Randkachel', () => {
    expect(layout.cols).toBe(15);
    expect(layout.rows).toBe(10);
    expect(tileIndexOf(layout, -2999, -1999)).toBe(0);
    expect(tileIndexOf(layout, 2999, 1999)).toBe(15 * 10 - 1);
    expect(tileIndexOf(layout, -9999, -9999)).toBe(0);
    expect(tileIndexOf(layout, 9999, 9999)).toBe(15 * 10 - 1);
    expect(tileIndexOf(layout, -2600, -1999)).toBe(1);
  });

  it('Abstand zum Rechteck: 0 innen, sonst waagerechter Abstand; fern = weitester Eckpunkt', () => {
    // Kachel 0 reicht von x −3000 bis −2600 und z −2000 bis −1600.
    expect(tileDistanceSquared(layout, 0, -2800, -1800)).toBe(0);
    expect(tileDistanceSquared(layout, 0, -2500, -1800)).toBe(100 * 100);
    expect(tileDistanceSquared(layout, 0, -2500, -1500)).toBe(100 * 100 + 100 * 100);
    expect(tileFarDistanceSquared(layout, 0, -2800, -1800)).toBe(200 * 200 + 200 * 200);
    expect(tileFarDistanceSquared(layout, 0, -2500, -1500)).toBe(500 * 500 + 500 * 500);
  });

  it('Zählsortierung: jeder Baum steht genau einmal in der Liste seiner Kachel', () => {
    const x = Float32Array.from([-2900, -2800, 0, 2900, 100, -2950]);
    const z = Float32Array.from([-1900, -1700, 0, 1900, 10, -1950]);
    const { start, order } = bucketTrees(layout, x.length, x, z);
    expect(start[start.length - 1]).toBe(x.length);
    expect(Array.from(order).sort()).toEqual([0, 1, 2, 3, 4, 5]);
    for (let t = 0; t < layout.cols * layout.rows; t++) {
      for (let i = start[t]!; i < start[t + 1]!; i++) expect(tileIndexOf(layout, x[order[i]!]!, z[order[i]!]!)).toBe(t);
    }
    expect(start[1]! - start[0]!).toBe(3);
  });

  describe('Abdeckung einer Bildtafel-Kachel (dreidimensional)', () => {
    const big = createTileLayout(6000, 4000, 800);
    const limits = treeLodLimits(treeLodRanges(1300));

    it('weit weg: alle; mittendrin: gemischt; ganz nah: keine', () => {
      // Kachel 0: x −3000 bis −2200, z −2000 bis −1200.
      expect(tileCoverage(big, 0, 2000, 0, 0, 0, 100, limits.billboardMinSquared)).toBe('all');
      expect(tileCoverage(big, 0, -1900, 50, -1600, 0, 100, limits.billboardMinSquared)).toBe('partial');
      // Kamera mitten in der Kachel: die Ecken liegen 566 m entfernt, also näher als 675 m.
      expect(tileCoverage(big, 0, -2600, 50, -1600, 0, 100, limits.billboardMinSquared)).toBe('none');
      // Kachel in der Mitte, Kamera an der Ecke: alles liegt näher als die Nahzone.
      const small = createTileLayout(6000, 4000, 100);
      expect(tileCoverage(small, 0, -2950, 10, -1950, 0, 20, limits.billboardMinSquared)).toBe('none');
    });

    it('Kamera hoch über der Kachelmitte: nie „keine“, solange ein Baum jenseits der Mittelstufe liegt (sonst fehlt dort der Wald)', () => {
      // Kamera 800 m über der Mitte der Kachel (hoch: Bildtafel ab 675 m, Mittelstufe bis 905 m).
      // Ein waagerechter Eckabstand von 566 m ergäbe unter 675 m; wahr sind aber 800² + 566² → 980 m, also jenseits der Mittelstufe.
      const cx = -2600;
      const cz = -1600;
      const coverage = tileCoverage(big, 0, cx, 800, cz, 0, 40, limits.billboardMinSquared);
      expect(coverage).not.toBe('none');
      // Die Ecke der Kachel liegt wahrhaft außerhalb von midMax: dort muss eine Bildtafel stehen.
      const corner = Math.hypot(400, 400, 800);
      expect(corner * corner).toBeGreaterThan(limits.midMaxSquared);
    });

    it('unabhängig vom Gelände: je nach Höhenbereich nie fälschlich „alle“ oder „keine“ (Stichprobe gegen die Einzelprüfung)', () => {
      const cases: [number, number, number, number, number][] = [
        [-2600, 0, -1600, 0, 50],
        [-2600, 600, -1600, 0, 400],
        [-2000, 300, -1500, 100, 500],
        [1000, 1200, 0, 0, 100],
      ];
      for (const [cx, cy, cz, yMin, yMax] of cases) {
        const result = tileCoverage(big, 0, cx, cy, cz, yMin, yMax, limits.billboardMinSquared);
        // Eckpunkte des Kachelrechtecks in den beiden Höhen als Prüfpunkte.
        const xs = [-3000, -2200];
        const zs = [-2000, -1200];
        for (const x of xs) {
          for (const z of zs) {
            for (const y of [yMin, yMax]) {
              const inside = ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) >= limits.billboardMinSquared;
              if (result === 'all') expect(inside).toBe(true);
              if (result === 'none') expect(inside).toBe(false);
            }
          }
        }
      }
    });
  });
});

describe('Zeichenaufrufe der Bäume', () => {
  const qualities: Quality[] = ['low', 'medium', 'high'];

  it('Mittelmodelle liegen in größeren Kacheln als Vollmodelle, je Kachel und Stufe nur ein Mesh je Baumart', () => {
    expect(MID_TILE_SIZE).toBeGreaterThan(MODEL_TILE_SIZE);
    expect(MESHES_PER_TILE).toBe(2);
  });

  it('nur Vollmodelle gehen in die Schattenpässe; die Obergrenze je Durchgang bleibt unter dem alten Stand', () => {
    for (const quality of qualities) {
      const near = qualityProfile(quality).treeNearRange;
      const bound = treeDrawCallBound(near);
      expect(bound.shadow).toBeLessThan(bound.main);
      // Alter Stand: Voll- und Mittelmodelle je 400-m-Kachel im Umkreis der Mittelstufe, alle in den Schattenpässen (4 Meshes je Kachel).
      const ranges = treeLodRanges(near);
      const oldTiles = (2 * Math.ceil((ranges.midEnd + TREE_FADE_BAND + 40) / MODEL_TILE_SIZE) + 1) ** 2;
      expect(bound.main).toBeLessThan(oldTiles * 4);
      expect(bound.shadow).toBeLessThan(oldTiles * 4);
    }
  });
});
