// Gelände: Berg aus dem Seed (reine Simulation) und seine Darstellung.
// Öffentliche Schnittstelle des Moduls (bleibt gleich):
//   generateTerrain(seed): Terrain   – Berg aus dem Seed (reine Simulation, ohne Three.js)
// (Die Darstellung createTerrainView liegt in view.ts; app/modules.ts importiert sie von dort.)
import type { Terrain } from '../core/terrain';
import { generateMountain } from './generate';

export function generateTerrain(seed: number): Terrain {
  return generateMountain(seed);
}
