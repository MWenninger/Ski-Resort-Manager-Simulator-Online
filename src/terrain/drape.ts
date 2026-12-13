// Auflage auf der gezeichneten Bodenfläche: Ein Dreiecksnetz in der x-z-Ebene (z. B. das Pistenband) wird
// am 10-m-Gitter des Bodens zerschnitten (Linien x = k · 10 m, z = k · 10 m und die Diagonalen der Zellen, Zerlegung wie
// `MESH_CELL_TRIANGLES`). Jedes Teilstück liegt dann vollständig in EINEM Dreieck des feinen Bodennetzes und damit auch in einem Dreieck
// des 20-m-Netzes (jede 20-m-Kante und -Diagonale ist eine 10-m-Gitterlinie). Setzt man die Eckpunkte auf die Höhe der gezeichneten
// Fläche, liegt das ganze Teilstück exakt auf ihr, egal ob grob (niedrig, Strategie) oder fein (Fahrmodus); nur die Höhen wechseln.
// Rein: keine Three.js-Typen, keine DOM-Zugriffe.
import type { Terrain } from '../core/terrain';
import { FINE_STEP } from './mesh-grid';

/** Kantenlänge des Schnittgitters (m): das feine Bodennetz; das grobe 20-m-Netz ist darin enthalten. */
export const DRAPE_STEP = FINE_STEP;

/**
 * Eingabe: Eckpunkte (x, z), je Eckpunkt `stride` Zusatzwerte (Farbe o. Ä.) und konvexe Vielecke als Indexlisten (alle im selben
 * Umlaufsinn). Die Zusatzwerte werden stückweise linear auf dem Fächer von der ersten Ecke aus gemischt (Dreiecke (0, k, k + 1));
 * ein Viereck [a1, b1, b0, a0] entspricht so den beiden Dreiecken mit der Diagonale a1–b0. Große Vielecke sparen Dreiecke; ein
 * Teilstück, das eine Fächer-Diagonale kreuzt, mischt in seinem Inneren linear (bei Farbrauschen unsichtbar, bei gleichen Werten exakt).
 */
export interface DrapeSource {
  readonly xz: ArrayLike<number>;
  readonly attributes: ArrayLike<number>;
  readonly stride: number;
  readonly polygons: ReadonlyArray<readonly number[]>;
}

/** Ergebnis: Eckpunkte (x, z), Zusatzwerte (linear im Ausgangsdreieck gemischt) und Dreiecke. */
export interface DrapeResult {
  readonly xz: Float64Array;
  readonly attributes: Float32Array;
  readonly indices: Uint32Array;
}

/** Ursprung des Schnittgitters: linker bzw. Gipfel-Rand der Karte (wie die Boden-Kacheln). */
export function drapeOrigin(terrain: Pick<Terrain, 'width' | 'depth'>): { x: number; z: number } {
  return { x: -terrain.width / 2, z: -terrain.depth / 2 };
}

/** Eckpunkt eines Teilstücks im Gitterraum (u, w). */
interface ClipVertex {
  u: number;
  w: number;
}

/** Halbebene a·u + b·w + c ≥ 0. */
function clipHalf(poly: ClipVertex[], a: number, b: number, c: number): ClipVertex[] {
  const n = poly.length;
  if (n === 0) return poly;
  const out: ClipVertex[] = [];
  for (let i = 0; i < n; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % n]!;
    const fp = a * p.u + b * p.w + c;
    const fq = a * q.u + b * q.w + c;
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) {
      const t = fp / (fp - fq);
      out.push({ u: p.u + (q.u - p.u) * t, w: p.w + (q.w - p.w) * t });
    }
  }
  return out;
}

/** Doppelte Fläche eines Polygons im Gitterraum (Vorzeichen = Umlaufsinn). */
function area2(poly: readonly ClipVertex[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    s += p.u * q.w - q.u * p.w;
  }
  return s;
}

/** Teilstücke kleiner als das (in Gitter-Einheiten², ≈ 0,01 cm²) werden verworfen. */
const MIN_AREA2 = 1e-10;
/** Rasterung des Schweißschlüssels (Gitter-Einheiten): 1e-5 · 10 m = 0,1 mm. */
const WELD = 1e5;

/**
 * Zerschneidet die Vielecke von `source` am Gitter (Ursprung `originX/originZ`, Kante `step`) und zerlegt die Stücke in Dreiecke.
 * Eckpunkte innerhalb eines Ausgangsvielecks werden geteilt (geschweißt), über dessen Grenzen hinweg nicht (scharfe Farbkanten
 * bleiben erhalten). Der Umlaufsinn bleibt erhalten.
 */
