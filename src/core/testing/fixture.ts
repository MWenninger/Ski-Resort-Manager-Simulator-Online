// Gemeinsames Test-Fixture: ein einfacher Hang mit einem Lift und einer Piste.
// Nur für Tests. Kein Zufall, keine Abhängigkeit von src/terrain/.
import { Game } from '../game';
import { createInitialState } from '../initial-state';
import { createLiftUsage, type GameState } from '../state';
import type { Terrain, Zone } from '../terrain';

/** Kantenlänge der Fixture-Karte in Metern. */
export const FIXTURE_SIZE = 1000;
/** Ab hier (z ≥ VALLEY_Z) ist der Talboden flach auf Höhe 0. */
export const FIXTURE_VALLEY_Z = 200;
/** Gleichmäßige Steigung des Hangs Richtung -z: 30 % (rote Piste). */
export const FIXTURE_SLOPE = 0.3;

/** Testgelände als Formel: alles außer der Änderungsschicht (Terraforming). */
export type AnalyticTerrain = Omit<Terrain, 'revision' | 'baseHeightAt' | 'setDeltas' | 'withDeltas'>;

/**
 * Ergänzt ein Formel-Testgelände um den Vertrag der Änderungsschicht: Es bleibt unveränderlich (Revision 0,
 * Basis = Höhe). Eine leere Schicht wird angenommen, Änderungen lösen einen Fehler aus (Terraforming nur auf dem
 * Raster-Gelände aus src/terrain/).
 */
export function staticTerrain(terrain: AnalyticTerrain): Terrain {
  const reject = (deltas: Readonly<Record<string, number>>): void => {
    if (Object.keys(deltas).length > 0) throw new Error('Testgelände ohne Änderungsschicht');
  };
  const result: Terrain = {
    ...terrain,
    revision: 0,
    baseHeightAt: terrain.heightAt,
    setDeltas: (deltas) => reject(deltas),
    withDeltas: (deltas) => {
      reject(deltas);
      return result;
    },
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
