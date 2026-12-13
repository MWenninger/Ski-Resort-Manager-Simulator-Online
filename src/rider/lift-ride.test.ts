import { describe, expect, it } from 'vitest';
import { carrierPosition, liftCarrierSetup, nextBoarding } from '../core/carrier-motion';
import { OPEN_SECONDS } from '../core/day';
import { liftRidePath, riderPoint } from '../core/geometry';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createLiftUsage, type GameState, type Lift } from '../core/state';
import { EXIT_DRAG_GLIDE, LOAD_ALONG, queueAccessBounds, queueZoneLayout, SEAT_CUSHION_HEIGHT, SEAT_WIDTH, SEATS_PER_CARRIER, STATION_SPECS, CABLE_OFFSET, stationFrame, toWorld } from '../core/station-layout';
import {
  BOARDING_LOCK_FROM,
  CLOSING_SOON_FROM,
  EXIT_SPEED,
  BOARD_BLEND,
  MIN_BOARD_WAIT,
  RIDER_SEAT_SINK,
  BOARD_REACH,
  abortRide,
  findBoardingOffer,
  isRideValid,
  nextArrival,
  requestExit,
  startRide,
  stepRide,
  type BoardingContext,
  type BoardingOffer,
  type Ride,
} from './lift-ride';

const terrain = createFixtureTerrain();
/** 9:30 Uhr des ersten Tages: Betrieb. */
const OPEN_TIME = OPEN_SECONDS + 3600;
const DISPLAY = 12345.6;

function ctx(time = OPEN_TIME, displayTime = DISPLAY): BoardingContext {
  return { time, displayTime };
}

function gondola(id: string, extra: Partial<Lift> = {}): Lift {
  return {
    id,
    type: 'gondola',
    bottom: { x: 100, z: 250 },
    top: { x: 100, z: -150 },
    capacityPerMinute: 300,
    speed: 6,
    builtAt: 0,
    feeder: false,
    usage: createLiftUsage(0),
    ...extra,
  };
}

function dragLift(): Lift {
  return {
    id: 'drag-1',
    type: 'drag',
    bottom: { x: -100, z: 250 },
    top: { x: -100, z: -50 },
    capacityPerMinute: 600,
    speed: 3,
    builtAt: 0,
    feeder: false,
    usage: createLiftUsage(0),
  };
}

function stateWith(...lifts: Lift[]): GameState {
  const state = createFixtureState();
  state.lifts.push(...lifts);
  return state;
}

/**
 * Stelle, an der der Fahrer E drückt: an Tal- und Mittelstation mitten auf der Rampe (inzwischen), bei der Talfahrt eine
 * halbe Armlänge vor der Ladeposition am linken Strang, beim Schlepplift (ohne Rampe) vor der Ladeposition.
 */
function outsideWall(lift: Lift, which: 'bottom' | 'middle' | 'top'): { x: number; z: number } {
  const frame = stationFrame(lift, which);
  const type = lift.type;
  if (which === 'top') return toWorld(frame, -CABLE_OFFSET[type], -LOAD_ALONG[type] - 0.5);
  const layout = queueZoneLayout(type, which);
  if (!layout.hasStair) return toWorld(frame, CABLE_OFFSET[type], LOAD_ALONG[type] - 0.5);
  return toWorld(frame, (layout.rampTopSide + layout.columnSide) / 2, layout.gateAlong);
}

function offerFor(state: GameState, lift: Lift, which: 'bottom' | 'middle' | 'top', c = ctx()): BoardingOffer {
  const offer = findBoardingOffer(state, terrain, outsideWall(lift, which), c);
  expect(offer, `Angebot an ${lift.id}/${which}`).not.toBeNull();
  return offer as BoardingOffer;
}

function rideFor(state: GameState, lift: Lift, which: 'bottom' | 'middle' | 'top', displayTime = DISPLAY): Ride {
  const offer = offerFor(state, lift, which, ctx(OPEN_TIME, displayTime));
  const ride = startRide(offer, displayTime, outsideWall(lift, which));
  expect(ride).not.toBeNull();
  return ride as Ride;
}

/** Zeiten, zu denen die Fahrt auf dem Fahrzeug sitzt: von der Ankunft bis kurz vor dem Ausstieg. */
function ridingTimes(ride: Ride, step = 0.37): number[] {
  const out: number[] = [];
  for (let t = ride.boardAt; t < ride.exitPlan.at - 1e-6; t += step) out.push(t);
  return out;
}