export function drapeOnLattice(source: DrapeSource, originX: number, originZ: number, step: number = DRAPE_STEP): DrapeResult {
  const { xz, attributes, stride, polygons } = source;
  const outXz: number[] = [];
  const outAttr: number[] = [];
  const outIdx: number[] = [];
  const weld = new Map<number, number>();
  for (const corners of polygons) {
    if (corners.length < 3) continue;
    const poly: ClipVertex[] = corners.map((v) => ({ u: (xz[v * 2]! - originX) / step, w: (xz[v * 2 + 1]! - originZ) / step }));
    if (area2(poly) === 0) continue;
    /** Zusatzwerte am Punkt: im Fächerdreieck (0, k, k + 1), das ihn enthält (bzw. am wenigsten verfehlt), linear gemischt. */
    const mix = (p: ClipVertex): void => {
      let bestK = 1;
      let bestL: [number, number, number] = [1, 0, 0];
      let bestMin = -Infinity;
      const pa = poly[0]!;
      for (let k = 1; k + 1 < poly.length; k++) {
        const pb = poly[k]!;
        const pc = poly[k + 1]!;
        const det = (pb.w - pc.w) * (pa.u - pc.u) + (pc.u - pb.u) * (pa.w - pc.w);
        if (det === 0) continue;
        const l1 = ((pb.w - pc.w) * (p.u - pc.u) + (pc.u - pb.u) * (p.w - pc.w)) / det;
        const l2 = ((pc.w - pa.w) * (p.u - pc.u) + (pa.u - pc.u) * (p.w - pc.w)) / det;
        const l3 = 1 - l1 - l2;
        const least = Math.min(l1, l2, l3);
        if (least > bestMin) {
          bestMin = least;
          bestK = k;
          bestL = [l1, l2, l3];
        }
      }
      const ia = corners[0]!;
      const ib = corners[bestK]!;
      const ic = corners[bestK + 1]!;
      for (let s = 0; s < stride; s++) {
        outAttr.push(bestL[0] * attributes[ia * stride + s]! + bestL[1] * attributes[ib * stride + s]! + bestL[2] * attributes[ic * stride + s]!);
      }
    };
    weld.clear();
    const vertexOf = (p: ClipVertex): number => {
      const key = Math.round(p.u * WELD) * 1e8 + Math.round(p.w * WELD);
      const found = weld.get(key);
      if (found !== undefined) return found;
      const index = outXz.length / 2;
      outXz.push(originX + p.u * step, originZ + p.w * step);
      mix(p);
      weld.set(key, index);
      return index;
    };
    let uMin = Infinity;
    let uMax = -Infinity;
    let wMin = Infinity;
    let wMax = -Infinity;
    for (const p of poly) {
      uMin = Math.min(uMin, p.u);
      uMax = Math.max(uMax, p.u);
      wMin = Math.min(wMin, p.w);
      wMax = Math.max(wMax, p.w);
    }
    const i0 = Math.floor(uMin);
    const i1 = Math.floor(uMax);
    const j0 = Math.floor(wMin);
    const j1 = Math.floor(wMax);
    for (let i = i0; i <= i1; i++) {
      // Spalte i ≤ u ≤ i + 1 einmal, dann je Zeile und Zellhälfte.
      const column = clipHalf(clipHalf(poly, 1, 0, -i), -1, 0, i + 1);
      if (column.length < 3) continue;
      for (let j = j0; j <= j1; j++) {
        const cell = clipHalf(clipHalf(column, 0, 1, -j), 0, -1, j + 1);
        if (cell.length < 3) continue;
        // Zellhälften wie `MESH_CELL_TRIANGLES`: Index 0 mit tx ≥ tz (u − w ≥ i − j), Index 1 darüber.
        for (const piece of [clipHalf(cell, 1, -1, j - i), clipHalf(cell, -1, 1, i - j)]) {
          if (piece.length < 3 || Math.abs(area2(piece)) < MIN_AREA2) continue;
          const ids = piece.map(vertexOf);
          for (let k = 1; k + 1 < ids.length; k++) {
            const a = ids[0]!;
            const b = ids[k]!;
            const c = ids[k + 1]!;
            // Zusammengeschweißte Ecken (Splitter an Gitterlinien) ergeben keine Fläche; der Umlaufsinn bleibt der des Vielecks.
            if (a === b || b === c || a === c) continue;
            outIdx.push(a, b, c);
          }
        }
      }
    }
  }
  return { xz: Float64Array.from(outXz), attributes: Float32Array.from(outAttr), indices: Uint32Array.from(outIdx) };
}
