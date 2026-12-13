// Wächter W2b: Der Fahrer wird beim Aussteigen aus dem Lift nicht in ein Hindernis gesetzt und fährt von dort frei los
// (Bergstation, Mittelstation der Gondel, Talstation der Talfahrt). Vorher stand der Absetzpunkt am Fuß der Ausstiegsrampe, und der
// Weg bergab führte zurück in die Rampe.
import { describe, expect, it } from 'vitest';
import { OPEN_SECONDS } from '../core/day';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createLiftUsage, type GameState, type Lift, type LiftType } from '../core/state';
import { CABLE_OFFSET, LOAD_ALONG, exitRampLayout, queueZoneLayout, stationFrame, toWorld } from '../core/station-layout';
import { findBoardingOffer, requestExit, startRide, stepRide, type Ride, type RideExit } from './lift-ride';
import { RIDER_RADIUS } from './obstacle-tuning';
import { createObstacleField, moveAndCollide, structureObstacles, type Obstacle, type RectObstacle } from './obstacles';

const terrain = createFixtureTerrain();
const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];
const DISPLAY = 12345.6;
const CTX = { time: OPEN_SECONDS + 3600, displayTime: DISPLAY };

function lift(type: LiftType, rotated: boolean): Lift {
  return {
    id: `lift-${type}`,
    type,
    bottom: rotated ? { x: 60, z: 240 } : { x: 100, z: 250 },
    top: rotated ? { x: 220, z: -100 } : { x: 100, z: -150 },
    middle: type === 'gondola' ? (rotated ? { x: 140, z: 70 } : { x: 100, z: 50 }) : undefined,
    capacityPerMinute: 300,
    speed: 5,
    builtAt: 0,
    feeder: false,
    usage: createLiftUsage(0),
  };
}

function rideFrom(state: GameState, l: Lift, which: 'bottom' | 'middle' | 'top'): Ride {
  const frame = stationFrame(l, which);
  // Talfahrt: an der Ladeposition; Tal- und Mittelstation: mitten auf der Rampe (inzwischen nur dort ein Angebot).
  const layout = which === 'top' ? null : queueZoneLayout(l.type, which);
  const spot =
    which === 'top'
      ? toWorld(frame, -CABLE_OFFSET[l.type], -LOAD_ALONG[l.type])
      : layout && layout.hasStair
        ? toWorld(frame, (layout.rampTopSide + layout.columnSide) / 2, layout.gateAlong)
        : toWorld(frame, CABLE_OFFSET[l.type], LOAD_ALONG[l.type]);
  const offer = findBoardingOffer(state, terrain, spot, CTX);
  expect(offer, `Angebot ${l.id}/${which}`).not.toBeNull();
  const ride = startRide(offer!, DISPLAY, spot);
  expect(ride, `Fahrt ${l.id}/${which}`).not.toBeNull();
  return ride!;
}

function distanceTo(rect: RectObstacle, x: number, z: number): number {
  const lu = (x - rect.x) * rect.ux + (z - rect.z) * rect.uz;
  const lv = (x - rect.x) * -rect.uz + (z - rect.z) * rect.ux;
  const eu = Math.abs(lu) - rect.hu;
  const ev = Math.abs(lv) - rect.hv;
  if (eu > 0 || ev > 0) return Math.hypot(Math.max(eu, 0), Math.max(ev, 0));
  return Math.max(eu, ev);
}

/** Setzt den Fahrer an den Ausstieg und lässt ihn 3 s in 1/60-s-Schritten geradeaus weiterrutschen. */
function expectFreeExit(l: Lift, exit: RideExit, label: string): void {
  const obstacles: Obstacle[] = structureObstacles({ lifts: [l], huts: [], garages: [], hotels: [] }, terrain);
  for (const o of obstacles) if (o.kind === 'rect') expect(distanceTo(o, exit.x, exit.z), `${label}: Absetzpunkt vs ${o.tag}`).toBeGreaterThanOrEqual(RIDER_RADIUS - 0.01);
  const field = createObstacleField();
  field.setStructures(obstacles);
  let x = exit.x;
  let z = exit.z;
  let vx = exit.vx;
  let vz = exit.vz;
  // Mindestens ein kleiner Schritt auch bei Tempo 0: bergab rutscht der Fahrer (hier: Blickrichtung mit 3 m/s).
  if (Math.hypot(vx, vz) < 1) {
    vx = Math.cos(exit.heading) * 3;
    vz = Math.sin(exit.heading) * 3;
  }
  for (let i = 0; i < 180; i++) {
    const r = moveAndCollide(field, { x, z }, { x: vx, z: vz }, 1 / 60);
    ({ x, z, vx, vz } = r);
    expect(r.hit, `${label}: Stoß bei Schritt ${i} (${r.source})`).toBe(false);
  }
}

