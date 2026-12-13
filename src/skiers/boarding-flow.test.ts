import { describe, expect, it } from 'vitest';
import { CABLE_OFFSET, LOAD_ALONG, queueSlot, queueZonePath, SEAT_WIDTH, SEATS_PER_CARRIER, STATION_SPECS } from '../core/station-layout';
import type { LiftType } from '../core/state';
import {
  BOARD_GATHER_END,
  BOARD_WALK_END,
  CABIN_DOOR_GAP,
  CABIN_HALF_WIDTH,
  boardingGroupPose,
  boardingPhase,
  cabinDoorSpot,
  GONDOLA_ENTER_START,
  seatSide,
} from './boarding-flow';

const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];

/** Pose der Figur des Platzes `seat`, wenn alle Plätze besetzt sind (Rang = Platz). */
function poseAt(type: LiftType, tau: number, seat: number) {
  const seats = SEATS_PER_CARRIER[type];
  const wait = queueSlot(queueZonePath(type, 'bottom'), 0);
  return boardingGroupPose(type, tau, seat, seats, seatSide(type, seat), wait, LOAD_ALONG[type], LOAD_ALONG[type]);
}

describe('Einstiegsgruppe', () => {
  it('Anteil am Takt: 0 direkt nach einem Einstieg, gegen 1 kurz vor dem nächsten', () => {
    expect(boardingPhase(6, 6)).toBe(0);
    expect(boardingPhase(3, 6)).toBeCloseTo(0.5, 9);
    expect(boardingPhase(1e-9, 6)).toBeCloseTo(1, 6);
    expect(boardingPhase(1, 0)).toBe(0);
  });

  it('Sessel und Schlepplift: am Ende des Takts steht jede Figur genau auf ihrem Platz an der Einstiegslinie', () => {
    for (const type of ['drag', 'chair4', 'chair6', 'chair8'] as const) {
      for (let seat = 0; seat < SEATS_PER_CARRIER[type]; seat++) {
        const p = poseAt(type, 0.999, seat);
        expect(p.side).toBeCloseTo(CABLE_OFFSET[type] + (seat - (SEATS_PER_CARRIER[type] - 1) / 2) * SEAT_WIDTH, 9);
        expect(p.along).toBeCloseTo(LOAD_ALONG[type], 9);
        expect(p.arrived).toBe(1);
      }
    }
  });

  it('keine Sprünge zwischen den Abschnitten des Takts', () => {
    for (const type of TYPES) {
      for (let seat = 0; seat < SEATS_PER_CARRIER[type]; seat++) {
        let previous = poseAt(type, 0, seat);
        for (let tau = 0.002; tau < 0.999; tau += 0.002) {
          const p = poseAt(type, tau, seat);
          // Höchstens ein kleiner Schritt je 1/500 Takt (der längste Weg ist rund 25 m in 0,3 Takt).
          expect(Math.hypot(p.side - previous.side, p.along - previous.along)).toBeLessThan(0.3);
          previous = p;
        }
      }
    }
  });

  it('der Sammelblock liegt außerhalb der Wendekurve der Fahrzeuge (Seilbahnen)', () => {
    for (const type of ['chair4', 'chair6', 'chair8', 'gondola'] as const) {
      // Ein Fahrzeug überstreicht in der Halle vor der Einstiegslinie bis zu Seilversatz + halbe Breite von der Mitte.
      const half = type === 'gondola' ? CABIN_HALF_WIDTH + 0.05 : (SEATS_PER_CARRIER[type] * SEAT_WIDTH) / 2 + 0.15;
      const swept = CABLE_OFFSET[type] + half;
      for (let seat = 0; seat < SEATS_PER_CARRIER[type]; seat++) {
        for (let tau = 0; tau < BOARD_GATHER_END; tau += 0.01) {
          const p = poseAt(type, tau, seat);
          expect(Math.hypot(p.side, Math.min(0, p.along)) > swept || p.side > swept).toBe(true);
        }
      }
    }
  });

  it('der Weg zur Einstiegslinie bleibt in der Halle und endet hinter der Wende (Befund B4: die Wand lässt neben der Wendekurve keinen freien Streifen mehr)', () => {
    for (const type of ['chair4', 'chair6', 'chair8', 'gondola'] as const) {
      for (let seat = 0; seat < SEATS_PER_CARRIER[type]; seat++) {
        for (let tau = 0; tau < BOARD_WALK_END; tau += 0.01) {
          const p = poseAt(type, tau, seat);
          expect(p.side).toBeLessThan(STATION_SPECS[type].width / 2);
          expect(Math.abs(p.along)).toBeLessThan(STATION_SPECS[type].length / 2);
        }
      }
    }
  });

  it('Sammelstelle vor der Wartelinie, im Gebäude', () => {
    for (const type of ['chair4', 'chair6', 'chair8', 'gondola'] as const) {
      const wait = queueSlot(queueZonePath(type, 'bottom'), 0);
      for (let seat = 0; seat < SEATS_PER_CARRIER[type]; seat++) {
        const p = poseAt(type, BOARD_GATHER_END / 2, seat);
        expect(p.along).toBeGreaterThan(wait.along);
        expect(p.along).toBeLessThan(LOAD_ALONG[type]);
        expect(p.side).toBeLessThan(STATION_SPECS[type].width / 2);
      }
    }
  });

  it('Gondel: Gruppe wartet neben der Kabinentür und geht zuletzt seitlich in die Kabine', () => {
    const type = 'gondola';
    const door = cabinDoorSpot(type, 0, 8, LOAD_ALONG[type]);
    expect(door.side).toBeCloseTo(CABLE_OFFSET[type] + CABIN_HALF_WIDTH + CABIN_DOOR_GAP, 9);
    const waiting = poseAt(type, 0.7, 0);
    expect(waiting.side).toBeCloseTo(door.side, 9);
    const entering = poseAt(type, 0.999, 0);
    expect(Math.abs(entering.side - CABLE_OFFSET[type])).toBeLessThan(1);
    expect(poseAt(type, GONDOLA_ENTER_START - 1e-6, 0).side).toBeCloseTo(door.side, 6);
  });
});
