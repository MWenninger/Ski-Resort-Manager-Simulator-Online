import { describe, expect, it } from 'vitest';
import { FrameProfile } from './frame-profile';

describe('FrameProfile', () => {
  it('fasst Abschnitte, Bildrate und CPU-Summe zusammen', () => {
    const profile = new FrameProfile();
    for (let i = 0; i < 10; i++) profile.record({ interval: 20, parts: { sim: 4, render: 6 }, steps: 2 });
    const summary = profile.summary();
    expect(summary.frames).toBe(10);
    expect(summary.fps).toBe(50);
    expect(summary.cpu.mean).toBe(10);
    expect(summary.parts.map((p) => p.name)).toEqual(['render', 'sim']);
    expect(summary.steps.mean).toBe(2);
  });

  it('hält nur das gleitende Fenster und zählt fehlende Abschnitte als 0', () => {
    const profile = new FrameProfile(3);
    profile.record({ interval: 10, parts: { a: 100 }, steps: 0 });
    for (let i = 0; i < 3; i++) profile.record({ interval: 10, parts: { b: 1 }, steps: 0 });
    const summary = profile.summary();
    expect(summary.frames).toBe(3);
    expect(summary.parts.find((p) => p.name === 'a')).toBeUndefined();
    profile.reset();
    expect(profile.summary().frames).toBe(0);
  });
});
