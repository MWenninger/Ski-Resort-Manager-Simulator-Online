import { describe, expect, it } from 'vitest';
import { RECOVERY_INTERVAL, RecoveryTracker, type RecoverySample } from './recovery';

const FALLBACK = { x: 5, z: 6, heading: 1 };

function sample(patch: Partial<RecoverySample> = {}): RecoverySample {
  return { x: 0, z: 0, heading: 0.5, grounded: true, pisteId: 'piste-1', ...patch };
}

describe('Zurücksetzen auf den letzten Pistenpunkt', () => {
  it('liefert ohne gemerkten Punkt den Rückfall', () => {
    const tracker = new RecoveryTracker();
    tracker.record(0, sample({ pisteId: null }));
    expect(tracker.hasPoint()).toBe(false);
    expect(tracker.recoveryPoint(FALLBACK)).toEqual(FALLBACK);
  });

  it('merkt den ersten Pistenpunkt am Boden mit dem Blick der Figur', () => {
    const tracker = new RecoveryTracker();
    tracker.record(0, sample({ x: 10, z: 20, heading: 0.7 }));
    expect(tracker.recoveryPoint(FALLBACK)).toEqual({ x: 10, z: 20, heading: 0.7 });
  });

  it('merkt nichts in der Luft und nichts abseits der Piste', () => {
    const tracker = new RecoveryTracker();
    tracker.record(0, sample({ grounded: false }));
    tracker.record(5, sample({ pisteId: null }));
    expect(tracker.hasPoint()).toBe(false);
  });

  it('merkt höchstens alle 2 Sekunden', () => {
    const tracker = new RecoveryTracker();
    tracker.record(0, sample({ x: 1, z: 1 }));
    tracker.record(RECOVERY_INTERVAL - 0.1, sample({ x: 50, z: 50 }));
    expect(tracker.recoveryPoint(FALLBACK).x).toBe(1);
    tracker.record(RECOVERY_INTERVAL, sample({ x: 50, z: 50 }));
    expect(tracker.recoveryPoint(FALLBACK).x).toBe(50);
  });

  it('der Blick ist die Richtung der letzten Bewegung zwischen den gemerkten Punkten', () => {
    const tracker = new RecoveryTracker();
    tracker.record(0, sample({ x: 0, z: 0 }));
    tracker.record(3, sample({ x: 0, z: 30, heading: 2.5 }));
    expect(tracker.recoveryPoint(FALLBACK).heading).toBeCloseTo(Math.PI / 2, 9);
  });

  it('bei (fast) Stillstand gilt der Blick der Figur', () => {
    const tracker = new RecoveryTracker();
    tracker.record(0, sample({ x: 0, z: 0 }));
    tracker.record(3, sample({ x: 0.5, z: 0, heading: 2.5 }));
    expect(tracker.recoveryPoint(FALLBACK).heading).toBe(2.5);
  });

  it('ein Sprung der Zeit rückwärts zählt wie ein neuer Anfang', () => {
    const tracker = new RecoveryTracker();
    tracker.record(100, sample({ x: 1 }));
    tracker.record(0, sample({ x: 2 }));
    expect(tracker.recoveryPoint(FALLBACK).x).toBe(2);
  });

  it('reset vergisst den Punkt', () => {
    const tracker = new RecoveryTracker();
    tracker.record(0, sample({ x: 9 }));
    tracker.reset();
    expect(tracker.hasPoint()).toBe(false);
    expect(tracker.recoveryPoint(FALLBACK)).toEqual(FALLBACK);
    tracker.record(0.1, sample({ x: 3 }));
    expect(tracker.recoveryPoint(FALLBACK).x).toBe(3);
  });
});
