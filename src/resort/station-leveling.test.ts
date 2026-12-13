import { describe, expect, it } from 'vitest';
import { liftRidePath, riderPoint } from '../core/geometry';
import { createLand } from '../core/land';
import type { LiftType, Vec2 } from '../core/state';
import { STATION_SPECS } from '../core/station-specs';
import { stationFrame } from '../core/station-layout';
import type { Terrain, Zone } from '../core/terrain';
import { TERRAIN_GRID_STEP, TERRAIN_MAP_DEPTH, TERRAIN_MAP_WIDTH, deltaAt } from '../core/terrain-edits';
import { MESH_STEP, meshHeightAt } from '../terrain/mesh-grid';
import { createInitialState } from '../core/initial-state';
import { STATION_MAX_CUT, STATION_MAX_FILL } from './rules';
import {
  LEVEL_TOO_STEEP_REASON,
  VEHICLE_DROP,
  levelObstacles,
  planLiftLeveling,
  planStationLeveling,
  previewLiftLeveling,
  stationConflict,
  type LevelStation,
  type StationLevelPlan,
  type StationLevelResult,
} from './station-leveling';

// Herrichtung des Geländes unter Seilbahnstationen: Rechenkern auf gleichmäßigen Rampen mit echter
// Änderungsschicht (bilinear wie das Gelände aus src/terrain/), damit Mesh und Fahrlinie danach geprüft werden können.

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

/** Lift 600 m bergauf, Talstation bei z = 304 (zwischen den Rasterpunkten). */
const liftOf = (type: LiftType): { type: LiftType; bottom: Vec2; top: Vec2 } => ({ type, bottom: { x: 3, z: 304 }, top: { x: 3, z: -296 } });

function planned(result: StationLevelResult): Extract<StationLevelResult, { kind: 'plan' }> {
  if (result.kind !== 'plan') throw new Error(`keine Herrichtung: ${result.kind === 'skip' ? result.reason : 'nicht nötig'}`);
  return result;
}

/** Leere Welt mit Startland (Grundkarte) und Änderungsschicht ohne Änderungen. */
function emptyWorld(): Parameters<typeof planLiftLeveling>[1] {
  const state = createInitialState(1, { balance: 0, ticketPrice: 40 });
  return { ...state, lifts: [], pistes: [], huts: [], garages: [], hotels: [] };
}

/** Wendet die Herrichtung beider Stationen über `planLiftLeveling` an (mit Prüfung) und liefert Gelände und Pläne. */
function levelLift(slope: number, type: LiftType): { after: Terrain; plans: Partial<Record<LevelStation, StationLevelPlan>>; results: Record<string, string> } {
  const before = rampTerrain(slope);
  const lift = { id: 'neu', ...liftOf(type) };
  const result = planLiftLeveling(before, emptyWorld(), lift);
  const plans: Partial<Record<LevelStation, StationLevelPlan>> = {};
  const results: Record<string, string> = {};
  for (const s of result.stations) {
    results[s.which] = s.result;
    if (s.plan) plans[s.which] = s.plan;
  }
  return { after: rampTerrain(slope, result.changes), plans, results };
}

