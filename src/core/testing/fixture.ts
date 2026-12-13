// Gemeinsames Test-Fixture: ein einfacher Hang mit einem Lift und einer Piste.
// Nur für Tests. Kein Zufall, keine Abhängigkeit von src/terrain/.
import { Game } from '../game';
import { createInitialState } from '../initial-state';
import { createLiftUsage, type GameState } from '../state';
import type { Terrain, Zone } from '../terrain';
import { deltaAt, TERRAIN_GRID_STEP, TERRAIN_MAP_DEPTH, TERRAIN_MAP_WIDTH } from '../terrain-edits';

/** Kantenlänge der Fixture-Karte in Metern. */
export const FIXTURE_SIZE = 1000;
/** Ab hier (z ≥ VALLEY_Z) ist der Talboden flach auf Höhe 0. */
export const FIXTURE_VALLEY_Z = 200;
/** Gleichmäßige Steigung des Hangs Richtung -z: 30 % (rote Piste). */
export const FIXTURE_SLOPE = 0.3;

/** Testgelände als Formel: alles außer der Änderungsschicht (Terraforming). */
export type AnalyticTerrain = Omit<Terrain, 'revision' | 'baseHeightAt' | 'setDeltas' | 'withDeltas'>;

/** Höchstes Gefälle, auf dem gebaut werden darf (wie `MAX_BUILD_SLOPE` in src/terrain/generate.ts; core darf das nicht importieren). */
const STATIC_MAX_BUILD_SLOPE = 0.9;

/**
 * Ergänzt ein Formel-Testgelände um den Vertrag der Änderungsschicht (Basis = Formel). Bis Paket B1 löste jede Änderung einen
 * Fehler aus; seit die Stationen echte Maße haben (Deck 2,0 m), ebnet der Liftbau schon auf üblichen Hängen (ab 17 bis 32 %,
 * src/resort/station-leveling.ts), auch auf dem 30-%-Hang des Fixtures. Darum trägt das Testgelände jetzt eine echte Schicht:
 * Höhe = Formel + bilinear interpolierte Deltas des 10-m-Rasters (`TERRAIN_GRID_STEP`, wie src/terrain/); Gefälle und
 * Bebaubarkeit folgen dort, wo sich etwas geändert hat, aus Differenzen der Höhe (Bebaubarkeit zusätzlich bis 90 % Gefälle),
 * sonst aus der Formel. Die Zone bleibt die der Basis.
 */
export function staticTerrain(terrain: AnalyticTerrain, initial: Readonly<Record<string, number>> = {}, initialRevision = 0): Terrain {
  let layer: Readonly<Record<string, number>> = initial;
  let empty = Object.keys(initial).length === 0;
  let revision = initialRevision;
  const halfW = TERRAIN_MAP_WIDTH / 2;
  const halfD = TERRAIN_MAP_DEPTH / 2;
  const delta = (x: number, z: number): number => {
    if (empty) return 0;
    const fx = (Math.max(-halfW, Math.min(halfW, x)) + halfW) / TERRAIN_GRID_STEP;
    const fz = (Math.max(-halfD, Math.min(halfD, z)) + halfD) / TERRAIN_GRID_STEP;
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    return (
      (deltaAt(layer, i, j) * (1 - tx) + deltaAt(layer, i + 1, j) * tx) * (1 - tz) +
      (deltaAt(layer, i, j + 1) * (1 - tx) + deltaAt(layer, i + 1, j + 1) * tx) * tz
    );
  };
  const heightAt = (x: number, z: number): number => terrain.heightAt(x, z) + delta(x, z);
  const e = TERRAIN_GRID_STEP;
  /** Liegt um (x, z) eine Änderung? Dann rechnen Gefälle und Bebaubarkeit aus der geänderten Höhe. */
  const touched = (x: number, z: number): boolean =>
    !empty && (delta(x, z) !== 0 || delta(x + e, z) !== 0 || delta(x - e, z) !== 0 || delta(x, z + e) !== 0 || delta(x, z - e) !== 0);
  const slopeAt = (x: number, z: number): number =>
    touched(x, z) ? Math.hypot(heightAt(x + e, z) - heightAt(x - e, z), heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e) : terrain.slopeAt(x, z);
  const result: Terrain = {
    ...terrain,
    get revision(): number {
      return revision;
    },
    heightAt,
    slopeAt,
    isBuildable: (x, z) => terrain.isBuildable(x, z) && (!touched(x, z) || slopeAt(x, z) <= STATIC_MAX_BUILD_SLOPE),
    baseHeightAt: terrain.heightAt,
    setDeltas: (deltas, next) => {
      layer = deltas;
      empty = Object.keys(deltas).length === 0;
      revision = next;
    },
    withDeltas: (deltas, next) => staticTerrain(terrain, deltas, next ?? revision + 1),
  };
  return result;
}

/**
 * Hang: flaches Tal bei z ≥ 200, darüber 30 % Steigung bis zum Kartenrand bei z = -500 (Höhe 210 m).
 * Zonen: Tal unter 5 m, Wald bis 60 m (Baumgrenze), Alm bis 150 m, darüber Hochalpin.
 * Nicht bebaubar ist nur der Streifen x > 400 (steiler Fels, zum Testen von Ablehnungen).
 */
export function createFixtureTerrain(): Terrain {
  const half = FIXTURE_SIZE / 2;
  const clamp = (v: number): number => Math.max(-half, Math.min(half, v));
  const heightAt = (_x: number, z: number): number => {
    const cz = clamp(z);
    return cz >= FIXTURE_VALLEY_Z ? 0 : (FIXTURE_VALLEY_Z - cz) * FIXTURE_SLOPE;
  };
  const contains = (x: number, z: number): boolean => Math.abs(x) <= half && Math.abs(z) <= half;
  return staticTerrain({
    width: FIXTURE_SIZE,
    depth: FIXTURE_SIZE,
    minHeight: 0,
    maxHeight: heightAt(0, -half),
    treeLine: 60,
    arrival: { x: 0, z: 400 },
    heightAt,
    slopeAt: (_x, z) => (clamp(z) >= FIXTURE_VALLEY_Z ? 0 : FIXTURE_SLOPE),
    zoneAt: (x, z): Zone => {
      const h = heightAt(x, z);
      if (h < 5) return 'valley';
      if (h < 60) return 'forest';
      // Fels erst über dem höchsten Punkt des Hangs: inzwischen sind Stationen auf Fels verboten, die Tests bauen bis oben.
      if (h < 260) return 'meadow';
      return 'highAlpine';
    },
    isBuildable: (x, z) => contains(x, z) && x <= 400,
    contains,
  });
}

/** Zustand mit einem Sessellift (Tal → 105 m) und einer roten Piste daneben zurück ins Tal. */
export function createFixtureState(): GameState {
  const state = createInitialState(12345, { balance: 100_000, ticketPrice: 40 });
  state.lifts.push({
    id: 'lift-1',
    type: 'chair4',
    bottom: { x: 0, z: 250 },
    top: { x: 0, z: -150 },
    capacityPerMinute: 20,
    speed: 5,
    builtAt: 0,
    feeder: true,
    usage: createLiftUsage(0),
  });
  state.pistes.push({
    id: 'piste-2',
    points: [
      { x: 30, z: -150 },
      { x: 60, z: 0 },
      { x: 30, z: 240 },
    ],
    difficulty: 'red',
    width: 30,
    builtAt: 0,
    condition: 100,
  });
  state.nextId = 3;
  return state;
}

export function createFixtureGame(): Game {
  return new Game(createFixtureState(), createFixtureTerrain());
}
