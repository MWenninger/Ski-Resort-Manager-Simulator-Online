// Ausstieg an der Bergstation: Ablauf, Start an der Ausstiegslinie, Ende am Rampenfuß, keine Sprünge.
import { describe, expect, it } from 'vitest';
import {
  CABLE_OFFSET,
  EXIT_DRAG_GLIDE,
  LOAD_ALONG,
  SEATS_PER_CARRIER,
  STATION_SPECS,
  EXIT_RAMP_RUN_PER_RISE,
  exitLaneAlong,
  exitRampLayout,
} from '../core/station-layout';
import type { LiftType } from '../core/state';
import { carrierPosition, chairLayout, virtualFromReal } from '../core/carrier-motion';
import { LIFT_TYPE_SPECS } from '../resort/rules';
import {
  CABIN_SEAT_INSET,
  EXIT_DURATION,
  exitFigurePose,
  exitLine,
  exitPhase,
  exitPoseAt,
  exitRoute,
  exitRouteLength,
  exitState,
} from './exit-flow';
import { seatSide } from './boarding-flow';

const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];
const CABLE_TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];
const liftOf = (type: LiftType) => ({ type, speed: LIFT_TYPE_SPECS[type].speed, capacityPerMinute: LIFT_TYPE_SPECS[type].capacityPerMinute });

/** Pose der Figur mit Rang = rechts gezählter Platz, wenn alle Plätze besetzt sind. */
function poseAt(type: LiftType, tau: number, rank: number) {
  const seats = SEATS_PER_CARRIER[type];
  return exitFigurePose(type, tau, rank, seats - 1 - rank);
}

