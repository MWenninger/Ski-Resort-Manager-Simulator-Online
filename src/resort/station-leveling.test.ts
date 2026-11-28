import { describe, expect, it } from 'vitest';
import { liftRidePath, riderPoint } from '../core/geometry';
import { createLand } from '../core/land';
import type { LiftType, Vec2 } from '../core/state';
import { STATION_SPECS } from '../core/station-specs';
import { stationFrame } from '../core/station-layout';
import type { Terrain, Zone } from '../core/terrain';
import { TERRAIN_GRID_STEP, TERRAIN_MAP_DEPTH, TERRAIN_MAP_WIDTH, applyDeltas, deltaAt } from '../core/terrain-edits';
import { MESH_STEP, meshHeightAt } from '../terrain/mesh-grid';
import {
  LEVEL_TARGET_MARGIN,
  VEHICLE_DROP,
  levelObstacles,
  levelTriggerSlope,
  planStationLeveling,
  stationConflict,
  type LevelStation,
  type StationLevelResult,
} from './station-leveling';

// Ebnen steiler Stationshänge: Rechenkern auf gleichmäßigen Rampen mit echter Änderungsschicht
// (bilinear wie das Gelände aus src/terrain/), damit Mesh und Fahrlinie nach dem Ebnen geprüft werden können.

const CABLE_TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];
const HALF_W = TERRAIN_MAP_WIDTH / 2;
const HALF_D = TERRAIN_MAP_DEPTH / 2;

