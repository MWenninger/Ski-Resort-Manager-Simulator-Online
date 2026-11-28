import { describe, expect, it } from 'vitest';
import { GAME_SECONDS_PER_REAL_SECOND } from '../core/loop';
import { GAME_SPEEDS } from '../core/state';
import {
  DISPLAY_MAX_FRAME_SECONDS,
  DISPLAY_RATE_BASE,
  DISPLAY_RATE_MAX,
  DISPLAY_STALL_SECONDS,
  DisplayClock,
  displayRate,
  smoothToward,
} from './display-clock';

describe('Anzeigeuhr', () => {
  it('Spieltempo und Tempo-Stufen bleiben unverändert', () => {
    expect(GAME_SECONDS_PER_REAL_SECOND).toBe(240);
    expect(GAME_SPEEDS).toEqual([0, 1, 3, 5, 10]);
  });

  it('Anzeigegeschwindigkeit je Tempo: Pause steht, 1× ruhig, hohe Stufen bis zur Obergrenze', () => {
    expect(displayRate(0)).toBe(0);
    expect(displayRate(1)).toBe(DISPLAY_RATE_BASE);
    expect(displayRate(3)).toBe(3 * DISPLAY_RATE_BASE);
    expect(displayRate(5)).toBe(5 * DISPLAY_RATE_BASE);
    expect(displayRate(10)).toBe(DISPLAY_RATE_MAX);
    for (const speed of GAME_SPEEDS) {
      expect(displayRate(speed)).toBeLessThanOrEqual(DISPLAY_RATE_MAX);
      // Deutlich langsamer als die Simulation: bei 1× rund 120-mal.
      if (speed > 0) expect(displayRate(speed)).toBeLessThan(speed * GAME_SECONDS_PER_REAL_SECOND / 10);
    }
    // Monoton: schnelleres Tempo ist nie langsamer.
    for (let i = 1; i < GAME_SPEEDS.length; i++) {
      expect(displayRate(GAME_SPEEDS[i] ?? 0)).toBeGreaterThanOrEqual(displayRate(GAME_SPEEDS[i - 1] ?? 0));
    }
  });

  it('läuft mit der Anzeigegeschwindigkeit, solange die Spielzeit weiterläuft', () => {
    const clock = new DisplayClock();
    let gameTime = 0;
    for (let i = 0; i < 30; i++) {
      gameTime += 8;
      clock.advance(1 / 30, 1, gameTime);
    }
    expect(clock.time).toBeCloseTo(DISPLAY_RATE_BASE, 6);
  });

  it('steht in der Pause und bei stehender Spielzeit (offenes Fenster)', () => {
    const clock = new DisplayClock();
    clock.advance(0.1, 1, 10);
    const before = clock.time;
    clock.advance(0.1, 0, 10);
    expect(clock.time).toBe(before);
    // Tempo 1×, aber keine Schritte: kurz weiter (gegen Ruckeln), dann Stillstand.
    let t = clock.time;
    for (let i = 0; i < 20; i++) clock.advance(0.05, 1, 10);
    const stalledGain = clock.time - t;
    expect(stalledGain).toBeLessThanOrEqual((DISPLAY_STALL_SECONDS + 0.05) * DISPLAY_RATE_BASE + 1e-9);
    t = clock.time;
    clock.advance(0.05, 1, 10);
    expect(clock.time).toBe(t);
    // Läuft die Spielzeit wieder, läuft auch die Uhr.
    clock.advance(0.05, 1, 22);
    expect(clock.time).toBeGreaterThan(t);
  });

  it('kürzt lange Bildabstände und springt nie zurück', () => {
    const clock = new DisplayClock();
    clock.advance(5, 10, 100);
    expect(clock.time).toBeCloseTo(DISPLAY_MAX_FRAME_SECONDS * DISPLAY_RATE_MAX, 6);
    const t = clock.time;
    clock.advance(-1, 1, 200);
    expect(clock.time).toBe(t);
  });

  it('Glättung folgt dem Ziel unabhängig von der Bildrate', () => {
    expect(smoothToward(0, 10, 0, 1)).toBe(0);
    expect(smoothToward(0, 10, 1, 0)).toBe(10);
    expect(smoothToward(0, 10, 1, 1)).toBeCloseTo(10 * (1 - Math.exp(-1)), 6);
    let fine = 0;
    for (let i = 0; i < 60; i++) fine = smoothToward(fine, 10, 1 / 60, 0.6);
    const coarse = smoothToward(0, 10, 1, 0.6);
    expect(fine).toBeCloseTo(coarse, 6);
  });
});