describe('Ausstieg: Ablauf der Figuren', () => {
  it('Start an der Ausstiegslinie im Fahrzeug, Ende am Rampenfuß im Gelände', () => {
    for (const type of TYPES) {
      const layout = exitRampLayout(type);
      for (let rank = 0; rank < SEATS_PER_CARRIER[type]; rank++) {
        const seat = SEATS_PER_CARRIER[type] - 1 - rank;
        const start = poseAt(type, 0, rank);
        const end = poseAt(type, 1, rank);
        if (type === 'gondola') {
          // Aus der Kabine: innerhalb der Kabinenbreite um den Seilversatz.
          expect(Math.abs(start.side - CABLE_OFFSET[type])).toBeLessThanOrEqual(CABIN_SEAT_INSET + 1e-9);
        } else {
          expect(start.side).toBeCloseTo(seatSide(type, seat), 9);
          expect(start.along).toBeCloseTo(-LOAD_ALONG[type], 9);
        }
        expect(start.rise).toBe(type === 'drag' ? 0 : 1);
        expect(end.rise).toBeCloseTo(0, 9);
        // Inzwischen läuft die Rampe quer zur Wand geradeaus: Fuß bei `side1` auf der eigenen Spur `exitLaneAlong`.
        expect(end.side).toBeCloseTo(type === 'drag' ? CABLE_OFFSET.drag + EXIT_DRAG_GLIDE : layout.side1, 9);
        expect(end.along).toBeCloseTo(exitLaneAlong(type, rank), 9);
      }
    }
  });

  it('keine Sprünge: auf der ganzen Strecke nur kleine Schritte, die Höhe sinkt nur', () => {
    for (const type of TYPES) {
      for (let rank = 0; rank < SEATS_PER_CARRIER[type]; rank++) {
        const route = exitRoute(type, rank, SEATS_PER_CARRIER[type] - 1 - rank);
        const steps = 500;
        const stepLength = exitRouteLength(route) / steps;
        let previous = exitPoseAt(route, 0);
        for (let i = 1; i <= steps; i++) {
          const p = exitPoseAt(route, i / steps);
          expect(Math.hypot(p.side - previous.side, p.along - previous.along)).toBeLessThanOrEqual(stepLength * 1.001 + 1e-9);
          expect(p.rise).toBeLessThanOrEqual(previous.rise + 1e-9);
          previous = p;
        }
      }
    }
  });

  it('durch die rechte Wand nur durch die Öffnung, innen bleiben die Figuren vor der Wand', () => {
    for (const type of CABLE_TYPES) {
      const half = STATION_SPECS[type].width / 2;
      const layout = exitRampLayout(type);
      for (let rank = 0; rank < SEATS_PER_CARRIER[type]; rank++) {
        for (let tau = 0; tau <= 1; tau += 0.005) {
          const p = poseAt(type, tau, rank);
          if (p.side > half - 0.3 && p.side < half + 0.3) {
            expect(p.along).toBeGreaterThan(layout.opening[0]);
            expect(p.along).toBeLessThan(layout.opening[1]);
          }
          // Solange die Figur noch im Gebäude ist, bleibt sie in der Halle (Länge der Station).
          if (p.side < half) expect(Math.abs(p.along)).toBeLessThan(STATION_SPECS[type].length / 2);
        }
      }
    }
  });

  it('die Spuren liegen in der Öffnung und die Rampe so hoch wie das Deck gegen das Gelände fällt', () => {
    for (const type of CABLE_TYPES) {
      const layout = exitRampLayout(type);
      expect(layout.hasRamp).toBe(true);
      for (let rank = 0; rank < SEATS_PER_CARRIER[type]; rank++) {
        const lane = exitLaneAlong(type, rank);
        expect(lane).toBeGreaterThan(layout.opening[0]);
        expect(lane).toBeLessThan(layout.opening[1]);
      }
      // Kurze Rampe quer zur Wand (1:8), so breit wie die Öffnung: Länge ≥ 8 × Deckhöhe, Podest von der Wand bis `rampTopSide`,
      // Fuß höchstens rund 5 m jenseits der Wand.
      expect(layout.rampRun).toBeGreaterThanOrEqual(STATION_SPECS[type].deck * EXIT_RAMP_RUN_PER_RISE - 1e-9);
      expect(layout.side0).toBeGreaterThan(STATION_SPECS[type].width / 2);
      expect(layout.rampTopSide).toBeGreaterThan(layout.side0);
      expect(layout.side1).toBeCloseTo(layout.rampTopSide + layout.rampRun, 9);
      expect(layout.side1 - STATION_SPECS[type].width / 2).toBeLessThan(5.5);
      expect(layout.width).toBeCloseTo(layout.opening[1] - layout.opening[0], 9);
      expect(layout.opening[1] - layout.opening[0]).toBeLessThan(STATION_SPECS[type].length);
    }
    expect(exitRampLayout('drag').hasRamp).toBe(false);
  });

  it('geradeaus hinaus: ab der Wand bleibt `along` auf der Spur, nur `side` wächst, die Höhe sinkt erst auf der Rampe', () => {
    for (const type of CABLE_TYPES) {
      const half = STATION_SPECS[type].width / 2;
      const layout = exitRampLayout(type);
      for (let rank = 0; rank < SEATS_PER_CARRIER[type]; rank++) {
        const lane = exitLaneAlong(type, rank);
        let previous = poseAt(type, 0, rank);
        for (let tau = 0.01; tau <= 1; tau += 0.01) {
          const p = poseAt(type, tau, rank);
          if (p.side >= half) {
            expect(p.along).toBeCloseTo(lane, 9);
            expect(p.side).toBeGreaterThanOrEqual(previous.side - 1e-9);
            // Blickrichtung außerhalb der Wand: geradeaus nach außen (+side), kein Abbiegen.
            if (p.side < layout.side1 - 1e-6) {
              expect(p.headingSide).toBeCloseTo(1, 9);
              expect(p.headingAlong).toBeCloseTo(0, 9);
            }
            // Auf dem Podest bleibt die Figur auf Deckhöhe, erst auf der Rampe sinkt sie.
            if (p.side <= layout.rampTopSide) expect(p.rise).toBeCloseTo(1, 9);
          }
          previous = p;
        }
        const end = poseAt(type, 1, rank);
        expect(end.side).toBeCloseTo(layout.side1, 9);
      }
    }
  });

  it('Figuren einer Gruppe kommen sich nie näher als 0,4 m', () => {
    for (const type of TYPES) {
      const seats = SEATS_PER_CARRIER[type];
      for (let tau = 0; tau <= 1; tau += 0.01) {
        const poses = Array.from({ length: seats }, (_, rank) => poseAt(type, tau, rank));
        for (let i = 0; i < seats; i++) {
          for (let j = i + 1; j < seats; j++) {
            const a = poses[i]!;
            const b = poses[j]!;
            expect(Math.hypot(a.side - b.side, a.along - b.along)).toBeGreaterThan(0.4);
          }
        }
      }
    }
  });

  it('Gondel: die Gäste erscheinen in der Kabine und gehen nach rechts durch die Tür', () => {
    const start = poseAt('gondola', 0, 0);
    const early = poseAt('gondola', 0.15, 0);
    expect(early.side).toBeGreaterThan(start.side);
    expect(poseAt('gondola', 0.3, 0).headingSide).toBeGreaterThan(0.5);
  });

  it('Schlepplift: ebenerdig seitlich weg', () => {
    for (let tau = 0; tau <= 1; tau += 0.1) expect(poseAt('drag', tau, 0).rise).toBe(0);
    expect(poseAt('drag', 1, 0).side).toBeCloseTo(CABLE_OFFSET.drag + EXIT_DRAG_GLIDE, 9);
  });
});

