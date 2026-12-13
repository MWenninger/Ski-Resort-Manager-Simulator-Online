// Speist das Hindernisfeld des Fahrmodus (obstacles.ts): Baumstandorte aus `placeTrees`/`TreeField` abzüglich der Schneisen
// (`computeClearing`, dieselben Eingaben wie terrain/forest-render.ts), Gebäude und Anlagen aus dem Spielzustand, geparkte Autos aus
// den Stellplätzen des Parkplatzes (`resort/parking-cars.ts`, dieselben Plätze und Maße wie die Zeichnung).
// Zeichendatei nur nach der Namensregel: reine Dateien dürfen `terrain/trees.ts` nicht lesen, Zeichendateien schon.
// Kein three, kein DOM.
import { parkedCars, parkingGuestCount } from '../core/parking';
import type { GameState } from '../core/state';
import type { Terrain } from '../core/terrain';
import { CAR_LENGTH, CAR_WIDTH, parkingSlots } from '../resort/parking-cars';
import { clearingKey, computeClearing, TreeField, TreeIndex, type TreeSet } from '../terrain/trees';
import type { ObstacleField, RectObstacle, TreePositions } from './obstacles';

/** Der Teil des Spielzustands, den die Quelle liest. */
export type ObstacleSourceState = Pick<GameState, 'pistes' | 'lifts' | 'parking' | 'huts' | 'garages' | 'hotels' | 'guests'>;

/** Rechteck in Metern, in dem Bäume nach Terraforming neu bewertet werden (wie `TerrainBounds`). */
export interface ObstacleRegion {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

export interface ObstacleSource {
  /**
   * Gleicht das Feld mit dem Zustand ab: Ändert sich die Lichtungskennung (`clearingKey`), wird der Baum-Hash neu aufgebaut;
   * ändern sich Bauten oder Gelände, die Gebäude-Hindernisse. Billig, wenn sich nichts geändert hat (ein Schlüsselvergleich).
   * Gibt zurück, ob etwas neu aufgebaut wurde.
   */
  refresh(state: ObstacleSourceState): boolean;
  /**
   * Meldet dem Feld, wie viele Autos stehen (wie `parking-render.ts`: ein Auto je drei Tagesgäste, höchstens die Plätze). Billig:
   * eine Zahl, kein Neuaufbau; je Bild aufrufen.
   */
  syncParked(state: Pick<ObstacleSourceState, 'parking' | 'guests'>): void;
  /** Terraforming: Bäume im Bereich neu bewerten; der Baum-Hash wird beim nächsten `refresh` neu aufgebaut. */
  applyRegions(regions: readonly ObstacleRegion[]): void;
  /** Wie oft der Baum-Hash bisher aufgebaut wurde (Tests, Messungen). */
  readonly treeBuilds: number;
}

/** Stehende, nicht gerodete Bäume als Positionsliste. */
function visibleTrees(trees: TreeSet, cleared: Uint8Array): TreePositions {
  let count = 0;
  for (let k = 0; k < trees.count; k++) if (cleared[k] !== 1) count++;
  const x = new Float32Array(count);
  const z = new Float32Array(count);
  let n = 0;
  for (let k = 0; k < trees.count; k++) {
    if (cleared[k] === 1) continue;
    x[n] = trees.x[k]!;
    z[n] = trees.z[k]!;
    n++;
  }
  return { count, x, z };
}

/** Jeder Stellplatz als Quader (Breite x, Länge z, Front +z) mit seiner Nummer in der Belegungsreihenfolge. */
function carObstacles(parking: NonNullable<ObstacleSourceState['parking']>): RectObstacle[] {
  return parkingSlots(parking).map((slot, index) => ({
    kind: 'rect',
    x: slot.x,
    z: slot.z,
    ux: 1,
    uz: 0,
    hu: CAR_WIDTH / 2,
    hv: CAR_LENGTH / 2,
    tag: 'parking:car',
    slot: index,
  }));
}

/**
 * Quelle für `field`. Baut ein eigenes `TreeField` aus Gelände und Seed (dieselben Standorte wie die Wald-Darstellung, die
 * Rechnung ist deterministisch). Der erste `refresh` baut alles auf.
 */
export function createObstacleSource(terrain: Terrain, seed: number, field: ObstacleField): ObstacleSource {
  const treeField = new TreeField(terrain, seed);
  let trees: TreeSet = treeField.toSet();
  let treeIndex = new TreeIndex(trees);
  let lastKey: string | null = null;
  let carsKey = '';
  let builds = 0;
  return {
    syncParked(state) {
      field.setParkedCars(state.parking ? Math.min(parkedCars(parkingGuestCount(state.guests)), state.parking.capacity) : 0);
    },
    refresh(state) {
      let rebuilt = field.refreshStructures(state, terrain);
      // Autos: alle Stellplätze als Quader, ändern sich nur mit dem Parkplatz (Lage, Ausbau).
      const nextCarsKey = state.parking ? `${state.parking.position.x},${state.parking.position.z},${state.parking.capacity}` : '';
      if (nextCarsKey !== carsKey) {
        carsKey = nextCarsKey;
        field.setCars(state.parking ? carObstacles(state.parking) : []);
        rebuilt = true;
      }
      const key = clearingKey(state.pistes, state.lifts, state.parking, [...state.huts, ...state.garages], state.hotels);
      if (key !== lastKey) {
        lastKey = key;
        const cleared = computeClearing(trees, treeIndex, state.pistes, state.lifts, state.parking, state.huts, state.garages, state.hotels);
        field.setTrees(visibleTrees(trees, cleared));
        builds++;
        rebuilt = true;
      }
      return rebuilt;
    },
    applyRegions(regions) {
      for (const region of regions) treeField.update(region);
      trees = treeField.toSet();
      treeIndex = new TreeIndex(trees);
      lastKey = null;
    },
    get treeBuilds() {
      return builds;
    },
  };
}
