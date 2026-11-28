// Bewegung der Gäste als Funktion der Zeit: Fortschritt, Gegenfunktion und Gehweg.
import { describe, expect, it } from 'vitest';
import type { Guest, GuestActivity } from '../core/state';
import { ARRIVE_DISTANCE, guestWalkPoint, isWalkingActivity, progressAt, timeAtProgress, walkPoint, WALK_SPEED } from './motion';

describe('progressAt', () => {
  const ride = { progress: 0.2, since: 100, until: 200 };

  it('liegt vor dem Start beim Anfangswert, danach linear bis 1, ab Ankunft bei 1', () => {
    expect(progressAt(ride, 50)).toBe(0.2);
    expect(progressAt(ride, 100)).toBe(0.2);
    expect(progressAt(ride, 150)).toBeCloseTo(0.6, 10);
    expect(progressAt(ride, 199)).toBeCloseTo(0.2 + 0.8 * 0.99, 10);
    expect(progressAt(ride, 200)).toBe(1);
    expect(progressAt(ride, 5000)).toBe(1);
  });

  it('ohne Zeitfelder gilt der gespeicherte Fortschritt unverändert', () => {
    expect(progressAt({ progress: 0.4 }, 12345)).toBe(0.4);
    expect(progressAt({ progress: 0.4, since: 1 }, 12345)).toBe(0.4);
    expect(progressAt({ progress: 0.4, until: 9 }, 5)).toBe(0.4);
  });
});

describe('timeAtProgress', () => {
  const ride = { progress: 0.2, since: 100, until: 200 };

  it('ist die Umkehrung von progressAt', () => {
    for (const p of [0.3, 0.5, 0.75, 0.99]) {
      expect(progressAt(ride, timeAtProgress(ride, p))).toBeCloseTo(p, 10);
    }
    expect(timeAtProgress(ride, 0.6)).toBeCloseTo(150, 10);
  });

  it('Randfälle: bis zum Start gilt since, ab 1 gilt until', () => {
    expect(timeAtProgress(ride, 0.2)).toBe(100);
    expect(timeAtProgress(ride, 0)).toBe(100);
    expect(timeAtProgress(ride, 1)).toBe(200);
    expect(timeAtProgress(ride, 2)).toBe(200);
    expect(timeAtProgress({ progress: 1, since: 10, until: 20 }, 0.5)).toBe(20);
  });
});

describe('walkPoint', () => {
  const walking: GuestActivity = { kind: 'walking', target: { x: 100, z: 0 }, from: { x: 0, z: 0 }, since: 10 };

  it('geht geradeaus mit WALK_SPEED ab since', () => {
    expect(walkPoint(walking, { x: -5, z: -5 }, 10)).toEqual({ x: 0, z: 0 });
    const p = walkPoint(walking, { x: -5, z: -5 }, 30);
    expect(p?.x).toBeCloseTo(20 * WALK_SPEED, 10);
    expect(p?.z).toBeCloseTo(0, 10);
    // vor dem Start steht er am Startpunkt
    expect(walkPoint(walking, { x: -5, z: -5 }, 0)).toEqual({ x: 0, z: 0 });
  });

  it('steht am Ziel, sobald der Weg zurückgelegt ist oder der Start höchstens ARRIVE_DISTANCE entfernt liegt', () => {
    // kurz vor dem Ziel noch unterwegs (Rest 1,5 m), danach genau auf dem Ziel
    const before = walkPoint(walking, { x: 0, z: 0 }, 10 + (100 - ARRIVE_DISTANCE) / WALK_SPEED);
    expect(before?.x).toBeCloseTo(100 - ARRIVE_DISTANCE, 10);
    expect(walkPoint(walking, { x: 0, z: 0 }, 10 + 100 / WALK_SPEED)).toEqual({ x: 100, z: 0 });
    expect(walkPoint(walking, { x: 0, z: 0 }, 1e6)).toEqual({ x: 100, z: 0 });
    const close: GuestActivity = { kind: 'walking', target: { x: ARRIVE_DISTANCE, z: 0 }, from: { x: 0, z: 0 }, since: 0 };
    expect(walkPoint(close, { x: 0, z: 0 }, 0)).toEqual({ x: ARRIVE_DISTANCE, z: 0 });
  });

  it('nimmt ohne from den Ersatzpunkt; Start auf dem Ziel ergibt das Ziel', () => {
    const a: GuestActivity = { kind: 'leaving', target: { x: 30, z: 40 }, since: 0 };
    const p = walkPoint(a, { x: 0, z: 0 }, 10);
    expect(p?.x).toBeCloseTo((30 / 50) * 10 * WALK_SPEED, 10);
    expect(p?.z).toBeCloseTo((40 / 50) * 10 * WALK_SPEED, 10);
    expect(walkPoint({ kind: 'walking', target: { x: 5, z: 5 } }, { x: 5, z: 5 }, 0)).toEqual({ x: 5, z: 5 });
  });

  it('ohne since steht der Gast am Startpunkt', () => {
    expect(walkPoint({ kind: 'walking', target: { x: 100, z: 0 } }, { x: 1, z: 2 }, 500)).toEqual({ x: 1, z: 2 });
  });

  it('Einkehr: nur unterwegs (until null) eine Gehbewegung, sonst null', () => {
    const resume = null;
    const going: GuestActivity = { kind: 'eating', hutId: 'h', target: { x: 60, z: 0 }, until: null, resume, from: { x: 0, z: 0 }, since: 0 };
    const eating: GuestActivity = { ...going, until: 500 };
    expect(isWalkingActivity(going)).toBe(true);
    expect(isWalkingActivity(eating)).toBe(false);
    expect(walkPoint(going, { x: 0, z: 0 }, 10)?.x).toBeCloseTo(10 * WALK_SPEED, 10);
    expect(walkPoint(eating, { x: 0, z: 0 }, 10)).toBeNull();
  });

  it('Lift, Piste und Schlange sind keine Gehbewegung', () => {
    const others: GuestActivity[] = [
      { kind: 'queueing', liftId: 'l', since: 0 },
      { kind: 'riding', liftId: 'l', progress: 0 },
      { kind: 'skiing', pisteId: 'p', progress: 0 },
    ];
    for (const a of others) {
      expect(isWalkingActivity(a)).toBe(false);
      expect(walkPoint(a, { x: 0, z: 0 }, 10)).toBeNull();
    }
  });

  it('guestWalkPoint nimmt guest.position als Ersatz', () => {
    const guest: Pick<Guest, 'activity' | 'position'> = {
      activity: { kind: 'walking', target: { x: 100, z: 0 }, since: 0 },
      position: { x: 10, y: 99, z: 0 },
    };
    const p = guestWalkPoint(guest, 20);
    expect(p?.x).toBeCloseTo(10 + 20 * WALK_SPEED, 10);
    expect(guestWalkPoint({ activity: { kind: 'queueing', liftId: 'l', since: 0 }, position: guest.position }, 5)).toBeNull();
  });
});