describe('Ausstieg: Zeitpunkt aus dem Umlauf der Fahrzeuge', () => {
  it('Anteil am Ausstieg liegt zwischen 0 und 1', () => {
    expect(exitPhase(-1)).toBe(0);
    expect(exitPhase(EXIT_DURATION / 2)).toBeCloseTo(0.5, 9);
    expect(exitPhase(10 * EXIT_DURATION)).toBe(1);
  });

  it('Ausstiegslinie liegt LOAD_ALONG vor dem Ende der Fahrlinie', () => {
    for (const type of TYPES) {
      expect(exitLine(type, 800)).toBeCloseTo(800 - LOAD_ALONG[type], 9);
      expect(exitLine(type, LOAD_ALONG[type] - 1)).toBe(0);
    }
  });

  it('zur Zeit des Erreichens der Ausstiegslinie beginnt der Ausstieg auf dem Umlauf der Fahrt und dauert EXIT_DURATION', () => {
    for (const type of TYPES) {
      const lift = liftOf(type);
      const length = 700;
      const layout = chairLayout(lift, length, null);
      const line = exitLine(type, length);
      const atLine = virtualFromReal(layout, line);
      for (const index of [0, 2, layout.count - 1]) {
        // Fahrzeug `index` erreicht die Linie bei total = atLine + k · virtualLoop (k = 2: im dritten Umlauf).
        const k = 2;
        const time = (atLine + k * layout.virtualLoop - index * layout.spacing) / lift.speed;
        if (time < 1) continue;
        // Kurz davor: noch auf der Bergfahrt vor der Linie, kein Ausstieg.
        const before = carrierPosition(time - 0.05, lift.speed, layout, length, index);
        expect(before.goingUp).toBe(true);
        expect(before.along).toBeLessThan(line);
        expect(exitState(time - 0.05, lift.speed, layout, index, line)).toBeNull();
        // Kurz danach: Ausstieg beginnt, derselbe Umlauf wie die Fahrt.
        const after = exitState(time + 0.05, lift.speed, layout, index, line);
        expect(after).not.toBeNull();
        expect(after?.elapsed).toBeCloseTo(0.05, 6);
        expect(after?.lap).toBe(before.lap);
        // Ende nach EXIT_DURATION.
        expect(exitState(time + EXIT_DURATION - 0.05, lift.speed, layout, index, line)).not.toBeNull();
        expect(exitState(time + EXIT_DURATION + 0.05, lift.speed, layout, index, line)).toBeNull();
      }
    }
  });

  it('nie zwei Ausstiege desselben Fahrzeugs gleichzeitig, bei jedem Zeitpunkt höchstens wenige Fahrzeuge', () => {
    for (const type of TYPES) {
      const lift = liftOf(type);
      const layout = chairLayout(lift, 500, null);
      const line = exitLine(type, 500);
      const bound = Math.ceil((EXIT_DURATION * lift.speed) / layout.spacing) + 1;
      for (let time = 0; time < 200; time += 0.37) {
        let active = 0;
        for (let c = 0; c < layout.count; c++) if (exitState(time, lift.speed, layout, c, line)) active++;
        expect(active).toBeLessThanOrEqual(bound);
      }
    }
  });

  it('steht der Lift, gibt es keinen Ausstieg', () => {
    const layout = chairLayout(liftOf('chair6'), 500, null);
    expect(exitState(10, 0, layout, 0, 400)).toBeNull();
  });
});
