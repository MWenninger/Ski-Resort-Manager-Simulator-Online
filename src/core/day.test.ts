// Nachtsprung: shiftGuestTimes verschiebt alle Zeitfelder der Gäste je Aktivitätsart um dieselbe Zeit.
import { describe, expect, it } from 'vitest';
import { shiftGuestTimes } from './day';
import type { Guest, GuestActivity } from './state';

function guestWith(activity: GuestActivity, extra: Partial<Guest> = {}): Guest {
  return {
    id: 'guest-1',
    skill: 'beginner',
    activity,
    position: { x: 0, y: 0, z: 0 },
    arrivedAt: 1000,
    departAt: 5000,
    runs: 0,
    ...extra,
  };
}

const DELTA = 60_000;

describe('shiftGuestTimes', () => {
  it('verschiebt Ankunft, Aufenthaltsende und Weckzeit bei jedem Gast', () => {
    const g = guestWith({ kind: 'queueing', liftId: 'l', since: 900 }, { wake: 1200 });
    shiftGuestTimes([g], DELTA);
    expect(g.arrivedAt).toBe(1000 + DELTA);
    expect(g.departAt).toBe(5000 + DELTA);
    expect(g.wake).toBe(1200 + DELTA);
  });

  it('lässt eine fehlende Weckzeit fehlen', () => {
    const g = guestWith({ kind: 'queueing', liftId: 'l', since: 900 });
    shiftGuestTimes([g], DELTA);
    expect(g.wake).toBeUndefined();
  });

  it('Schlange: since', () => {
    const a: GuestActivity = { kind: 'queueing', liftId: 'l', since: 900 };
    shiftGuestTimes([guestWith(a)], DELTA);
    expect(a).toEqual({ kind: 'queueing', liftId: 'l', since: 900 + DELTA });
  });

  it('Lift und Piste: since und until, der Fortschritt bleibt', () => {
    const ride: GuestActivity = { kind: 'riding', liftId: 'l', progress: 0.3, since: 100, until: 400 };
    const ski: GuestActivity = { kind: 'skiing', pisteId: 'p', progress: 0.5, since: 200, until: 300, part: 1 };
    shiftGuestTimes([guestWith(ride), guestWith(ski)], DELTA);
    expect(ride).toEqual({ kind: 'riding', liftId: 'l', progress: 0.3, since: 100 + DELTA, until: 400 + DELTA });
    expect(ski).toEqual({ kind: 'skiing', pisteId: 'p', progress: 0.5, since: 200 + DELTA, until: 300 + DELTA, part: 1 });
  });

  it('Lift ohne Zeitfelder bleibt ohne Zeitfelder', () => {
    const ride: GuestActivity = { kind: 'riding', liftId: 'l', progress: 0.3 };
    shiftGuestTimes([guestWith(ride)], DELTA);
    expect(ride).toEqual({ kind: 'riding', liftId: 'l', progress: 0.3 });
  });

  it('Gehen und Abreise: since, Start und Ziel bleiben', () => {
    const walk: GuestActivity = { kind: 'walking', target: { x: 5, z: 6 }, from: { x: 1, z: 2 }, since: 50 };
    const leave: GuestActivity = { kind: 'leaving', target: { x: 7, z: 8 }, since: 60 };
    shiftGuestTimes([guestWith(walk), guestWith(leave)], DELTA);
    expect(walk).toEqual({ kind: 'walking', target: { x: 5, z: 6 }, from: { x: 1, z: 2 }, since: 50 + DELTA });
    expect(leave).toEqual({ kind: 'leaving', target: { x: 7, z: 8 }, since: 60 + DELTA });
  });

  it('Einkehr: since und until verschieben; until null (noch unterwegs) bleibt null', () => {
    const resume = { pisteId: 'p', progress: 0.4 };
    const eating: GuestActivity = { kind: 'eating', hutId: 'h', target: { x: 1, z: 1 }, until: 700, resume, since: 600 };
    const going: GuestActivity = { kind: 'eating', hutId: 'h', target: { x: 1, z: 1 }, until: null, resume, since: 650 };
    shiftGuestTimes([guestWith(eating), guestWith(going)], DELTA);
    expect(eating).toMatchObject({ until: 700 + DELTA, since: 600 + DELTA, resume });
    expect(going).toMatchObject({ until: null, since: 650 + DELTA });
  });

  it('Aktivität ohne since (von außen eingefügt) bekommt keines dazu', () => {
    const a: GuestActivity = { kind: 'walking', target: { x: 1, z: 1 } };
    shiftGuestTimes([guestWith(a)], DELTA);
    expect(a).toEqual({ kind: 'walking', target: { x: 1, z: 1 } });
  });

  it('verschiebt alle Gäste der Liste, negative Verschiebung zurück', () => {
    const gs = [guestWith({ kind: 'queueing', liftId: 'l', since: 10 }), guestWith({ kind: 'queueing', liftId: 'l', since: 20 })];
    shiftGuestTimes(gs, DELTA);
    shiftGuestTimes(gs, -DELTA);
    expect(gs.map((g) => g.arrivedAt)).toEqual([1000, 1000]);
    expect(gs.map((g) => (g.activity.kind === 'queueing' ? g.activity.since : -1))).toEqual([10, 20]);
  });
});
