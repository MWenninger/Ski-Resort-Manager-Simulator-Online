import { describe, expect, it } from 'vitest';
import {
  COUNT_HYSTERESIS,
  DEFAULT_SKILL_SHARES,
  FLOW_SKI_SPEED,
  flowAlong,
  flowLateral,
  occupancyFraction,
  seatOccupied,
  shownCount,
  skillFromShares,
} from './display-flow';


describe('Strom der Gäste in Sesseln und auf Pisten', () => {
  it('Belegung: Anteil der Plätze, zwischen 0 und 1', () => {
    expect(occupancyFraction(0, 100)).toBe(0);
    expect(occupancyFraction(25, 100)).toBe(0.25);
    expect(occupancyFraction(500, 100)).toBe(1);
    expect(occupancyFraction(5, 0)).toBe(0);
  });

  it('Sitzbelegung ist je Umlauf fest und trifft im Mittel den Anteil', () => {
    let occupied = 0;
    const total = 4000;
    for (let i = 0; i < total; i++) if (seatOccupied('lift-1', i % 50, Math.floor(i / 50), i % 4, 0.3)) occupied++;
    expect(occupied / total).toBeGreaterThan(0.25);
    expect(occupied / total).toBeLessThan(0.35);
    expect(seatOccupied('lift-1', 3, 7, 2, 0.5)).toBe(seatOccupied('lift-1', 3, 7, 2, 0.5));
    expect(seatOccupied('lift-1', 3, 7, 2, 0)).toBe(false);
    expect(seatOccupied('lift-1', 3, 7, 2, 1)).toBe(true);
  });

  it('Können nach Anteilen; ohne Gäste gelten die Standard-Anteile', () => {
    expect(skillFromShares(0.1, { beginner: 1, intermediate: 0, expert: 0 })).toBe('beginner');
    expect(skillFromShares(0.9, { beginner: 0, intermediate: 0, expert: 2 })).toBe('expert');
    expect(skillFromShares(0.5, { beginner: 1, intermediate: 1, expert: 1 })).toBe('intermediate');
    expect(skillFromShares(0.1, { beginner: 0, intermediate: 0, expert: 0 })).toBe('beginner');
    expect(skillFromShares(0.99, { beginner: 0, intermediate: 0, expert: 0 })).toBe('expert');
    expect(DEFAULT_SKILL_SHARES.beginner + DEFAULT_SKILL_SHARES.intermediate + DEFAULT_SKILL_SHARES.expert).toBeCloseTo(1, 9);
  });

  it('Figuren auf der Piste fahren mit begrenztem Tempo und beginnen unten angekommen wieder oben', () => {
    const length = 800;
    const [, max] = FLOW_SKI_SPEED;
    for (let k = 0; k < 20; k++) {
      const key = `piste-1#${k}`;
      const a = flowAlong(key, 50, length);
      const b = flowAlong(key, 50.5, length);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(length);
      const moved = (b - a + length) % length;
      expect(moved).toBeLessThanOrEqual(0.5 * max + 1e-9);
      expect(moved).toBeGreaterThan(0);
      expect(Math.abs(flowLateral(key, a))).toBeLessThanOrEqual(1);
    }
    expect(flowAlong('x', 10, 0)).toBe(0);
  });

  it('gezeigte Anzahl folgt erst ab der Hysterese (kein Flackern)', () => {
    expect(shownCount(5, 5 + COUNT_HYSTERESIS * 0.9)).toBe(5);
    expect(shownCount(5, 5 - COUNT_HYSTERESIS * 0.9)).toBe(5);
    expect(shownCount(5, 7.2)).toBe(7);
    expect(shownCount(5, 0.1)).toBe(0);
  });
});