/** Rampe über die ganze Karte (Höhe steigt mit `slope` nach −z) mit Änderungsschicht; `rockAbove`: Fels ab dieser Höhe. */
function rampTerrain(slope: number, deltas: Readonly<Record<string, number>> = {}, rockAbove = Infinity, revision = 0): Terrain {
  const base = (_x: number, z: number): number => (HALF_D - Math.max(-HALF_D, Math.min(HALF_D, z))) * slope;
  const delta = (x: number, z: number): number => {
    const fx = (Math.max(-HALF_W, Math.min(HALF_W, x)) + HALF_W) / TERRAIN_GRID_STEP;
    const fz = (Math.max(-HALF_D, Math.min(HALF_D, z)) + HALF_D) / TERRAIN_GRID_STEP;
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const d00 = deltaAt(deltas, i, j);
    const d10 = deltaAt(deltas, i + 1, j);
    const d01 = deltaAt(deltas, i, j + 1);
    const d11 = deltaAt(deltas, i + 1, j + 1);
    return (d00 * (1 - tx) + d10 * tx) * (1 - tz) + (d01 * (1 - tx) + d11 * tx) * tz;
  };
  const heightAt = (x: number, z: number): number => base(x, z) + delta(x, z);
  const slopeAt = (x: number, z: number): number => {
    const e = TERRAIN_GRID_STEP;
    return Math.hypot(heightAt(x + e, z) - heightAt(x - e, z), heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
  };
  const contains = (x: number, z: number): boolean => Math.abs(x) <= HALF_W && Math.abs(z) <= HALF_D;
  const terrain: Terrain = {
    width: TERRAIN_MAP_WIDTH,
    depth: TERRAIN_MAP_DEPTH,
    minHeight: 0,
    maxHeight: TERRAIN_MAP_DEPTH * slope,
    treeLine: 1e9,
    arrival: { x: 0, z: HALF_D },
    revision,
    heightAt,
    baseHeightAt: base,
    slopeAt,
    zoneAt: (x, z): Zone => (base(x, z) >= rockAbove ? 'highAlpine' : 'meadow'),
    isBuildable: (x, z) => contains(x, z) && slopeAt(x, z) <= 0.9,
    contains,
    setDeltas: () => {
      throw new Error('nur withDeltas');
    },
    withDeltas: (next, rev) => rampTerrain(slope, next, rockAbove, rev ?? revision + 1),
  };
  return terrain;
}

/** Lift 600 m bergauf, Talstation bei z = 304 (zwischen den Rasterpunkten: die Mitte sinkt beim Abtrag mit). */
const liftOf = (type: LiftType): { type: LiftType; bottom: Vec2; top: Vec2 } => ({ type, bottom: { x: 3, z: 304 }, top: { x: 3, z: -296 } });

function planned(result: StationLevelResult): Extract<StationLevelResult, { kind: 'plan' }> {
  if (result.kind !== 'plan') throw new Error(`keine Ebnung: ${result.kind === 'skip' ? result.reason : 'nicht nötig'}`);
  return result;
}

describe('Ebnen steiler Stationshänge: Rechenkern', () => {
  it('Schwellen je Lifttyp liegen über normalen Hängen (≥ 47 %), die Gondel erst an der Stationsgrenze 60 %', () => {
    const slopes = Object.fromEntries(CABLE_TYPES.map((t) => [t, Math.round(levelTriggerSlope(t) * 1000) / 1000]));
    expect(slopes).toEqual({ chair4: 0.59, chair6: 0.536, chair8: 0.472, gondola: 0.603 });
    expect(levelTriggerSlope('drag')).toBe(Infinity);
  });

  it('Hang mit 30 % und 45 %: keine Ebnung, auch nicht beim Schlepplift auf 60 %', () => {
    for (const slope of [0.3, 0.45]) {
      const terrain = rampTerrain(slope);
      for (const type of CABLE_TYPES) {
        for (const which of ['bottom', 'top'] as LevelStation[]) expect(planStationLeveling(terrain, liftOf(type), which).kind).toBe('none');
      }
    }
    expect(planStationLeveling(rampTerrain(0.6), liftOf('drag'), 'bottom').kind).toBe('none');
  });

  it('Gondel auf 60 %: ohne Ebnung frei (Deck und Kabine haben dort noch Luft)', () => {
    for (const which of ['bottom', 'top'] as LevelStation[]) {
      expect(planStationLeveling(rampTerrain(0.6), liftOf('gondola'), which).kind).toBe('none');
      expect(stationConflict(rampTerrain(0.6), liftOf('gondola'), which)).toBeLessThan(0);
    }
  });

  for (const type of CABLE_TYPES) {
    // Sessel auf 60 % (Stationsgrenze), die Gondel braucht erst darüber eine Ebnung (Kuppe, Hallenstirn steiler als die Mitte): 65 %.
    const slope = type === 'gondola' ? 0.65 : 0.6;
    it(`${type} auf ${slope * 100} %: Station geebnet, danach frei an Deck, Hallenstirn und Fahrzeugen, Böschung glatt`, () => {
      const before = rampTerrain(slope);
      const lift = liftOf(type);
      let deltas: Record<string, number> = {};
      const drops: Partial<Record<LevelStation, number>> = {};
      for (const which of ['bottom', 'top'] as LevelStation[]) {
        const plan = planned(planStationLeveling(before, lift, which));
        drops[which] = plan.centerDrop;
        // Nur Abtrag.
        expect(Object.values(plan.changes).every((v) => v < 0)).toBe(true);
        expect(plan.planeSlope).toBeLessThan(slope);
        expect(plan.berm).toBeGreaterThanOrEqual(2 * MESH_STEP);
        const applied = applyDeltas(deltas, plan.changes);
        if (!applied.ok) throw new Error(applied.reason);
        deltas = applied.deltas;
      }
      const after = rampTerrain(slope, deltas);
      const spec = STATION_SPECS[type];
      for (const which of ['bottom', 'top'] as LevelStation[]) {
        // Stationsmitte sinkt höchstens um den geplanten Betrag (Rundung der Schicht 0,1 m), Konflikt nachher mit Luft.
        const c = stationFrame(lift, which).center;
        expect(Math.abs(before.heightAt(c.x, c.z) - (drops[which] ?? 0) - after.heightAt(c.x, c.z))).toBeLessThanOrEqual(0.05);
        expect(stationConflict(after, lift, which)).toBeLessThanOrEqual(-LEVEL_TARGET_MARGIN + 0.1);
        // Sichtbares Mesh unter der ganzen Halle unter dem Deck.
        const frame = stationFrame(lift, which);
        const h0 = after.heightAt(c.x, c.z);
        for (let side = -spec.width / 2; side <= spec.width / 2; side += 1) {
          for (let along = -spec.length / 2; along <= spec.length / 2; along += 1) {
            const x = c.x + frame.right.x * side + frame.dir.x * along;
            const z = c.z + frame.right.z * side + frame.dir.z * along;
            expect(meshHeightAt(after, x, z) - h0).toBeLessThan(spec.deck);
          }
        }
      }
      // Fahrzeuge in den ersten und letzten 60 m über dem sichtbaren Gelände.
      const path = liftRidePath(after, lift);
      for (let d = 0; d <= 60; d += 0.5) {
        for (const progress of [d / path.length, 1 - d / path.length]) {
          const p = riderPoint(path, progress);
          expect(p.y - VEHICLE_DROP[type] - meshHeightAt(after, p.x, p.z)).toBeGreaterThan(0);
        }
      }
      // Böschung glatt: Mesh-Knoten (20 m) um beide Stationen ohne Stufen: Neigung zwischen Nachbarn höchstens 0,9
      // (`MAX_BUILD_SLOPE`), Änderung der Neigung zwischen zwei Nachbarstücken höchstens 0,4 (eine Stufe wäre ein Sprung um mehr als 1).
      for (const z0 of [300, -300]) {
        for (let x = -160; x <= 160; x += MESH_STEP) {
          let prevSlope: number | null = null;
          for (let z = z0 - 160; z <= z0 + 160; z += MESH_STEP) {
            const slope = (after.heightAt(x, z) - after.heightAt(x, z + MESH_STEP)) / MESH_STEP;
            expect(Math.abs(slope)).toBeLessThanOrEqual(0.9);
            if (prevSlope !== null) expect(Math.abs(slope - prevSlope)).toBeLessThanOrEqual(0.4);
            prevSlope = slope;
          }
        }
      }
    });
  }

  it('Mittelstation einer Gondel auf 65 % wird geebnet', () => {
    const lift = { type: 'gondola' as LiftType, bottom: { x: 0, z: 600 }, middle: { x: 0, z: 0 }, top: { x: 0, z: -600 } };
    expect(planStationLeveling(rampTerrain(0.65), lift, 'middle').kind).toBe('plan');
  });

  it('fremdes Land, Fels oder eine Anlage im Bereich: keine Ebnung (ganz oder gar nicht)', () => {
    const lift = { type: 'chair8' as LiftType, bottom: { x: 1960, z: 300 }, top: { x: 1960, z: -300 } };
    // Grundkarte reicht bis x = 2.000; die Böschung ragt in den ungekauften Block.
    const land = planStationLeveling(rampTerrain(0.6), lift, 'bottom', { land: createLand() });
    expect(land).toEqual({ kind: 'skip', which: 'bottom', reason: 'fremdes Land' });
    // Fels ab 1.000 m Höhe (z ≈ 333): die Talstation bei z = 300 liegt knapp darüber im Bereich.
    const rock = planStationLeveling(rampTerrain(0.6, {}, 1000), liftOf('chair8'), 'bottom');
    expect(rock.kind === 'skip' && rock.reason).toBe('Fels');
    // Hütte 40 m neben der Talstation.
    const world = { lifts: [], pistes: [], huts: [{ id: 'h', position: { x: 40, z: 300 } }], garages: [], hotels: [], parking: undefined };
    const obstacles = levelObstacles(world as unknown as Parameters<typeof levelObstacles>[0]);
    const hut = planStationLeveling(rampTerrain(0.6), liftOf('chair8'), 'bottom', { obstacles });
    expect(hut.kind === 'skip' && hut.reason).toBe('Anlage im Bereich');
  });
});
