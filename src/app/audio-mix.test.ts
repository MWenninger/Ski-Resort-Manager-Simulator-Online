// Klangmischung: reine Regeln für die Lautstärke des Liftgeräuschs.
import { describe, expect, it } from 'vitest';
import { liftLevel, nearness } from './audio-mix';

const base = { lifts: 2, nearestLift: 100, speed: 1 };

describe('Klangmischung', () => {
  it('Nähe fällt mit dem Abstand, bleibt zwischen 0 und 1', () => {
    expect(nearness(0, 200)).toBe(1);
    expect(nearness(200, 200)).toBeCloseTo(0.5);
    expect(nearness(2000, 200)).toBeLessThan(0.02);
  });

  it('ohne Lifte kein Liftgeräusch', () => {
    expect(liftLevel({ ...base, lifts: 0, nearestLift: null })).toBe(0);
  });

  it('Lift ist nahe an der Station lauter als weit weg', () => {
    expect(liftLevel({ ...base, nearestLift: 50 })).toBeGreaterThan(liftLevel({ ...base, nearestLift: 1500 }));
  });

  it('mehr Lifte sind lauter, in der Pause fast still', () => {
    expect(liftLevel({ ...base, lifts: 4 })).toBeGreaterThan(liftLevel({ ...base, lifts: 1 }));
    expect(liftLevel({ ...base, speed: 0 })).toBeLessThan(liftLevel(base) * 0.2);
  });
});
