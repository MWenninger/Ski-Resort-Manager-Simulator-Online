// Talfahrt in der Oberfläche: Zeilen im Info-Fenster der Gondel und Warnungen zum Weg ins Tal.
import { LIFT_FULL_MIN_WAIT } from '../skiers/guest-sim/tuning';
import { describe, expect, it } from 'vitest';
import { createLiftUsage, type Guest, type Lift, type LiftType, type Piste, type Vec2 } from '../core/state';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { descentRow, hasDescentSwitch, liftGuestCounts, liftInfoRows } from './info-panel';
import { HELP_SECTIONS } from './help-panel';
import { computeWarnings, valleyWarnings } from './warnings';
import type { Terrain } from '../core/terrain';
import { buildNetwork } from '../skiers/network';
import { valleyCheck } from '../skiers/reachability';

const terrain = createFixtureTerrain();

function lift(id: string, type: LiftType, bottom: Vec2, top: Vec2, extra: Partial<Lift> = {}): Lift {
  return { id, type, bottom, top, capacityPerMinute: 60, speed: 5, builtAt: 0, feeder: false, usage: createLiftUsage(0), ...extra };
}

function guest(id: string, activity: Guest['activity']): Guest {
  return { id, skill: 'beginner', activity, position: { x: 0, y: 0, z: 0 }, arrivedAt: 0, departAt: 1e9, runs: 0 };
}

function gondolaState(extra: Partial<Lift> = {}, pistes: Piste[] = []) {
  const state = createFixtureState();
  state.lifts = [lift('g', 'gondola', { x: 0, z: 300 }, { x: 0, z: -400 }, { feeder: true, ...extra })];
  state.pistes = pistes;
  return state;
}

const VALLEY_RUN: Piste = {
  id: 'p',
  points: [
    { x: 30, z: -400 },
    { x: 60, z: -100 },
    { x: 30, z: 250 },
  ],
  difficulty: 'red',
  width: 30,
  builtAt: 0,
  condition: 100,
};

describe('Info-Fenster: Talfahrt der Gondel', () => {
  it('zählt Bergfahrt-Schlange und Talfahrt getrennt', () => {
    const guests = [
      guest('a', { kind: 'queueing', liftId: 'g', since: 0 }),
      guest('b', { kind: 'queueing', liftId: 'g:middle', since: 0 }),
      guest('c', { kind: 'queueing', liftId: 'g:down', since: 0 }),
      guest('d', { kind: 'queueing', liftId: 'g:down', since: 0 }),
      guest('e', { kind: 'riding', liftId: 'g:down', progress: 0.5 }),
      guest('f', { kind: 'riding', liftId: 'g', progress: 0.5 }),
      guest('x', { kind: 'queueing', liftId: 'other', since: 0 }),
    ];
    expect(liftGuestCounts(guests, 'g')).toEqual({ queue: 2, descent: { riding: 1, waiting: 2 } });
  });

  it('zeigt die Zeile Talfahrt nur bei Gondeln', () => {
    const gondola = lift('g', 'gondola', { x: 0, z: 300 }, { x: 0, z: -400 });
    const chair = lift('c', 'chair4', { x: 0, z: 300 }, { x: 0, z: -400 });
    const labels = (l: Lift) => liftInfoRows(l, 0, 0, [], { riding: 0, waiting: 0 }).map((r) => r.label);
    expect(labels(gondola)).toContain('Talfahrt');
    expect(labels(chair)).not.toContain('Talfahrt');
    expect(liftInfoRows(gondola, 0, 0).map((r) => r.label)).not.toContain('Talfahrt');
    expect(hasDescentSwitch(gondola)).toBe(true);
    expect(hasDescentSwitch(chair)).toBe(false);
  });

  it('nennt Kabinen, Wartende und Wartezeit; gesperrt, wenn abgeschaltet', () => {
    const gondola = lift('g', 'gondola', { x: 0, z: 300 }, { x: 0, z: -400 });
    expect(descentRow(gondola, { riding: 3, waiting: 0 }).value).toBe('3 in Kabinen, 0 warten oben');
    expect(descentRow(gondola, { riding: 3, waiting: 120 }).value).toMatch(/^3 in Kabinen, 120 warten oben, ca\. 2 Min\. Wartezeit$/);
    expect(descentRow({ ...gondola, descentAllowed: false }, { riding: 0, waiting: 0 }).value).toBe('gesperrt');
    expect(descentRow({ ...gondola, descentAllowed: true }, { riding: 0, waiting: 0 }).value).toMatch(/Kabinen/);
  });
});