describe('Aussteigen an der Bergstation: geradeaus hinaus', () => {
  for (const type of ['chair4', 'chair6', 'chair8', 'gondola'] as const) {
    for (const rotated of [false, true]) {
      it(`${type}${rotated ? ' (gedreht)' : ''}: Weg ohne Richtungsumkehr nach der Öffnung, Ende in Richtung +side`, () => {
        const l = lift(type, rotated);
        const state = createFixtureState();
        state.lifts.push(l);
        const ride = rideFrom(state, l, 'bottom');
        const points = ride.exitPlan.route.points;
        const end = stepRide(ride, DISPLAY + 1000).exit;
        expect(end?.kind).toBe('top');
        const frame = stationFrame(l, 'top');
        // Nach der Wand (letzte zwei Teilstücke: Podest, Rampe) läuft der Weg nur noch in Richtung +side, ohne Umkehr oder Abbiegen.
        for (const k of [points.length - 2, points.length - 1]) {
          const a = points[k - 1]!;
          const b = points[k]!;
          const len = Math.hypot(b.x - a.x, b.z - a.z);
          expect(len).toBeGreaterThan(0.5);
          expect(((b.x - a.x) * frame.right.x + (b.z - a.z) * frame.right.z) / len).toBeCloseTo(1, 6);
        }
        // Blickrichtung am Ende: quer zur Wand nach außen (+side = rechts der Fahrtrichtung).
        expect(Math.cos(end!.heading)).toBeCloseTo(frame.right.x, 6);
        expect(Math.sin(end!.heading)).toBeCloseTo(frame.right.z, 6);
        // Das Anfangstempo zeigt in dieselbe Richtung.
        expect(end!.vx * frame.right.x + end!.vz * frame.right.z).toBeCloseTo(end!.speed, 6);
        // Der Absetzpunkt liegt außerhalb der Wand auf Höhe der Öffnung (`along` im Bereich der Öffnung, `side` am Rampenfuß).
        const ramp = exitRampLayout(type);
        const dx = end!.x - frame.center.x;
        const dz = end!.z - frame.center.z;
        const side = dx * frame.right.x + dz * frame.right.z;
        const along = dx * frame.dir.x + dz * frame.dir.z;
        expect(side).toBeCloseTo(ramp.side1, 6);
        expect(along).toBeGreaterThan(ramp.opening[0]);
        expect(along).toBeLessThan(ramp.opening[1]);
      });
    }
  }
});

describe('Aussteigen: Absetzpunkt frei, Weg bergab frei', () => {
  for (const type of TYPES) {
    for (const rotated of [false, true]) {
      it(`${type}${rotated ? ' (gedreht)' : ''}: Bergstation${type === 'gondola' ? ', Mittelstation, Talfahrt' : ''}`, () => {
        const l = lift(type, rotated);
        const state = createFixtureState();
        state.lifts.push(l);
        const top = stepRide(rideFrom(state, l, 'bottom'), DISPLAY + 1000).exit;
        expect(top?.kind).toBe('top');
        expectFreeExit(l, top!, `${type} Bergstation`);
        if (type !== 'gondola') return;

        const ride = rideFrom(state, l, 'bottom');
        const mid = ride.middle!;
        expect(requestExit(ride, (mid.from + mid.at) / 2)).toBe(true);
        const middle = stepRide(ride, DISPLAY + 1000).exit;
        expect(middle?.kind).toBe('middle');
        expectFreeExit(l, middle!, 'Mittelstation');

        const down = stepRide(rideFrom(state, l, 'top'), DISPLAY + 1000).exit;
        expect(down?.kind).toBe('bottom');
        expectFreeExit(l, down!, 'Talfahrt');
      });
    }
  }
});
