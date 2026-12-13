// Klangmischung: reine Regeln für die Lautstärke des Liftgeräuschs.
import { describe, expect, it } from 'vitest';
import { EDGE_GAIN_MAX, liftLevel, nearness, snowMix, SNOW_SILENCE, WIND_GAIN_MAX, WIND_SILENCE, windMix } from './audio-mix';
import type { DriveTelemetry } from './view';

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

const ride: DriveTelemetry = { speed: 12, grounded: true, braking: false, surface: 'piste', x: 0, z: 0 };

describe('Schneegeräusch', () => {
  it('im Stand und außerhalb des Fahrmodus still', () => {
    expect(snowMix({ ...ride, speed: 0 }, true)).toEqual(SNOW_SILENCE);
    expect(snowMix({ ...ride, speed: 0, braking: true }, true).scratch.gain).toBe(0);
    expect(snowMix(ride, false)).toEqual(SNOW_SILENCE);
  });

  it('leises Zischen ab etwa 1 m/s', () => {
    const slow = snowMix({ ...ride, speed: 1 }, true).base;
    expect(slow.gain).toBeGreaterThan(0.01);
    expect(slow.gain).toBeLessThan(0.1);
  });

  it('Lautstärke und Frequenz wachsen mit dem Tempo, Obergrenze bei 25 m/s', () => {
    let last = snowMix({ ...ride, speed: 1 }, true).base;
    for (const speed of [2, 5, 10, 15, 20, 25]) {
      const now = snowMix({ ...ride, speed }, true).base;
      expect(now.gain).toBeGreaterThan(last.gain);
      expect(now.frequency).toBeGreaterThan(last.frequency);
      last = now;
    }
    expect(snowMix({ ...ride, speed: 40 }, true).base).toEqual(snowMix({ ...ride, speed: 25 }, true).base);
    expect(last.gain).toBeLessThanOrEqual(0.4);
  });

  it('Tiefschnee ist leiser und dumpfer als Piste', () => {
    const piste = snowMix(ride, true).base;
    const powder = snowMix({ ...ride, surface: 'powder' }, true).base;
    expect(powder.gain).toBeLessThan(piste.gain);
    expect(powder.frequency).toBeLessThan(piste.frequency);
  });

  it('Fels kratzt leise, auch ohne Bremsen', () => {
    expect(snowMix(ride, true).scratch.gain).toBe(0);
    expect(snowMix({ ...ride, surface: 'rock' }, true).scratch.gain).toBeGreaterThan(0);
  });

  it('in der Luft stark gedämpft und ohne Kratzen', () => {
    const air = snowMix({ ...ride, grounded: false, surface: 'air', braking: true }, true);
    expect(air.base.gain).toBeLessThan(snowMix(ride, true).base.gain * 0.3);
    expect(air.scratch.gain).toBe(0);
  });

  it('im Lift still', () => {
    expect(snowMix({ ...ride, surface: 'lift' }, true)).toEqual(SNOW_SILENCE);
  });

  it('Bremsen kratzt lauter und höher, aber nur über 2 m/s', () => {
    const free = snowMix(ride, true).scratch;
    const brake = snowMix({ ...ride, braking: true }, true).scratch;
    expect(brake.gain).toBeGreaterThan(free.gain);
    expect(brake.frequency).toBeGreaterThan(free.frequency);
    expect(snowMix({ ...ride, speed: 1.5, braking: true }, true).scratch.gain).toBe(0);
    expect(snowMix({ ...ride, speed: 2, braking: true }, true).scratch.gain).toBe(0);
    expect(snowMix({ ...ride, speed: 4, braking: true }, true).scratch.gain).toBeGreaterThan(0.1);
  });

  it('Bremsen im Tiefschnee kratzt leiser als auf der Piste', () => {
    const piste = snowMix({ ...ride, braking: true }, true).scratch.gain;
    const powder = snowMix({ ...ride, braking: true, surface: 'powder' }, true).scratch.gain;
    expect(powder).toBeLessThan(piste);
  });
});

describe('windMix', () => {
  const run = { speed: 20, grounded: true, braking: false, surface: 'piste', x: 0, z: 0 } as const;
  it('still im Stand, im Lift und außerhalb des Fahrmodus', () => {
    expect(windMix({ ...run, speed: 2 }, true)).toEqual(WIND_SILENCE);
    expect(windMix({ ...run, surface: 'lift' }, true)).toEqual(WIND_SILENCE);
    expect(windMix(run, false)).toEqual(WIND_SILENCE);
  });
  it('Wind wächst mit dem Tempo und bleibt leise', () => {
    let last = 0;
    for (const speed of [8, 14, 20, 28, 34]) {
      const g = windMix({ ...run, speed }, true).wind.gain;
      expect(g).toBeGreaterThan(last);
      last = g;
    }
    expect(windMix({ ...run, speed: 60, grounded: false }, true).wind.gain).toBeLessThanOrEqual(WIND_GAIN_MAX * 1.25);
  });
  it('Kantenzischen nur am Boden, ohne Bremsen, auf Piste oder Fels', () => {
    expect(windMix(run, true).edge.gain).toBeGreaterThan(0);
    expect(windMix({ ...run, braking: true }, true).edge.gain).toBe(0);
    expect(windMix({ ...run, grounded: false, surface: 'air' }, true).edge.gain).toBe(0);
    expect(windMix({ ...run, surface: 'powder' }, true).edge.gain).toBe(0);
    expect(windMix({ ...run, speed: 34 }, true).edge.gain).toBeLessThanOrEqual(EDGE_GAIN_MAX);
  });
});
