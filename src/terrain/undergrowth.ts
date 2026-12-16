// Büsche am Waldrand (Plan plan-update-ipad.md): niedriger Bewuchs dort, wo der Wald licht wird, also im Saum der
// Waldgruppen und an der Baumgrenze, nicht im dichten Wald und nicht auf offener Matte. Reine Rechnung ohne Three.js; Zeichnung in
// `detail-render.ts`. Raster, Zufall und Räumung wie bei den Brocken (`rocks.ts`): feste Kandidaten, `hashUnitNumber(Zellen-Id, Salz)`,
// Räumung über `computeClearing`. Büsche sind keine Hindernisse (unter 1,5 m, der Fahrer streift sie).
import { hashUnitNumber } from '../core/hash';
import { deriveSeed } from '../core/rng';
import type { Terrain } from '../core/terrain';
import { createNoise2D, fbm, smoothstep } from './noise';
import { computeClearing, createForestDensity, TreeIndex, type TreeSet } from './trees';
import type { RockClearing, RockRect } from './rocks';

/** Rasterabstand der Busch-Kandidaten in Metern. */
export const BUSH_CELL = 7;
/** Größe der Büsche (Breite in m, vor der Streuung je Busch). */
export const BUSH_SIZE_MIN = 0.9;
export const BUSH_SIZE_MAX = 2;

/**
 * Gewicht des Saums 0..1 aus der Walddichte: null im dichten Wald und auf offener Fläche, am größten dort, wo die Dichte klein, aber
 * nicht null ist (Rand einer Gruppe, Auslaufen an der Baumgrenze).
 */
export function fringeWeight(forestDensity: number): number {
  return smoothstep(0.02, 0.1, forestDensity) * (1 - smoothstep(0.22, 0.5, forestDensity));
}

/** Gesamtfaktor der Buschdichte („nur sehr wenige“, vorher 1). */
export const BUSH_DENSITY_SCALE = 0.12;

/** Dichte der Büsche je Kandidat (0..1): Saumgewicht, in Gruppen, nicht an steilen Wänden, nur in Wald, Matte und Tal. */
export function createBushDensity(terrain: Terrain, seed: number): (x: number, z: number) => number {
  const forest = createForestDensity(terrain, seed);
  const clump = createNoise2D(deriveSeed(seed, 'bush-clump'));
  return (x, z) => {
    const zone = terrain.zoneAt(x, z);
    if (zone === 'highAlpine') return 0;
    const weight = fringeWeight(forest(x, z));
    if (weight <= 0) return 0;
    const group = smoothstep(-0.35, 0.3, fbm(clump, x / 60, z / 60, 2));
    return BUSH_DENSITY_SCALE * 0.6 * weight * (0.25 + 0.75 * group) * (1 - smoothstep(0.55, 0.85, terrain.slopeAt(x, z)));
  };
}

/** Büsche im Rechteck, ohne die Räumung durch Bauten (`TreeSet`-Form: `scale` = Breite in m, `shade` streut die Farbe). */
export function placeBushes(terrain: Terrain, seed: number, rect: RockRect, density = createBushDensity(terrain, seed)): TreeSet {
  const cols = Math.floor(terrain.width / BUSH_CELL);
  const rows = Math.floor(terrain.depth / BUSH_CELL);
  const halfX = terrain.width / 2;
  const halfZ = terrain.depth / 2;
  const salt = deriveSeed(seed, 'bushes') | 0;
  const i0 = Math.max(0, Math.floor((rect.x0 + halfX) / BUSH_CELL));
  const i1 = Math.min(cols - 1, Math.floor((rect.x1 + halfX) / BUSH_CELL));
  const j0 = Math.max(0, Math.floor((rect.z0 + halfZ) / BUSH_CELL));
  const j1 = Math.min(rows - 1, Math.floor((rect.z1 + halfZ) / BUSH_CELL));
  const cells = Math.max(0, i1 - i0 + 1) * Math.max(0, j1 - j0 + 1);
  const id = new Uint32Array(cells);
  const x = new Float32Array(cells);
  const y = new Float32Array(cells);
  const z = new Float32Array(cells);
  const scale = new Float32Array(cells);
  const rotation = new Float32Array(cells);
  const shade = new Float32Array(cells);
  let n = 0;
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const cell = j * cols + i;
      const px = -halfX + (i + hashUnitNumber(cell, salt + 1)) * BUSH_CELL;
      const pz = -halfZ + (j + hashUnitNumber(cell, salt + 2)) * BUSH_CELL;
      if (px < rect.x0 || px > rect.x1 || pz < rect.z0 || pz > rect.z1) continue;
      if (hashUnitNumber(cell, salt + 3) >= density(px, pz)) continue;
      id[n] = cell;
      x[n] = px;
      z[n] = pz;
      y[n] = terrain.heightAt(px, pz);
      scale[n] = BUSH_SIZE_MIN + (BUSH_SIZE_MAX - BUSH_SIZE_MIN) * hashUnitNumber(cell, salt + 4);
      rotation[n] = hashUnitNumber(cell, salt + 5) * Math.PI * 2;
      shade[n] = hashUnitNumber(cell, salt + 6);
      n++;
    }
  }
  return {
    count: n,
    id: id.slice(0, n),
    x: x.slice(0, n),
    y: y.slice(0, n),
    z: z.slice(0, n),
    scale: scale.slice(0, n),
    rotation: rotation.slice(0, n),
    shade: shade.slice(0, n),
  };
}

/** Die gezeichneten Büsche im Rechteck: `placeBushes` abzüglich der Räumung durch Pisten, Lifte, Stationen, Gebäude, Parkplatz und Straße. */
export function bushesInRect(terrain: Terrain, seed: number, rect: RockRect, clearing: RockClearing, density?: (x: number, z: number) => number): TreeSet {
  const set = placeBushes(terrain, seed, rect, density);
  if (set.count === 0) return set;
  const cleared = computeClearing(set, new TreeIndex(set), clearing.pistes, clearing.lifts, clearing.parking, clearing.huts, clearing.garages, clearing.hotels);
  let n = 0;
  for (let k = 0; k < set.count; k++) if (cleared[k] !== 1) n++;
  const out: TreeSet = {
    count: n,
    id: new Uint32Array(n),
    x: new Float32Array(n),
    y: new Float32Array(n),
    z: new Float32Array(n),
    scale: new Float32Array(n),
    rotation: new Float32Array(n),
    shade: new Float32Array(n),
  };
  let m = 0;
  for (let k = 0; k < set.count; k++) {
    if (cleared[k] === 1) continue;
    out.id[m] = set.id[k]!;
    out.x[m] = set.x[k]!;
    out.y[m] = set.y[k]!;
    out.z[m] = set.z[k]!;
    out.scale[m] = set.scale[k]!;
    out.rotation[m] = set.rotation[k]!;
    out.shade[m] = set.shade[k]!;
    m++;
  }
  return out;
}