describe('Einstiegsangebot', () => {
  it('liegt an der Talstation nur auf Rampe und Podest (inzwischen), nicht mehr an der Ladelinie', () => {
    const state = createFixtureState();
    const lift = state.lifts[0] as Lift;
    const frame = stationFrame(lift, 'bottom');
    const type = lift.type;
    const at = (side: number, along: number) => toWorld(frame, side, along);
    const zone = queueAccessBounds(type, 'bottom')!;
    const layout = queueZoneLayout(type, 'bottom');
    // auf Rampenfuß, Rampenmitte, Podest und knapp neben der Rampe (Rand 0,5 m)
    for (const side of [zone.side1, (zone.side0 + zone.side1) / 2, zone.side0 + 0.1, zone.side1 + 0.4]) {
      expect(findBoardingOffer(state, terrain, at(side, layout.gateAlong), ctx()), `side ${side}`).not.toBeNull();
    }
    // nicht mehr an der Ladelinie in der Halle, nicht in der Reihe der Wartenden, nicht seitlich daneben
    expect(findBoardingOffer(state, terrain, at(CABLE_OFFSET[type], LOAD_ALONG[type]), ctx())).toBeNull();
    expect(findBoardingOffer(state, terrain, at(zone.side1 + 3, layout.gateAlong), ctx())).toBeNull();
    expect(findBoardingOffer(state, terrain, at((zone.side0 + zone.side1) / 2, zone.along1 + 1), ctx())).toBeNull();
    const halfLength = STATION_SPECS[type].length / 2;
    expect(findBoardingOffer(state, terrain, at(0, -halfLength - 5), ctx())).toBeNull();
    expect(findBoardingOffer(state, terrain, { x: 300, z: 300 }, ctx())).toBeNull();
  });

  it('Schlepplift (ohne Rampe): weiter höchstens BOARD_REACH von der Ladeposition', () => {
    const drag = dragLift();
    const state = stateWith(drag);
    const frame = stationFrame(drag, 'bottom');
    const at = (side: number, along: number) => toWorld(frame, side, along);
    expect(findBoardingOffer(state, terrain, at(CABLE_OFFSET.drag + BOARD_REACH - 0.1, LOAD_ALONG.drag), ctx())?.liftId).toBe('drag-1');
    expect(findBoardingOffer(state, terrain, at(CABLE_OFFSET.drag + BOARD_REACH + 0.5, LOAD_ALONG.drag), ctx())).toBeNull();
  });

  it('nennt Lift, Station, Abschnitt und Schlangen-Id', () => {
    const state = stateWith(gondola('g1', { middle: { x: 100, z: 50 } }));
    const g = state.lifts[1] as Lift;
    const bottom = offerFor(state, g, 'bottom');
    expect(bottom).toMatchObject({ liftId: 'g1', sectionId: 'g1', section: 'main', station: 'bottom', open: true, reason: 'ok' });
    const middle = offerFor(state, g, 'middle');
    expect(middle).toMatchObject({ liftId: 'g1', sectionId: 'g1:middle', section: 'main', station: 'middle' });
    const top = offerFor(state, g, 'top');
    expect(top).toMatchObject({ liftId: 'g1', sectionId: 'g1:down', section: 'down', station: 'top' });
    expect(bottom.nextIn).toBeGreaterThan(0);
  });

  it('bietet die Talfahrt nur bei Gondeln mit erlaubter Talfahrt, Mittelstation nur bei Gondeln', () => {
    const state = stateWith(gondola('g1', { descentAllowed: false }), dragLift());
    const g = state.lifts[1] as Lift;
    expect(findBoardingOffer(state, terrain, outsideWall(g, 'top'), ctx())).toBeNull();
    const chair = state.lifts[0] as Lift;
    expect(findBoardingOffer(state, terrain, outsideWall(chair, 'top'), ctx())).toBeNull();
    const drag = state.lifts[2] as Lift;
    expect(findBoardingOffer(state, terrain, outsideWall(drag, 'top'), ctx())).toBeNull();
    // Mittelstation an einem Sessellift: ignoriert
    const withMiddle = createFixtureState();
    (withMiddle.lifts[0] as Lift).middle = { x: 0, z: 50 };
    expect(findBoardingOffer(withMiddle, terrain, toWorld(stationFrame(withMiddle.lifts[0] as Lift, 'middle'), 10, LOAD_ALONG.chair4), ctx())).toBeNull();
  });

  it('bietet nichts bei stehendem Lift', () => {
    const state = createFixtureState();
    const lift = state.lifts[0] as Lift;
    lift.speed = 0;
    expect(findBoardingOffer(state, terrain, outsideWall(lift, 'bottom'), ctx())).toBeNull();
  });

  it('meldet die Betriebszeit: nachts geschlossen, ab 16:20 Hinweis, ab 16:25 gesperrt', () => {
    const state = createFixtureState();
    const lift = state.lifts[0] as Lift;
    const pos = outsideWall(lift, 'bottom');
    const at = (s: number) => findBoardingOffer(state, terrain, pos, ctx(s)) as BoardingOffer;
    expect(at(3 * 3600)).toMatchObject({ open: false, reason: 'closed', closingSoon: false });
    expect(at(OPEN_SECONDS - 1)).toMatchObject({ open: false, reason: 'closed' });
    expect(at(OPEN_SECONDS)).toMatchObject({ open: true, closingSoon: false });
    expect(at(CLOSING_SOON_FROM - 1)).toMatchObject({ open: true, closingSoon: false });
    expect(at(CLOSING_SOON_FROM)).toMatchObject({ open: true, closingSoon: true, reason: 'ok' });
    expect(at(BOARDING_LOCK_FROM)).toMatchObject({ open: false, reason: 'lastCall', closingSoon: true });
    expect(at(16.5 * 3600)).toMatchObject({ open: false, reason: 'closed' });
    // Der Tageszähler gilt auch an späteren Tagen.
    expect(at(86400 * 3 + OPEN_SECONDS + 600)).toMatchObject({ open: true });
    // Gesperrt: kein Start.
    expect(startRide(at(BOARDING_LOCK_FROM + 10), DISPLAY)).toBeNull();
    expect(startRide(at(3 * 3600), DISPLAY)).toBeNull();
  });

  it('liest nur: der Spielzustand bleibt unverändert', () => {
    const state = stateWith(gondola('g1', { middle: { x: 130, z: 20 } }));
    const before = JSON.stringify(state);
    const g = state.lifts[1] as Lift;
    const ride = rideFor(state, g, 'bottom');
    for (let t = DISPLAY; t < ride.exitPlan.at + 10; t += 0.5) stepRide(ride, t);
    requestExit(ride, ride.exitPlan.at - 1);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('Ankunftszeiten', () => {
  it('nextArrival gleicht nextBoarding auf der Bergfahrt (Sessel, Gondel mit Mittelstation)', () => {
    const state = stateWith(gondola('g1', { middle: { x: 130, z: 20 } }));
    for (const lift of [state.lifts[0] as Lift, state.lifts[1] as Lift]) {
      const path = liftRidePath(terrain, lift);
      const { length, middleAlong, layout } = liftCarrierSetup(lift, path);
      const lines = [LOAD_ALONG[lift.type], (middleAlong ?? 0) + LOAD_ALONG[lift.type]];
      for (const line of lines) {
        for (let t = 0; t < 300; t += 7.31) {
          const a = nextBoarding(t, lift.speed, layout, length, line);
          const b = nextArrival(t, lift.speed, layout, Math.min(length, line));
          expect(b).not.toBeNull();
          expect(b?.index).toBe(a?.index);
          expect(b?.lap).toBe(a?.lap);
          expect(b?.at).toBeCloseTo(a?.at ?? NaN, 9);
        }
      }
    }
  });

  it('das Fahrzeug steht zur Ankunftszeit auf der Talfahrt-Einstiegslinie', () => {
    const lift = gondola('g1');
    const path = liftRidePath(terrain, lift);
    const { length, layout } = liftCarrierSetup(lift, path);
    const s = length + layout.turn + LOAD_ALONG.gondola;
    for (let t = 0; t < 200; t += 13.7) {
      const next = nextArrival(t, lift.speed, layout, s);
      expect(next).not.toBeNull();
      if (!next) continue;
      expect(next.at).toBeGreaterThan(t);
      const pos = carrierPosition(next.at, lift.speed, layout, length, next.index);
      expect(pos.goingUp).toBe(false);
      expect(pos.turning).toBeNull();
      expect(pos.lap).toBe(next.lap);
      expect(pos.along).toBeCloseTo(length - LOAD_ALONG.gondola, 6);
    }
  });

  it('nextArrival liefert null bei stehendem Lift', () => {
    const lift = gondola('g1');
    const { layout } = liftCarrierSetup(lift, liftRidePath(terrain, lift));
    expect(nextArrival(5, 0, layout, 10)).toBeNull();
  });
});

describe('Mitfahrt auf dem gezeichneten Fahrzeug', () => {
  it('wartet mindestens MIN_BOARD_WAIT bzw. den Weg von der Rampe bis zur Ankunft und höchstens einen Takt mehr', () => {
    const state = createFixtureState();
    const lift = state.lifts[0] as Lift;
    for (const display of [DISPLAY, DISPLAY + 0.37, 999.9]) {
      const ride = rideFor(state, lift, 'bottom', display);
      const { layout } = liftCarrierSetup(lift, liftRidePath(terrain, lift));
      const lead = Math.max(MIN_BOARD_WAIT, ride.approach.duration + BOARD_BLEND);
      expect(ride.boardAt - display).toBeGreaterThanOrEqual(lead - 1e-9);
      expect(ride.boardAt - display).toBeLessThanOrEqual(lead + 0.3 + layout.spacing / lift.speed + 1e-9);
    }
  });

  it('von der Rampe gezogen: über Rampe und Drehkreuz zur Ladeposition, angekommen vor dem Hinsetzen (alle Typen, Tal und Mitte)', () => {
    const lifts: Lift[] = (['chair4', 'chair6', 'chair8', 'gondola'] as const).map((type, i) => ({
      ...gondola(`l-${type}`, { type, bottom: { x: -300 + i * 150, z: 250 }, top: { x: -300 + i * 150, z: -150 } }),
      ...(type === 'gondola' ? { middle: { x: -300 + i * 150, z: 50 } } : {}),
    }));
    const state = stateWith(...lifts);
    for (const lift of lifts) {
      for (const which of lift.middle ? (['bottom', 'middle'] as const) : (['bottom'] as const)) {
        const ride = rideFor(state, lift, which);
        const label = `${lift.type}/${which}`;
        // Der Weg führt über die Rampenoberkante und das Drehkreuz in der Wand (nicht schräg durch die Wand).
        expect(ride.approach.points.length, label).toBeGreaterThanOrEqual(4);
        const frame = stationFrame(lift, which);
        const half = STATION_SPECS[lift.type].width / 2;
        const sides = ride.approach.points.map((p) => (p.x - frame.center.x) * frame.right.x + (p.z - frame.center.z) * frame.right.z);
        expect(sides.some((side) => Math.abs(side - (half - 0.3)) < 1e-6), label).toBe(true);
        const before = stepRide(ride, ride.boardAt - BOARD_BLEND - 1e-3);
        expect(before.phase, label).toBe('waiting');
        expect(Math.hypot(before.x - ride.spot.x, before.z - ride.spot.z), label).toBeLessThan(1e-6);
        expect(before.y, label).toBeCloseTo(ride.spot.y, 6);
        // Stetig: kein Sprung über 0,5 m je 0,05 s.
        let prev = stepRide(ride, ride.startedAt);
        expect(Math.hypot(prev.x - ride.from.x, prev.z - ride.from.z), label).toBeLessThan(1e-6);
        for (let t = ride.startedAt; t < ride.boardAt; t += 0.05) {
          const f = stepRide(ride, t);
          expect(Math.hypot(f.x - prev.x, f.z - prev.z), `${label} t=${t}`).toBeLessThan(0.5);
          prev = f;
        }
      }
    }
  });

  it('Sessel: der Fahrer sitzt an der Stelle des Fahrzeugs (< 0,01 m), unabhängig gerechnet', () => {
    const state = createFixtureState();
    const lift = state.lifts[0] as Lift;
    const path = liftRidePath(terrain, lift);
    const { length, layout } = liftCarrierSetup(lift, path);
    const ride = rideFor(state, lift, 'bottom');
    const dx = lift.top.x - lift.bottom.x;
    const dz = lift.top.z - lift.bottom.z;
    const d = Math.hypot(dx, dz);
    const right = { x: -dz / d, z: dx / d };
    const seats = SEATS_PER_CARRIER[lift.type];
    const side = CABLE_OFFSET[lift.type] + ((seats - 1) / 2) * SEAT_WIDTH;
    const times = ridingTimes(ride);
    expect(times.length).toBeGreaterThan(20);
    for (const t of times) {
      const pos = carrierPosition(t, lift.speed, layout, length, ride.index);
      expect(pos.turning).toBeNull();
      expect(pos.goingUp).toBe(true);
      expect(pos.lap).toBe(ride.lap);
      const p = riderPoint(path, pos.along / path.length);
      const frame = stepRide(ride, t);
      expect(frame.phase).toBe('riding');
      expect(frame.pose).toBe('seated');
      expect(Math.hypot(frame.x - (p.x + right.x * side), frame.z - (p.z + right.z * side))).toBeLessThan(0.01);
      expect(Math.abs(frame.y - (p.y + SEAT_CUSHION_HEIGHT - RIDER_SEAT_SINK))).toBeLessThan(0.01);
      // Blickrichtung (x-z-Winkel, 0 = +x): bergauf = von der Tal- zur Bergstation
      expect(Math.cos(frame.heading - Math.atan2(dz, dx))).toBeGreaterThan(0.999);
    }
  });

  it('Gondel (gerade): Kabinenmitte, Kabinenboden, Pose cabin; Talfahrt blickt talwärts', () => {
    const state = stateWith(gondola('g1'));
    const lift = state.lifts[1] as Lift;
    const path = liftRidePath(terrain, lift);
    const { length, layout } = liftCarrierSetup(lift, path);
    const up = rideFor(state, lift, 'bottom');
    for (const t of ridingTimes(up, 0.9)) {
      const pos = carrierPosition(t, lift.speed, layout, length, up.index);
      const p = riderPoint(path, pos.along / path.length);
      const frame = stepRide(up, t);
      expect(frame.pose).toBe('cabin');
      // Bergfahrt-Strang rechts der Fahrlinie: Fahrtrichtung −z, rechts = +x
      expect(Math.hypot(frame.x - (p.x + CABLE_OFFSET.gondola), frame.z - p.z)).toBeLessThan(0.01);
      expect(Math.abs(frame.y - p.y)).toBeLessThan(0.01);
    }
    const down = rideFor(state, lift, 'top');
    expect(down.section).toBe('down');
    for (const t of ridingTimes(down, 0.9)) {
      const pos = carrierPosition(t, lift.speed, layout, length, down.index);
      expect(pos.goingUp).toBe(false);
      expect(pos.turning).toBeNull();
      expect(pos.lap).toBe(down.lap);
      const p = riderPoint(path, pos.along / path.length);
      const frame = stepRide(down, t);
      // Talfahrt-Strang links der Fahrlinie (−CABLE_OFFSET in Rechts-Richtung der Bergfahrt)
      expect(Math.hypot(frame.x - (p.x - CABLE_OFFSET.gondola), frame.z - p.z)).toBeLessThan(0.01);
      expect(Math.abs(frame.y - p.y)).toBeLessThan(0.01);
      // Blick talwärts (+z)
      expect(Math.cos(frame.heading - Math.PI / 2)).toBeGreaterThan(0.999);
    }
  });

  it('Gondel mit Mittelstation neben der Achse: bleibt auf dem Seil (Abstand zur Fahrlinie ≈ Seilversatz), Höhe stimmt', () => {
    const state = stateWith(gondola('g1', { middle: { x: 130, z: 20 } }));
    const lift = state.lifts[1] as Lift;
    const path = liftRidePath(terrain, lift);
    const { length, layout } = liftCarrierSetup(lift, path);
    const ride = rideFor(state, lift, 'bottom');
    const flat = path.points.map((p) => ({ x: p.x, z: p.z }));
    const distToPath = (x: number, z: number): number => {
      let best = Infinity;
      for (let i = 1; i < flat.length; i++) {
        const a = flat[i - 1] as { x: number; z: number };
        const b = flat[i] as { x: number; z: number };
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const len2 = abx * abx + abz * abz || 1;
        const u = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / len2));
        best = Math.min(best, Math.hypot(x - (a.x + abx * u), z - (a.z + abz * u)));
      }
      return best;
    };
    for (const t of ridingTimes(ride, 0.5)) {
      const pos = carrierPosition(t, lift.speed, layout, length, ride.index);
      const p = riderPoint(path, pos.along / path.length);
      const frame = stepRide(ride, t);
      expect(Math.abs(frame.y - p.y)).toBeLessThan(0.01);
      expect(Math.abs(distToPath(frame.x, frame.z) - CABLE_OFFSET.gondola)).toBeLessThan(0.6);
    }
  });

  it('Schlepplift: stehend am Boden, Höhe der Fahrlinie', () => {
    const state = stateWith(dragLift());
    const lift = state.lifts[1] as Lift;
    const path = liftRidePath(terrain, lift);
    const { length, layout } = liftCarrierSetup(lift, path);
    const ride = rideFor(state, lift, 'bottom');
    for (const t of ridingTimes(ride, 0.6)) {
      const pos = carrierPosition(t, lift.speed, layout, length, ride.index);
      const p = riderPoint(path, pos.along / path.length);
      const frame = stepRide(ride, t);
      expect(frame.pose).toBe('standing');
      expect(Math.abs(frame.y - p.y)).toBeLessThan(0.01);
    }
  });

  it('beim Einsteigen ist das Bild stetig: kein Sprung zwischen Hineinsetzen und Mitfahren', () => {
    const state = createFixtureState();
    const lift = state.lifts[0] as Lift;
    const ride = rideFor(state, lift, 'bottom');
    const a = stepRide(ride, ride.boardAt - 1e-6);
    const b = stepRide(ride, ride.boardAt);
    expect(a.phase).toBe('boarding');
    expect(b.phase).toBe('riding');
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(0.01);
    // Warten → Hineinsetzen: am Anfang des Fensters sitzt die Figur auf der Ladeposition.
    const w = stepRide(ride, ride.startedAt + 1);
    expect(w.phase).toBe('waiting');
    expect(w.pose).toBe('waiting');
    expect(w.boostAllowed).toBe(false);
    expect(b.boostAllowed).toBe(true);
  });

  it('zur Ankunft deckt sich der Fahrer mit dem Sitzplatz an der Einstiegslinie', () => {
    const state = createFixtureState();
    const lift = state.lifts[0] as Lift;
    const path = liftRidePath(terrain, lift);
    const { length, layout } = liftCarrierSetup(lift, path);
    const ride = rideFor(state, lift, 'bottom');
    const pos = carrierPosition(ride.boardAt, lift.speed, layout, length, ride.index);
    expect(pos.along).toBeCloseTo(LOAD_ALONG.chair4, 6);
    expect(pos.goingUp).toBe(true);
    expect(pos.lap).toBe(ride.lap);
  });
});

describe('Ausstieg', () => {
  it('Bergstation: Ausstieg an der Ausstiegslinie, danach außerhalb der Halle, geradeaus quer zur Wand nach außen mit 3 m/s', () => {
    const state = createFixtureState();
    const lift = state.lifts[0] as Lift;
    const path = liftRidePath(terrain, lift);
    const { length, layout } = liftCarrierSetup(lift, path);
    const ride = rideFor(state, lift, 'bottom');
    const exitAt = ride.exitPlan.at;
    const pos = carrierPosition(exitAt, lift.speed, layout, length, ride.index);
    expect(pos.goingUp).toBe(true);
    expect(pos.turning).toBeNull();
    expect(pos.lap).toBe(ride.lap);
    expect(pos.along).toBeCloseTo(length - LOAD_ALONG.chair4, 6);

    expect(stepRide(ride, exitAt - 0.01).phase).toBe('riding');
    expect(stepRide(ride, exitAt + 0.01).phase).toBe('exiting');
    const done = stepRide(ride, exitAt + ride.exitPlan.route.duration + 0.5);
    expect(done.done).toBe(true);
    expect(done.phase).toBe('done');
    const exit = done.exit;
    expect(exit).toBeDefined();
    if (!exit) return;
    expect(exit.kind).toBe('top');
    expect(Math.hypot(exit.vx, exit.vz)).toBeCloseTo(EXIT_SPEED, 6);
    expect(Math.hypot(exit.vx, exit.vz)).toBeCloseTo(exit.speed, 6);
    // außerhalb der Halle der Bergstation, rechts der Wand
    const frame = stationFrame(lift, 'top');
    const dx = exit.x - frame.center.x;
    const dz = exit.z - frame.center.z;
    const side = dx * frame.right.x + dz * frame.right.z;
    expect(side).toBeGreaterThan(STATION_SPECS.chair4.width / 2 + 1);
    // Inzwischen geradeaus hinaus: Blick und Tempo zeigen quer zur Wand nach außen (+side), kein Umdrehen bergab.
    expect(Math.cos(exit.heading) * frame.right.x + Math.sin(exit.heading) * frame.right.z).toBeGreaterThan(0.999);
    expect(exit.y).toBeCloseTo(terrain.heightAt(exit.x, exit.z), 9);
    // Rahmen bleibt danach gleich
    expect(stepRide(ride, exitAt + 1000)).toEqual(done);
  });

  it('der Ausstiegsweg verläuft stetig ohne Sprünge', () => {
    const state = stateWith(gondola('g1'));
    const lift = state.lifts[1] as Lift;
    const ride = rideFor(state, lift, 'bottom');
    const t0 = ride.exitPlan.at;
    const dur = ride.exitPlan.route.duration;
    let prev = stepRide(ride, t0 - 0.001);
    for (let t = t0; t <= t0 + dur + 0.2; t += 0.05) {
      const frame = stepRide(ride, t);
      // höchstens Gleittempo plus Reserve, auch beim Übergang vom Fahrzeug
      expect(Math.hypot(frame.x - prev.x, frame.z - prev.z)).toBeLessThan(0.05 * 9 + 0.05);
      expect(Math.abs(frame.y - prev.y)).toBeLessThan(0.6);
      prev = frame;
    }
  });

  it('Schlepplift: gleitet seitlich weg, steht außerhalb', () => {
    const state = stateWith(dragLift());
    const lift = state.lifts[1] as Lift;
    const ride = rideFor(state, lift, 'bottom');
    const done = stepRide(ride, ride.exitPlan.at + ride.exitPlan.route.duration + 1);
    expect(done.exit?.kind).toBe('top');
    const frame = stationFrame(lift, 'top');
    const side = (done.exit?.x ?? 0) - frame.center.x;
    expect(Math.abs(side)).toBeGreaterThan(EXIT_DRAG_GLIDE);
  });

  it('Mittelstation der Gondel: Wunsch nur im Fenster, Ausstieg dort, außerhalb der Halle', () => {
    const state = stateWith(gondola('g1', { middle: { x: 130, z: 20 } }));
    const lift = state.lifts[1] as Lift;
    const ride = rideFor(state, lift, 'bottom');
    const mid = ride.middle;
    expect(mid).not.toBeNull();
    if (!mid) return;
    expect(mid.from).toBeGreaterThanOrEqual(ride.boardAt);
    expect(mid.from).toBeLessThan(mid.at);
    expect(mid.at).toBeLessThan(ride.exitPlan.at);

    // vor dem Fenster und beim Warten: nicht möglich
    expect(stepRide(ride, ride.boardAt + 0.01).canExitMiddle).toBe(false);
    expect(requestExit(ride, ride.startedAt)).toBe(false);
    expect(requestExit(ride, mid.from - 0.5)).toBe(false);
    expect(ride.exitPlan.route.kind).toBe('top');
    // im Fenster
    expect(stepRide(ride, mid.from + 0.01).canExitMiddle).toBe(true);
    expect(requestExit(ride, (mid.from + mid.at) / 2)).toBe(true);
    expect(ride.exitPlan.route.kind).toBe('middle');
    expect(ride.exitPlan.at).toBeCloseTo(mid.at, 9);
    expect(stepRide(ride, mid.from + 0.01).canExitMiddle).toBe(false);
    // zweiter Wunsch: nichts mehr zu tun
    expect(requestExit(ride, (mid.from + mid.at) / 2)).toBe(false);

    const done = stepRide(ride, mid.at + ride.exitPlan.route.duration + 0.1);
    expect(done.done).toBe(true);
    expect(done.exit?.kind).toBe('middle');
    const frame = stationFrame(lift, 'middle');
    const exit = done.exit;
    if (!exit) return;
    const dx = exit.x - frame.center.x;
    const dz = exit.z - frame.center.z;
    const side = dx * frame.right.x + dz * frame.right.z;
    expect(Math.abs(side)).toBeGreaterThan(STATION_SPECS.gondola.width / 2 + 0.5);
    // der Fahrer steigt vor dem Ende der Fahrt aus
    expect(stepRide(ride, mid.at - 0.01).phase).toBe('riding');
  });

  it('Mittelstation: nach dem Fenster kein Wunsch mehr; Fahrt ab der Mittelstation hat kein Fenster', () => {
    const state = stateWith(gondola('g1', { middle: { x: 130, z: 20 } }));
    const lift = state.lifts[1] as Lift;
    const ride = rideFor(state, lift, 'bottom');
    const mid = ride.middle;
    if (!mid) throw new Error('kein Fenster');
    expect(requestExit(ride, mid.at + 0.01)).toBe(false);
    const fromMiddle = rideFor(state, lift, 'middle');
    expect(fromMiddle.middle).toBeNull();
    expect(fromMiddle.station).toBe('middle');
    expect(requestExit(fromMiddle, fromMiddle.boardAt + 1)).toBe(false);
    // Fahrt ab der Mittelstation: kommt oben an, auf demselben Umlauf
    const { length, layout } = liftCarrierSetup(lift, liftRidePath(terrain, lift));
    const startPos = carrierPosition(fromMiddle.boardAt, lift.speed, layout, length, fromMiddle.index);
    expect(startPos.turning).toBeNull();
    const endPos = carrierPosition(fromMiddle.exitPlan.at, lift.speed, layout, length, fromMiddle.index);
    expect(endPos.lap).toBe(fromMiddle.lap);
    expect(endPos.along).toBeCloseTo(length - LOAD_ALONG.gondola, 6);
    expect(stepRide(fromMiddle, fromMiddle.exitPlan.at + 20).exit?.kind).toBe('top');
  });

  it('Talfahrt: steigt an der Bergstation ein und an der Talstation aus (außerhalb der Halle, bergab)', () => {
    const state = stateWith(gondola('g1', { middle: { x: 130, z: 20 } }));
    const lift = state.lifts[1] as Lift;
    const { length, layout } = liftCarrierSetup(lift, liftRidePath(terrain, lift));
    const ride = rideFor(state, lift, 'top');
    expect(ride.section).toBe('down');
    expect(ride.middle).toBeNull();
    const start = carrierPosition(ride.boardAt, lift.speed, layout, length, ride.index);
    expect(start.goingUp).toBe(false);
    expect(start.along).toBeCloseTo(length - LOAD_ALONG.gondola, 6);
    const end = carrierPosition(ride.exitPlan.at, lift.speed, layout, length, ride.index);
    expect(end.goingUp).toBe(false);
    expect(end.turning).toBeNull();
    expect(end.lap).toBe(ride.lap);
    expect(end.along).toBeCloseTo(LOAD_ALONG.gondola, 6);

    const done = stepRide(ride, ride.exitPlan.at + 30);
    expect(done.exit?.kind).toBe('bottom');
    const exit = done.exit;
    if (!exit) return;
    const frame = stationFrame(lift, 'bottom');
    const dx = exit.x - frame.center.x;
    const dz = exit.z - frame.center.z;
    const side = dx * frame.right.x + dz * frame.right.z;
    expect(Math.abs(side)).toBeGreaterThan(STATION_SPECS.gondola.width / 2 + 0.5);
    // Talstation liegt im flachen Tal: Blick talwärts der Station (+z, von der Bergstation weg)
    expect(Math.cos(exit.heading - Math.PI / 2)).toBeGreaterThan(0.9);
    expect(stepRide(ride, ride.exitPlan.at - 0.01).phase).toBe('riding');
  });
});

describe('Verlauf, Zeitraffer, Gültigkeit', () => {
  it('Phasen folgen in der Reihenfolge waiting, boarding, riding, exiting, done', () => {
    const state = createFixtureState();
    const lift = state.lifts[0] as Lift;
    const ride = rideFor(state, lift, 'bottom');
    const order = ['waiting', 'boarding', 'riding', 'exiting', 'done'];
    let last = -1;
    const seen = new Set<string>();
    for (let t = ride.startedAt; t < ride.exitPlan.at + ride.exitPlan.route.duration + 2; t += 0.05) {
      const phase = stepRide(ride, t).phase;
      const rank = order.indexOf(phase);
      expect(rank).toBeGreaterThanOrEqual(last);
      last = rank;
      seen.add(phase);
    }
    expect([...seen]).toEqual(order);
  });

  it('Zeitraffer: große Zeitsprünge liefern denselben Rahmen wie feine Schritte (reine Funktion der Zeit)', () => {
    const state = stateWith(gondola('g1', { middle: { x: 130, z: 20 } }));
    const lift = state.lifts[1] as Lift;
    const ride = rideFor(state, lift, 'bottom');
    const t = ride.boardAt + 31.3;
    const direct = stepRide(ride, t);
    for (let u = ride.startedAt; u < t; u += 0.02) stepRide(ride, u);
    expect(stepRide(ride, t)).toEqual(direct);
    // Sprung weit über Ausstieg hinaus
    expect(stepRide(ride, 1e7).done).toBe(true);
    // und die Figur sitzt auf dem Fahrzeug, auch wenn Bilder fehlen
    const { length, layout } = liftCarrierSetup(lift, liftRidePath(terrain, lift));
    const pos = carrierPosition(t, lift.speed, layout, length, ride.index);
    expect(pos.lap).toBe(ride.lap);
  });

  it('deterministisch: zwei gleiche Läufe liefern gleiche Rahmen', () => {
    const run = (): string => {
      const state = stateWith(gondola('g1', { middle: { x: 130, z: 20 } }));
      const lift = state.lifts[1] as Lift;
      const ride = rideFor(state, lift, 'bottom');
      const frames: unknown[] = [];
      for (let t = DISPLAY; t < ride.exitPlan.at + 20; t += 0.25) {
        if (t > ride.boardAt + 5 && t < ride.boardAt + 5.3) requestExit(ride, t);
        frames.push(stepRide(ride, t));
      }
      return JSON.stringify(frames);
    };
    expect(run()).toBe(run());
  });

  it('isRideValid: gültig, nach Umbau oder Abriss des Lifts ungültig; abortRide setzt am Boden ab', () => {
    const state = stateWith(gondola('g1'));
    const lift = state.lifts[1] as Lift;
    const ride = rideFor(state, lift, 'bottom');
    expect(isRideValid(ride, state, terrain)).toBe(true);
    const t = ride.boardAt + 5;
    const abort = abortRide(ride, t);
    const frame = stepRide(ride, t);
    expect(abort).toMatchObject({ kind: 'abort', speed: 0, vx: 0, vz: 0 });
    expect(abort.x).toBe(frame.x);
    expect(abort.y).toBeCloseTo(terrain.heightAt(frame.x, frame.z), 9);
    lift.speed = 7;
    expect(isRideValid(ride, state, terrain)).toBe(false);
    lift.speed = 6;
    expect(isRideValid(ride, state, terrain)).toBe(true);
    state.lifts.splice(1, 1);
    expect(isRideValid(ride, state, terrain)).toBe(false);
  });

  it('Mittelstation-Gondel: die Fahrt zeigt dieselbe Zeit wie die gezeichneten Fahrzeuge (Stationsdurchfahrt langsam, Fahrer folgt)', () => {
    const state = stateWith(gondola('g1', { middle: { x: 130, z: 20 } }));
    const lift = state.lifts[1] as Lift;
    const ride = rideFor(state, lift, 'bottom');
    // Während der langsamen Durchfahrt wechselt das Bild stetig (kein Sprung über 2 × Tempo × Schritt).
    let prev = stepRide(ride, ride.boardAt);
    for (let t = ride.boardAt + 0.1; t < ride.exitPlan.at - 0.1; t += 0.1) {
      const frame = stepRide(ride, t);
      expect(Math.hypot(frame.x - prev.x, frame.z - prev.z, frame.y - prev.y)).toBeLessThan(lift.speed * 0.1 * 1.3);
      prev = frame;
    }
  });
});
