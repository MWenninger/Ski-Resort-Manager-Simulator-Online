import { describe, expect, it } from 'vitest';
import { OPEN_SECONDS } from '../core/day';
import { createFixtureState } from '../core/testing/fixture';
import { recordBoarding } from '../core/lift-usage';
import {
  boostText,
  clockText,
  inspectLine,
  liftUtilization,
  MAX_RIDER_NOTICES,
  queueText,
  RIDER_KEYS,
  selectNotices,
  speedKmh,
  type HudNotice,
} from './inspect';

describe('Inspektionszeile', () => {
  it('Piste: Name, Steigung und Auslastung', () => {
    const piste = { id: 'piste-3', difficulty: 'blue', name: 'Blau 3' } as const;
    expect(inspectLine({ kind: 'piste', piste, slope: 0.22, load: 0.64 })).toBe('Blau 3 · Steigung 22 % · Auslastung 64 %');
  });

  it('Piste ohne gespeicherten Namen nimmt Farbe und Nummer; fehlende Angaben fallen weg', () => {
    expect(inspectLine({ kind: 'piste', piste: { id: 'piste-7', difficulty: 'red' }, slope: 0.3 })).toBe('Rot 7 · Steigung 30 %');
    expect(inspectLine({ kind: 'piste' })).toBe('Piste');
    expect(inspectLine({ kind: 'piste', piste: { id: 'piste-7', difficulty: 'red' }, load: 1.3 })).toBe('Rot 7 · Auslastung 130 %');
  });

  it('abseits, Fels, Luft', () => {
    expect(inspectLine({ kind: 'powder' })).toBe('Abseits · Tiefschnee');
    expect(inspectLine({ kind: 'rock' })).toBe('Fels');
    expect(inspectLine({ kind: 'air' })).toBe('');
  });

  it('Lift: Name, Schlange und Auslastung', () => {
    const lift = { id: 'lift-2', type: 'chair4', name: 'Sessellift 2' } as const;
    expect(inspectLine({ kind: 'lift', lift, queueSeconds: 180, utilization: 0.78 })).toBe('Sessellift 2 · Schlange 3 Min. · Auslastung 78 %');
    expect(inspectLine({ kind: 'lift' })).toBe('Lift');
    expect(inspectLine({ kind: 'lift', lift: { id: 'lift-5', type: 'gondola' }, queueSeconds: 0 })).toBe('Gondel 5 · keine Schlange');
  });

  it('Schlange: kurz, lang, unbegrenzt', () => {
    expect(queueText(10)).toBe('keine Schlange');
    expect(queueText(40)).toBe('Schlange 1 Min.');
    expect(queueText(Infinity)).toBe('Schlange unbegrenzt');
  });
});

describe('Anzeigewerte', () => {
  it('Lift-Auslastung aus den Einstiegen der letzten Stunde', () => {
    const state = createFixtureState();
    const lift = state.lifts[0]!;
    expect(liftUtilization(lift, OPEN_SECONDS)).toBe(0);
    for (let m = 0; m < 30; m++) recordBoarding(lift.usage, OPEN_SECONDS + m * 60, 10);
    const u = liftUtilization(lift, OPEN_SECONDS + 30 * 60);
    // 300 Einstiege in der letzten Stunde bei 1.200 P/h Kapazität (20 je Minute)
    expect(u).toBeGreaterThan(0.2);
    expect(u).toBeLessThan(0.3);
    expect(liftUtilization({ capacityPerMinute: 0, usage: lift.usage }, OPEN_SECONDS)).toBe(0);
  });

  it('Uhrzeit wie auf der HUD-Karte', () => {
    const state = createFixtureState();
    state.time = OPEN_SECONDS;
    expect(clockText(state)).toMatch(/ · 08:30$/);
    state.time = OPEN_SECONDS + 3600;
    expect(clockText(state)).toMatch(/ · 09:30$/);
    state.time = 17 * 3600;
    expect(clockText(state)).toMatch(/ · 17:00 · geschlossen$/);
  });

  it('Tempo in km/h, Zeitraffer-Hinweis', () => {
    expect(speedKmh(25)).toBe(90);
    expect(speedKmh(0)).toBe(0);
    expect(speedKmh(-3)).toBe(0);
    expect(speedKmh(Number.NaN)).toBe(0);
    expect(boostText(1)).toBe('');
    expect(boostText(20)).toBe('Zeitraffer ×20');
  });

  it('Tastenzeile enthält die wesentlichen Tasten, seit 2.5.33 auch Ich-Sicht (C) und große Karte (M)', () => {
    const keys = RIDER_KEYS.map((k) => k.key);
    for (const key of ['Esc', 'E', 'R', 'Leertaste', 'W', 'S', 'C', 'M']) expect(keys).toContain(key);
  });
});

describe('Auswahl der Warnungen', () => {
  const list: HudNotice[] = [
    { text: 'a', level: 'warn' },
    { text: 'b', level: 'bad' },
    { text: 'c', level: 'warn' },
    { text: 'd', level: 'bad' },
  ];
  it('dringende zuerst, höchstens MAX_RIDER_NOTICES', () => {
    const shown = selectNotices(list);
    expect(shown).toHaveLength(MAX_RIDER_NOTICES);
    expect(shown.map((n) => n.text)).toEqual(['b', 'd']);
    expect(selectNotices(list, 3).map((n) => n.text)).toEqual(['b', 'd', 'a']);
    expect(selectNotices([])).toEqual([]);
  });
});