describe('Warnungen: Weg ins Tal', () => {
  /** Derselbe Hang doppelt so steil (60 %): ein Fußweg direkt bergauf ist dort zu steil. */
  const steep: Terrain = { ...terrain, heightAt: (x, z) => 2 * terrain.heightAt(x, z) };
  /** Gondel g (Zubringer) und ein Sessellift c (Zubringer), dessen Bergstation `top` neben der Gondel-Bergstation liegt. */
  function pairState(top: Vec2, gondola: Partial<Lift> = {}) {
    const state = gondolaState(gondola);
    state.lifts.push(lift('c', 'chair4', { x: 200, z: 300 }, top, { feeder: true }));
    return state;
  }

  it('gelb, wenn nur die Talfahrt der Gondel ins Tal führt', () => {
    const warnings = valleyWarnings(gondolaState(), terrain);
    expect(warnings).toEqual([{ text: 'Kein Pistenweg ins Tal – Gäste fahren mit Gondel g hinunter', level: 'warn' }]);
  });

  it('rot, wenn die Talfahrt gesperrt ist und keine Piste ins Tal führt (Hinweis nur bei der Gondel)', () => {
    const warnings = valleyWarnings(gondolaState({ descentAllowed: false }), terrain);
    expect(warnings).toEqual([{ text: 'Gondel g: kein Weg ins Tal – baue eine Piste ins Tal oder erlaube die Talfahrt von Gondel g', level: 'bad' }]);
  });

  it('rot ohne Gondel in Reichweite: nur „baue eine Piste ins Tal“', () => {
    const state = createFixtureState();
    state.lifts = [lift('c', 'chair4', { x: 0, z: 300 }, { x: 0, z: -400 }, { feeder: true })];
    expect(valleyWarnings(state, terrain)).toEqual([{ text: 'Sessellift c: kein Weg ins Tal – baue eine Piste ins Tal', level: 'bad' }]);
  });

  it('rot mit Zahlen, wenn die Gondel-Bergstation knapp zu hoch liegt; die Gondel selbst bleibt gelb und wird genannt', () => {
    // 40 m unterhalb der Gondel-Bergstation am 60-%-Hang: 24 m höher, erlaubt max(10 m, 30 % von 40 m) = 12 m
    const warnings = valleyWarnings(pairState({ x: 0, z: -360 }), steep);
    expect(warnings).toEqual([
      { text: 'Sessellift c: kein Weg ins Tal – Bergstation Gondel g ist 40 m entfernt, aber 24 m höher (erlaubt 12 m); baue eine Piste ins Tal', level: 'bad' },
      { text: 'Kein Pistenweg ins Tal von Gondel g – Gäste fahren mit Gondel g hinunter', level: 'warn' },
    ]);
  });

  it('rot mit Zahlen, wenn die Gondel-Bergstation knapp außerhalb des Verbindungsradius liegt', () => {
    const warnings = valleyWarnings(pairState({ x: 0, z: -300 }), terrain);
    expect(warnings[0]).toEqual({ text: 'Sessellift c: kein Weg ins Tal – Bergstation Gondel g ist 100 m entfernt (erlaubt 80 m); baue eine Piste ins Tal', level: 'bad' });
  });

  it('gelb für beide, wenn die Gondel-Bergstation zu Fuß erreichbar ist (30 % Steigung)', () => {
    // dieselbe Lage am 30-%-Hang: 12 m höher auf 40 m, genau erlaubt
    expect(valleyWarnings(pairState({ x: 0, z: -360 }), terrain)).toEqual([{ text: 'Kein Pistenweg ins Tal – Gäste fahren mit Gondel g hinunter', level: 'warn' }]);
  });

  it('gesperrte Talfahrt in Reichweite: beide Lifte in einer roten Meldung, keiner gelb', () => {
    const warnings = valleyWarnings(pairState({ x: 0, z: -360 }, { descentAllowed: false }), terrain);
    expect(warnings).toEqual([{ text: 'Gondel g, Sessellift c: kein Weg ins Tal – baue eine Piste ins Tal oder erlaube die Talfahrt von Gondel g', level: 'bad' }]);
  });

  it('keine Meldung, wenn eine Piste ins Tal führt (auch bei gesperrter Talfahrt)', () => {
    expect(valleyWarnings(gondolaState({}, [VALLEY_RUN]), terrain)).toEqual([]);
    expect(valleyWarnings(gondolaState({ descentAllowed: false }, [VALLEY_RUN]), terrain)).toEqual([]);
  });

  it('gelb nennt die Lifte, wenn nicht alle nur über die Talfahrt ins Tal kommen', () => {
    // Sessellift v fährt im Tal (Zubringer) mit eigener Piste ins Tal; Sessellift c kommt nur über die Talfahrt hinunter.
    const state = pairState({ x: 0, z: -360 });
    state.lifts.push(lift('v', 'chair4', { x: 400, z: 300 }, { x: 400, z: -100 }, { feeder: true }));
    state.pistes = [{ ...VALLEY_RUN, id: 'pv', points: [{ x: 430, z: -100 }, { x: 430, z: 250 }] }];
    expect(valleyWarnings(state, terrain)).toEqual([{ text: 'Kein Pistenweg ins Tal von Sessellift c – Gäste fahren mit Gondel g hinunter', level: 'warn' }]);
  });

  it('gelb erscheint nur, wenn die Talfahrt überlastet ist (Wartezeit ab 3 Minuten)', () => {
    const state = pairState({ x: 0, z: -360 });
    const waits = (seconds: number): Map<string, number> => new Map([['g', seconds]]);
    expect(valleyWarnings(state, terrain, undefined, waits(0))).toEqual([]);
    expect(valleyWarnings(state, terrain, undefined, waits(LIFT_FULL_MIN_WAIT - 1))).toEqual([]);
    const text = valleyWarnings(state, terrain, undefined, waits(LIFT_FULL_MIN_WAIT))[0]?.text ?? '';
    expect(text).toContain('Gäste fahren mit Gondel g hinunter – lange Schlange an der Talfahrt (3 Min.), baue eine Piste ins Tal');
  });

  it('kein Lift steht in beiden Meldungen', () => {
    for (const [state, ground] of [[pairState({ x: 0, z: -360 }), steep], [pairState({ x: 0, z: -300 }), terrain], [pairState({ x: 0, z: -360 }), terrain]] as const) {
      const check = valleyCheck(ground, buildNetwork(state, ground));
      expect(check.stranded.filter((id) => check.descentOnlyLifts.includes(id))).toEqual([]);
    }
  });

  it('läuft über computeWarnings mit Gelände und bleibt ohne Gelände aus', () => {
    const state = gondolaState({ descentAllowed: false });
    expect(computeWarnings(state, [], terrain).some((w) => /kein Weg ins Tal/.test(w.text))).toBe(true);
    expect(computeWarnings(state, []).some((w) => /kein Weg ins Tal/.test(w.text))).toBe(false);
  });
});

describe('Hilfe', () => {
  it('erklärt die Talfahrt', () => {
    const text = JSON.stringify(HELP_SECTIONS);
    expect(text).toMatch(/Talfahrt/);
  });
});
