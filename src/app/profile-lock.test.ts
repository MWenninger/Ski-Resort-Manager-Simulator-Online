import { describe, expect, it } from 'vitest';
import { ProfileMode } from './view';

describe('ProfileMode: Sperre im Fahrmodus', () => {
  it('schaltet beim Sperren aus und lässt sich gesperrt nicht einschalten', () => {
    const profile = new ProfileMode();
    const seen: boolean[] = [];
    profile.onChange((on) => seen.push(on));
    profile.set(true);
    profile.setLocked(true);
    expect(profile.active).toBe(false);
    profile.toggle();
    profile.set(true);
    expect(profile.active).toBe(false);
    expect(seen).toEqual([true, false]);
  });

  it('nach der Entsperrung wieder schaltbar, ohne von selbst zurückzukehren', () => {
    const profile = new ProfileMode();
    profile.setLocked(true);
    profile.setLocked(false);
    expect(profile.active).toBe(false);
    profile.toggle();
    expect(profile.active).toBe(true);
  });
});
