import { describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { queueZoneBounds } from '../core/queue-zone';
import { closestPointOnPolyline } from '../core/polyline';
import { stationFrame } from '../core/station-frame';
import { STATION_SPECS } from '../core/station-specs';
import type { GameState, Lift, LiftType } from '../core/state';
import { OPEN_SECONDS } from '../core/day';
import { findBoardingOffer } from './lift-ride';
import { collide, createObstacleField } from './obstacles';
import { pickStart, startOffset, START_ZONE_MARGIN, STATION_FRONT_CLEARANCE } from './start';

const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];

function stateOf(type: LiftType, withPiste: boolean): { state: GameState; lift: Lift } {
  const state = createFixtureState();
  const lift = state.lifts[0] as Lift;
  lift.type = type;
  if (!withPiste) state.pistes = [];
  return { state, lift };
}

/** Lage des Punktes in den Stationskoordinaten der Talstation. */
function stationCoords(lift: Lift, p: { x: number; z: number }): { side: number; along: number } {
  const frame = stationFrame(lift, 'bottom');
  const dx = p.x - frame.center.x;
  const dz = p.z - frame.center.z;
  return { side: dx * frame.right.x + dz * frame.right.z, along: dx * frame.dir.x + dz * frame.dir.z };
}

/** Liegt der Punkt in der Anstell-Zone (Rechteck `queueZoneBounds`) erweitert um `margin`? */
function inZone(lift: Lift, p: { x: number; z: number }, margin: number): boolean {
  const { side, along } = stationCoords(lift, p);
  const b = queueZoneBounds(lift.type, 'bottom', margin);
  return side >= b.side0 && side <= b.side1 && along >= b.along0 && along <= b.along1;
}

describe('Startpunkt des Fahrmodus', () => {
  it('ohne Piste: talwärts hinter der Anstell-Zone auf der Liftachse, Blick bergab', () => {
    const { state, lift } = stateOf('chair4', false);
    const start = pickStart(state, { x: lift.bottom.x, z: lift.bottom.z + 500 });
    const toStation = Math.hypot(start.x - lift.bottom.x, start.z - lift.bottom.z);
    expect(toStation).toBeCloseTo(startOffset(lift.type), 6);
    expect(toStation).toBeGreaterThan(STATION_SPECS[lift.type].length / 2 + STATION_FRONT_CLEARANCE);
    // Blick bergab = von der Bergstation zur Talstation
    expect(Math.cos(start.heading) * (lift.bottom.x - lift.top.x) + Math.sin(start.heading) * (lift.bottom.z - lift.top.z)).toBeGreaterThan(0);
  });

  it('liegt für jeden Lifttyp außerhalb der Anstell-Zone (mit Abstand), mit und ohne Piste', () => {
    for (const type of TYPES) {
      for (const withPiste of [false, true]) {
        const { state, lift } = stateOf(type, withPiste);
        const start = pickStart(state, { x: lift.bottom.x, z: lift.bottom.z + 500 });
        expect(inZone(lift, start, START_ZONE_MARGIN - 0.01), `${type} Piste ${withPiste}`).toBe(false);
      }
    }
  });

  it('mit Piste am Talstation-Ende: der Start steht auf der Piste', () => {
    for (const type of TYPES) {
      const { state, lift } = stateOf(type, true);
      const start = pickStart(state, { x: lift.bottom.x, z: lift.bottom.z + 500 });
      const piste = state.pistes[0]!;
      const near = closestPointOnPolyline(piste.points, start);
      expect(near?.distance ?? Infinity, `${type} Abstand zur Mittellinie`).toBeLessThan(1e-6);
    }
  });

  it('der Start steht frei: kein Hindernis (Halle, Treppe, Technikraum, Stützen) schiebt den Fahrer weg', () => {
    const terrain = createFixtureTerrain();
    for (const type of TYPES) {
      for (const withPiste of [false, true]) {
        const { state, lift } = stateOf(type, withPiste);
        const field = createObstacleField();
        field.refreshStructures(state, terrain);
        const start = pickStart(state, { x: lift.bottom.x, z: lift.bottom.z + 500 });
        const free = collide(field, start, { x: 0, z: 0 });
        expect(free.x, `${type} ${withPiste} x`).toBe(start.x);
        expect(free.z, `${type} ${withPiste} z`).toBe(start.z);
      }
    }
  });

  it('der Start liegt nicht an der Ladelinie: man muss selbst hinfahren', () => {
    const terrain = createFixtureTerrain();
    for (const type of TYPES) {
      const { state, lift } = stateOf(type, false);
      const start = pickStart(state, { x: lift.bottom.x, z: lift.bottom.z + 500 });
      const offer = findBoardingOffer(state, terrain, start, { time: OPEN_SECONDS + 3600, displayTime: 100 });
      expect(offer, `${type}`).toBeNull();
    }
  });

  it('nimmt ohne Zubringer den Ankunftsort mit Blick in Talrichtung', () => {
    const state = createFixtureState();
    for (const lift of state.lifts) lift.feeder = false;
    const start = pickStart(state, { x: 10, z: 20 });
    expect(start.heading).toBeCloseTo(Math.PI / 2, 6);
    expect(Math.hypot(start.x - (state.parking?.position.x ?? 10), start.z - (state.parking?.position.z ?? 20))).toBeLessThan(1e-6);
  });
});