describe('Herrichtung der Stationen: Rechenkern', () => {
  it('ebenes Gelände: nichts zu tun; Schlepplift nie, auch auf 60 %', () => {
    for (const type of CABLE_TYPES) for (const which of ['bottom', 'top'] as LevelStation[]) expect(planStationLeveling(rampTerrain(0), liftOf(type), which).kind).toBe('none');
    expect(planStationLeveling(rampTerrain(0.6), liftOf('drag'), 'bottom').kind).toBe('none');
  });

  it('flacher Hang (5 %): kleine Angleichung, Schnitt und Auftrag je unter 2 m, Stationsmitte bleibt fast auf ihrer Höhe', () => {
    for (const type of CABLE_TYPES) {
      for (const which of ['bottom', 'top'] as LevelStation[]) {
        const plan = planned(planStationLeveling(rampTerrain(0.05), liftOf(type), which));
        expect(plan.maxCut).toBeLessThan(2);
        expect(plan.maxFill).toBeLessThan(2);
        expect(plan.maxFill).toBeGreaterThan(0);
        expect(Math.abs(plan.centerDrop)).toBeLessThan(0.3);
      }
    }
  });

  it('Beispielhänge 20/40/60 %: Einschnitt bergseitig, Auftrag talseitig höchstens STATION_MAX_FILL', () => {
    for (const slope of [0.2, 0.4, 0.6]) {
      for (const type of CABLE_TYPES) {
        for (const which of ['bottom', 'top'] as LevelStation[]) {
          const plan = planned(planStationLeveling(rampTerrain(slope), liftOf(type), which));
          expect(plan.maxFill).toBeLessThanOrEqual(STATION_MAX_FILL + 0.05);
          expect(plan.maxCut).toBeLessThanOrEqual(STATION_MAX_CUT);
          expect(plan.cutVolume).toBeGreaterThan(0);
          expect(plan.fillVolume).toBeGreaterThan(0);
          // Die Ebene liegt in der Höhe der Station oder tiefer (mehr Einschnitt, wenn der Auftrag gekappt wird).
          expect(plan.centerDrop).toBeGreaterThan(-0.5);
        }
      }
    }
  });

  for (const type of CABLE_TYPES) {
    for (const slope of [0.2, 0.4, 0.6]) {
      it(`${type} auf ${slope * 100} %: beide Stationen hergerichtet, Halle eben, Fahrzeuge frei, Lift baubar, Böschung glatt`, () => {
        const lift = liftOf(type);
        const { after, plans, results } = levelLift(slope, type);
        expect(results).toEqual({ bottom: 'leveled', top: 'leveled' });
        const spec = STATION_SPECS[type];
        for (const which of ['bottom', 'top'] as LevelStation[]) {
          const plan = plans[which];
          if (!plan) throw new Error('Plan fehlt');
          // Halle eben auf der Herrichtungsebene (Rundung der Schicht 0,1 m), Deck und Fahrzeuge frei.
          const frame = stationFrame(lift, which);
          const c = frame.center;
          expect(Math.abs(after.heightAt(c.x, c.z) - plan.height)).toBeLessThanOrEqual(0.06);
          expect(stationConflict(after, lift, which)).toBeLessThan(0);
          for (let side = -spec.width / 2; side <= spec.width / 2; side += 1) {
            for (let along = -spec.length / 2; along <= spec.length / 2; along += 1) {
              const x = c.x + frame.right.x * side + frame.dir.x * along;
              const z = c.z + frame.right.z * side + frame.dir.z * along;
              expect(Math.abs(after.heightAt(x, z) - plan.height)).toBeLessThanOrEqual(0.06);
              // Auch das sichtbare 20-m-Mesh liegt unter der ganzen Halle auf der Ebene; an der Bergstation ist der ebene Rand nur
              // `LEVEL_TOP_FLAT_MARGIN` breit, das grobe Mesh weicht dort an den Hallenecken etwas ab (der Sockel deckt es ab).
              expect(Math.abs(meshHeightAt(after, x, z) - plan.height)).toBeLessThanOrEqual(which === 'top' ? 0.65 : 0.1);
            }
          }
        }
        // Der Lift bleibt baubar; Fahrzeuge in den ersten und letzten 60 m über dem sichtbaren Gelände.
        const path = liftRidePath(after, lift);
        for (let d = 0; d <= 60; d += 0.5) {
          for (const progress of [d / path.length, 1 - d / path.length]) {
            const p = riderPoint(path, progress);
            expect(p.y - VEHICLE_DROP[type] - meshHeightAt(after, p.x, p.z)).toBeGreaterThan(0);
          }
        }
        // Böschung glatt: Mesh-Knoten (20 m) um beide Stationen höchstens 0,9 steil (`MAX_BUILD_SLOPE`), ohne Stufen: die
        // Neigung springt zwischen zwei Nachbarstücken höchstens um den Hang selbst (Kante der waagerechten Ebene) plus 0,4.
        for (const z0 of [300, -300]) {
          for (let x = -180; x <= 180; x += MESH_STEP) {
            let prevSlope: number | null = null;
            for (let z = z0 - 180; z <= z0 + 180; z += MESH_STEP) {
              const s = (after.heightAt(x, z) - after.heightAt(x, z + MESH_STEP)) / MESH_STEP;
              expect(Math.abs(s)).toBeLessThanOrEqual(0.9);
              if (prevSlope !== null) expect(Math.abs(s - prevSlope)).toBeLessThanOrEqual(slope + 0.4);
              prevSlope = s;
            }
          }
        }
      });
    }
  }

  it('Bau-Vorschau: im Flachen (1 %) kein Hinweis, auf 20 % beide Stationen mit Einschnitt und Aufschüttung, Ebene und Böschungsrand', () => {
    const lift = { id: 'vorschau', ...liftOf('chair8') };
    expect(previewLiftLeveling(rampTerrain(0.01), emptyWorld(), lift)).toEqual({ stations: [], details: [], outlines: [] });
    const preview = previewLiftLeveling(rampTerrain(0.2), emptyWorld(), lift);
    expect(preview.stations).toEqual(['bottom', 'top']);
    expect(preview.outlines).toHaveLength(4);
    for (const d of preview.details) expect(d.maxCut > 1 && d.maxFill > 1).toBe(true);
  });

  it('Mittelstation einer Gondel auf 40 % wird hergerichtet (Anstell-Zone und Ausstieg)', () => {
    const lift = { id: 'neu', type: 'gondola' as LiftType, bottom: { x: 0, z: 600 }, middle: { x: 0, z: 0 }, top: { x: 0, z: -600 } };
    const result = planLiftLeveling(rampTerrain(0.4), emptyWorld(), lift);
    expect(result.stations.map((s) => s.result)).toEqual(['leveled', 'leveled', 'leveled']);
    const middle = result.stations[1]?.plan;
    expect(middle && middle.maxFill > 0 && middle.maxCut > 0).toBe(true);
  });

  it('kurzer Lift (150 m) auf 40 %: Bereiche überschneiden sich, beide Stationen werden hergerichtet', () => {
    const lift = { id: 'neu', type: 'chair4' as LiftType, bottom: { x: 3, z: 74 }, top: { x: 3, z: -76 } };
    const before = rampTerrain(0.4);
    const result = planLiftLeveling(before, emptyWorld(), lift);
    expect(result.stations.map((s) => s.result)).toEqual(['leveled', 'leveled']);
    const after = rampTerrain(0.4, result.changes);
    for (const which of ['bottom', 'top'] as LevelStation[]) expect(stationConflict(after, lift, which)).toBeLessThan(0);
  });

  it('zu steil für den Einschnitt, fremdes Land, Fels oder eine Anlage im Bereich: keine Herrichtung (ganz oder gar nicht)', () => {
    expect(planStationLeveling(rampTerrain(0.9), liftOf('chair8'), 'bottom')).toEqual({ kind: 'skip', which: 'bottom', reason: LEVEL_TOO_STEEP_REASON });
    const lift = { type: 'chair8' as LiftType, bottom: { x: 1960, z: 300 }, top: { x: 1960, z: -300 } };
    // Grundkarte reicht bis x = 2.000; die Böschung ragt in den ungekauften Block.
    const land = planStationLeveling(rampTerrain(0.4), lift, 'bottom', { land: createLand() });
    expect(land).toEqual({ kind: 'skip', which: 'bottom', reason: 'fremdes Land' });
    // Fels ab 1.000 m Höhe (z ≈ 333 bei 60 %): die Talstation bei z = 300 liegt knapp darüber im Bereich.
    const rock = planStationLeveling(rampTerrain(0.6, {}, 1000), liftOf('chair8'), 'bottom');
    expect(rock.kind === 'skip' && rock.reason).toBe('Fels');
    // Hütte 40 m neben der Talstation.
    const world = { lifts: [], pistes: [], huts: [{ id: 'h', position: { x: 40, z: 300 } }], garages: [], hotels: [], parking: undefined };
    const obstacles = levelObstacles(world as unknown as Parameters<typeof levelObstacles>[0]);
    const hut = planStationLeveling(rampTerrain(0.4), liftOf('chair8'), 'bottom', { obstacles });
    expect(hut.kind === 'skip' && hut.reason).toBe('Anlage im Bereich');
  });
});
