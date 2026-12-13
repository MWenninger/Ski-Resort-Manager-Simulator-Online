// Der Fahrer kommt über die Schneerampe durch die Wandöffnung bis zur Ladelinie, ohne Stoß und ohne im Boden zu stecken.
// Einsteigen (Taste E) gibt es inzwischen nur auf Rampe und Podest; von dort zieht ihn die Fahrt durch das Drehkreuz.
import { describe, expect, it } from 'vitest';
import { OPEN_SECONDS } from '../core/day';
import { queueRampParts, queueZoneLayout, stationFloorHeight } from '../core/queue-zone';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createLiftUsage, type Lift, type LiftType } from '../core/state';
import { CABLE_OFFSET, LOAD_ALONG, STATION_SPECS, stationFrame, toWorld } from '../core/station-layout';
import { findBoardingOffer } from './lift-ride';
import { createObstacleField, moveAndCollide, structureObstacles } from './obstacles';
import { stationFloorRise } from './station-floor';

const terrain = createFixtureTerrain();
const TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];

function lift(type: LiftType, rotated: boolean): Lift {
  return {
    id: `lift-${type}`,
    type,
    bottom: rotated ? { x: 60, z: 240 } : { x: 100, z: 250 },
    top: rotated ? { x: 220, z: -100 } : { x: 100, z: -150 },
    middle: undefined,
    capacityPerMinute: 300,
    speed: 5,
    builtAt: 0,
    feeder: false,
    usage: createLiftUsage(0),
  };
}

describe('Zufahrt zur Ladelinie', () => {
  for (const type of TYPES) {
    for (const rotated of [false, true]) {
      it(`${type}${rotated ? ' (gedreht)' : ''}: auf der Rampe Angebot, durch die Öffnung zur Ladelinie ohne Stoß, dort kein Angebot`, () => {
        const l = lift(type, rotated);
        const state = createFixtureState();
        state.lifts.push(l);
        const field = createObstacleField();
        field.setStructures(structureObstacles({ lifts: [l], huts: [], garages: [], hotels: [] }, terrain));
        const frame = stationFrame(l, 'bottom');
        const layout = queueZoneLayout(type, 'bottom');
        const gate = (layout.opening[0] + layout.opening[1]) / 2;
        // Von außen seitlich die Rampe hinauf (nur `side` ändert sich), durch die Öffnung, dann zur Ladelinie.
        const route = [
          toWorld(frame, layout.columnSide, gate),
          toWorld(frame, layout.rampTopSide, gate),
          toWorld(frame, CABLE_OFFSET[type], gate),
          toWorld(frame, CABLE_OFFSET[type], LOAD_ALONG[type]),
        ];
        let pos = { x: route[0]!.x, z: route[0]!.z };
        const onRamp = findBoardingOffer(state, terrain, pos, { time: OPEN_SECONDS + 3600, displayTime: 100 });
        expect(onRamp, `${type}: Angebot am Rampenfuß`).not.toBeNull();
        expect(onRamp!.station).toBe('bottom');
        for (const target of route.slice(1)) {
          for (let i = 0; i < 400; i++) {
            const dx = target.x - pos.x;
            const dz = target.z - pos.z;
            const d = Math.hypot(dx, dz);
            if (d < 0.05) break;
            const step = Math.min(d, 3 / 60);
            const r = moveAndCollide(field, pos, { x: (dx / d) * 3, z: (dz / d) * 3 }, step / 3);
            expect(r.hit, `${type}: Stoß auf dem Weg (${r.source})`).toBe(false);
            pos = { x: r.x, z: r.z };
          }
        }
        const offer = findBoardingOffer(state, terrain, pos, { time: OPEN_SECONDS + 3600, displayTime: 100 });
        expect(offer, `${type}: kein Angebot mehr an der Ladelinie`).toBeNull();
      });
    }
  }
});

describe('Bodenhöhe an der Station', () => {
  it('Deck in der Halle, Rampe steigt quer zur Wand von 0 auf Deckhöhe, fern der Station 0', () => {
    for (const type of TYPES) {
      for (const rotated of [false, true]) {
        const l = lift(type, rotated);
        const frame = stationFrame(l, 'bottom');
        const layout = queueZoneLayout(type, 'bottom');
        const parts = queueRampParts(layout)!;
        const deck = stationFloorHeight(type);
        const lifts = [l];
        const at = (side: number, along: number) => toWorld(frame, side, along);
        const rise = (side: number, along: number): number => {
          const p = at(side, along);
          return stationFloorRise(lifts, p.x, p.z);
        };
        const hall = at(CABLE_OFFSET[type], LOAD_ALONG[type]);
        expect(stationFloorRise(lifts, hall.x, hall.z)).toBeCloseTo(deck, 6);
        const { side0: top, side1: foot } = parts.ramp;
        const [a0, a1] = layout.opening;
        const alongs = [a0 + 0.1, (a0 + a1) / 2, a1 - 0.1];
        for (const along of alongs) {
          // Fuß außen auf Geländehöhe, Mitte halbe Deckhöhe, oben (Podest) Deckhöhe: überall in `along` gleich, die Rampe steigt nur seitlich.
          expect(rise(foot - 1e-6, along)).toBeCloseTo(0, 3);
          expect(rise((top + foot) / 2, along)).toBeCloseTo(deck / 2, 3);
          expect(rise(top, along)).toBeCloseTo(deck, 6);
          // Podest und Türschwelle (kurz vor der Wandmitte außen): Deckhöhe, kein Absatz zwischen Halle und Podest.
          expect(rise(parts.landing.side0 + 0.1, along)).toBeCloseTo(deck, 6);
          expect(rise(STATION_SPECS[type].width / 2 + 0.15, along)).toBeCloseTo(deck, 6);
        }
        // Außerhalb der Öffnung (vor und hinter der Rampe) und jenseits des Fußes liegt der Boden auf Geländehöhe.
        expect(rise((top + foot) / 2, a1 + 0.5)).toBeCloseTo(0, 6);
        expect(rise((top + foot) / 2, a0 - 0.5)).toBeCloseTo(0, 6);
        expect(rise(foot + 0.5, (a0 + a1) / 2)).toBeCloseTo(0, 6);
        expect(stationFloorRise(lifts, frame.center.x + 100, frame.center.z + 100)).toBe(0);
        expect(deck).toBeCloseTo(STATION_SPECS[type].deck, 6);
      }
    }
  });

  it('Mittelstation: die Rampe liegt ungespiegelt neben der Wand, Deckhöhe am Podest', () => {
    for (const type of TYPES) {
      const l: Lift = { ...lift(type, false), middle: { x: 100, z: 50 } };
      const frame = stationFrame(l, 'middle');
      const layout = queueZoneLayout(type, 'middle');
      const parts = queueRampParts(layout)!;
      const deck = stationFloorHeight(type);
      const along = layout.gateAlong;
      const p = (side: number) => toWorld(frame, side, along);
      expect(stationFloorRise([l], p(parts.ramp.side0).x, p(parts.ramp.side0).z)).toBeCloseTo(deck, 6);
      expect(stationFloorRise([l], p(parts.ramp.side1 - 1e-6).x, p(parts.ramp.side1 - 1e-6).z)).toBeCloseTo(0, 3);
    }
  });
});
