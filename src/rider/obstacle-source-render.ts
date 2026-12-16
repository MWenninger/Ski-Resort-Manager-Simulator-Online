// Speist das Hindernisfeld des Fahrmodus (obstacles.ts): Baumstandorte aus `placeTrees`/`TreeField` abzüglich der Schneisen
// (`computeClearing`, dieselben Eingaben wie terrain/forest-render.ts), Gebäude und Anlagen aus dem Spielzustand, geparkte Autos aus
// den Stellplätzen des Parkplatzes (`resort/parking-cars.ts`, dieselben Plätze und Maße wie die Zeichnung) und Schilder, Wegweiser und
// Fangnetze der Pistenausstattung (`resort/piste-gear.ts`, dieselbe Liste wie die Zeichnung `resort/piste-gear-render.ts`) sowie die
// großen Felsbrocken um den Fahrer (`terrain/rocks.ts` `rockObstaclesNear`, dieselbe Menge wie die Zeichnung `terrain/detail-render.ts`).
// Zeichendatei nur nach der Namensregel: reine Dateien dürfen `terrain/trees.ts` nicht lesen, Zeichendateien schon.
// Kein three, kein DOM.
import { parkedCars, parkingGuestCount } from '../core/parking';
import type { GameState } from '../core/state';
import type { Terrain } from '../core/terrain';
import { CAR_LENGTH, CAR_WIDTH, parkingSlots } from '../resort/parking-cars';
import { gearSignature, gearSolids, pisteGear } from '../resort/piste-gear';
import { rockObstaclesNear } from '../terrain/rocks';
import { clearingKey, computeClearing, TreeField, TreeIndex, type TreeSet } from '../terrain/trees';
import type { CircleObstacle, ObstacleField, RectObstacle, TreePositions } from './obstacles';

/** Raster, in dem die Felsen um den Fahrer neu gesucht werden (m): neu erst, wenn der Fahrer die Zelle wechselt. */
export const ROCK_SYNC_CELL = 40;
/** Suchradius um die Mitte der Fahrerzelle (m); deckt die Zelle samt Rand weit über die Strecke eines Bildes ab. */
export const ROCK_SYNC_RANGE = 120;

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
  /**
   * Felsbrocken um (x, z) ins Feld: neu gesucht nur, wenn der Fahrer die Zelle `ROCK_SYNC_CELL` wechselt oder sich die Räumung
   * (Bauten, Gelände) seit dem letzten `refresh` geändert hat. Je Bild aufrufen, nach `refresh`. Gibt zurück, ob neu gesetzt wurde.
   */
  syncRocks(state: ObstacleSourceState, x: number, z: number): boolean;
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
  let gearKey = '';
  let builds = 0;
  /** Zählt Änderungen der Räumung (Lichtungskennung oder Gelände); Teil des Felsen-Schlüssels. */
  let clearGen = 0;
  let rockKey = '';
  return {
    syncRocks(state, x, z) {
      const cx = Math.floor(x / ROCK_SYNC_CELL);
      const cz = Math.floor(z / ROCK_SYNC_CELL);
      const next = `${clearGen}|${cx},${cz}`;
      if (next === rockKey) return false;
      rockKey = next;
      const near = rockObstaclesNear(terrain, seed, state, (cx + 0.5) * ROCK_SYNC_CELL, (cz + 0.5) * ROCK_SYNC_CELL, ROCK_SYNC_RANGE);
      field.setRocks(near.map((rock): CircleObstacle => ({ kind: 'circle', x: rock.x, z: rock.z, r: rock.r, tag: `rock:${rock.id}` })));
      return true;
    },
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
      // Pistenausstattung: Schilder, Wegweiser und Netze aus Pisten und Liften (Kennung billig, Neuberechnung nur bei Änderung).
      const nextGearKey = gearSignature(state, terrain);
      if (nextGearKey !== gearKey) {
        gearKey = nextGearKey;
        field.setGear(gearSolids(pisteGear(state, terrain, nextGearKey)));
        rebuilt = true;
      }
      const key = clearingKey(state.pistes, state.lifts, state.parking, [...state.huts, ...state.garages], state.hotels);
      if (key !== lastKey) {
        lastKey = key;
        const cleared = computeClearing(trees, treeIndex, state.pistes, state.lifts, state.parking, state.huts, state.garages, state.hotels);
        field.setTrees(visibleTrees(trees, cleared));
        builds++;
        clearGen++;
        rebuilt = true;
      }
      return rebuilt;
    },
    applyRegions(regions) {
      for (const region of regions) treeField.update(region);
      trees = treeField.toSet();
      treeIndex = new TreeIndex(trees);
      lastKey = null;
      clearGen++;
    },
    get treeBuilds() {
      return builds;
    },
  };
}
