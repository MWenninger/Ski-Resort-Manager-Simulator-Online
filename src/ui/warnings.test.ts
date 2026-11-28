import { describe, expect, it } from 'vitest';
import type { Guest } from '../core/state';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createLiftUsage } from '../core/state';
import { computeWarnings, moneyWarnings, groomedToastText, pisteCareWarning, liftFullWarningText, LOW_SATISFACTION_TEXT, missingPisteText, pisteTypeWarningText, visibleWarnings, MAX_VISIBLE_WARNINGS, type GiveUpRecord, type Warning } from './warnings';

function guest(id: string, activity: Guest['activity']): Guest {
  return { id, skill: 'beginner', activity, position: { x: 0, y: 0, z: 0 }, arrivedAt: 0, departAt: 1e9, runs: 0 };
}

describe('Warnungen', () => {
  it('meldet fehlenden Zubringer', () => {
    const state = createFixtureState();
    expect(computeWarnings(state, [])).toEqual([]);
    for (const lift of state.lifts) lift.feeder = false;
    expect(computeWarnings(state, [])[0]?.text).toMatch(/Zubringer/);
  });

  it('meldet lange Schlangen und überfüllte Pistenarten (nicht mehr je Piste)', () => {
    const state = createFixtureState();
    for (let i = 0; i < 300; i++) state.guests.push(guest(`q${i}`, { kind: 'queueing', liftId: 'lift-1', since: 0 }));
    for (let i = 0; i < 100; i++) state.guests.push(guest(`s${i}`, { kind: 'skiing', pisteId: 'piste-2', progress: 0.3 }));
    const texts = computeWarnings(state, []).map((w) => w.text);
    expect(texts.some((t) => /Schlange an Sessellift 1/.test(t))).toBe(true);
    expect(texts.some((t) => /^Rote Pisten überfüllt \(\d+ %\) – baue mehr rote Pisten$/.test(t))).toBe(true);
    expect(texts.some((t) => /Piste Rot 2 ist überfüllt/.test(t))).toBe(false);
  });

  it('meldet Aufgeber nur bei mehreren jüngeren und niedrige Zufriedenheit', () => {
    const state = createFixtureState();
    state.time = 10_000;
    const recent = Array.from({ length: 3 }, () => ({ time: 9_900, reason: 'nothingSuitable' as const }));
    expect(computeWarnings(state, recent).some((w) => /keine passende Piste/.test(w.text))).toBe(true);
    expect(computeWarnings(state, recent.map((r) => ({ ...r, time: 100 }))).length).toBe(0);
    state.satisfaction = 30;
    expect(computeWarnings(state, []).some((w) => /unzufrieden/.test(w.text))).toBe(true);
  });
});

describe('Warnungen nach Pistenart und Liftauslastung', () => {
  it('eine einzelne volle Piste meldet nichts, solange die Art insgesamt Platz hat', () => {
    const state = createFixtureState();
    const red = state.pistes[0];
    if (!red) throw new Error('Fixture ohne Piste');
    state.pistes.push({ ...red, id: 'piste-7', name: 'Rot 7', width: 60 });
    // 40 Gäste auf Rot 2 (über 100 %), Rot 7 leer und doppelt so breit
    for (let i = 0; i < 40; i++) state.guests.push(guest(`s${i}`, { kind: 'skiing', pisteId: 'piste-2', progress: 0.3 }));
    expect(computeWarnings(state, []).some((w) => /überfüllt/.test(w.text))).toBe(false);
    for (let i = 0; i < 80; i++) state.guests.push(guest(`t${i}`, { kind: 'skiing', pisteId: 'piste-7', progress: 0.3 }));
    expect(computeWarnings(state, []).some((w) => /^Rote Pisten überfüllt/.test(w.text))).toBe(true);
  });

  it('Text nennt die Art', () => {
    expect(pisteTypeWarningText({ difficulty: 'blue', load: 1.3 })).toBe('Blaue Pisten überfüllt (130 %) – baue mehr blaue Pisten');
    expect(pisteTypeWarningText({ difficulty: 'black', load: 1.05 })).toMatch(/^Schwarze Pisten überfüllt \(105 %\) – baue mehr schwarze Pisten$/);
  });

  it('volle Lifte mit Schlange: Warnung „Lifte voll“; Unzufriedenheit nennt die Liftkapazität', () => {
    const state = createFixtureState();
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.usage = { perMinute: new Array<number>(60).fill(lift.capacityPerMinute), lastMinute: Math.floor(state.time / 60), since: 0 };
    expect(computeWarnings(state, []).some((w) => /Lifte voll/.test(w.text))).toBe(false);
    // Ein Wartender allein ist noch keine Schlange (unter 3 Minuten), 100 Wartende schon.
    state.guests.push(guest('q1', { kind: 'queueing', liftId: 'lift-1', since: state.time }));
    expect(computeWarnings(state, []).some((w) => /Lifte voll/.test(w.text))).toBe(false);
    for (let i = 0; i < 100; i++) state.guests.push(guest(`q${i + 2}`, { kind: 'queueing', liftId: 'lift-1', since: state.time }));
    expect(computeWarnings(state, []).map((w) => w.text)).toContain(liftFullWarningText(1));
    lift.usage = createLiftUsage(state.time);
    expect(computeWarnings(state, []).some((w) => /Lifte voll/.test(w.text))).toBe(false);
    state.satisfaction = 30;
    expect(computeWarnings(state, []).map((w) => w.text)).toContain(LOW_SATISFACTION_TEXT);
    expect(LOW_SATISFACTION_TEXT).toMatch(/Liftkapazität/);
  });
});

describe('Warnung „keine Piste“ nach Können', () => {
  const records = (skill: GiveUpRecord['skill'], n = 3): GiveUpRecord[] => Array.from({ length: n }, () => ({ time: 9_900, reason: 'nothingSuitable', ...(skill ? { skill } : {}) }));

  it('nennt konkret, welche Gäste welche Pisten nicht finden', () => {
    expect(missingPisteText('beginner')).toBe('Anfänger finden keine blaue Piste – baue eine blaue Piste ab einer Bergstation');
    expect(missingPisteText('intermediate')).toMatch(/^Fortgeschrittene finden keine rote oder blaue Piste/);
    expect(missingPisteText('expert')).toMatch(/^Experten finden keine schwarze oder rote Piste – baue eine schwarze Piste/);
  });

  it('fasst nach Können zusammen und nennt den Lift, an dem es fehlt', () => {
    const state = createFixtureState();
    state.time = 10_000;
    // Die Piste an lift-1 ist rot: Anfänger (blau) fahren nur notfalls rot, Experten finden schwarz/rot.
    const texts = computeWarnings(state, [...records('beginner'), ...records('expert', 2)], createFixtureTerrain()).map((w) => w.text);
    expect(texts.filter((t) => /finden keine/.test(t))).toHaveLength(1);
    expect(texts.join('|')).toMatch(/Anfänger finden keine blaue Piste – baue eine blaue Piste ab der Bergstation von Sessellift 1/);
  });

  it('ohne Angabe des Könnens bleibt ein allgemeiner Text', () => {
    const state = createFixtureState();
    state.time = 10_000;
    expect(computeWarnings(state, records(undefined)).some((w) => /keine passende Piste/.test(w.text))).toBe(true);
  });
});

describe('Warnung „nirgends angebunden“', () => {
  it('meldet einen Lift ohne Anbindung mit dem Hinweis auf den Verbindungsradius; näher gebaut verschwindet sie', () => {
    const state = createFixtureState();
    const terrain = createFixtureTerrain();
    state.lifts.push({ ...(state.lifts[0] as NonNullable<(typeof state.lifts)[number]>), id: 'lift-8', name: 'Gondel 7', bottom: { x: 300, z: 0 }, top: { x: 300, z: -300 }, feeder: false });
    const texts = computeWarnings(state, [], terrain).map((w) => w.text);
    expect(texts).toContain('Gondel 7 ist nirgends angebunden – baue näher an die Station (höchstens 80 m)');
    expect(texts.some((t) => /Konnektor/.test(t))).toBe(false);
    // Talstation 67 m neben der Bergstation des ersten Lifts (0, -150), 9 m tiefer: Umstieg.
    const moved = state.lifts[1];
    if (!moved) throw new Error('kein zweiter Lift');
    moved.bottom = { x: 60, z: -120 };
    expect(computeWarnings(state, [], terrain).some((w) => /nirgends angebunden/.test(w.text))).toBe(false);
  });

  it('Piste mit Anfang knapp außerhalb des Radius: „oben keinen Anschluss“ mit Radius, innerhalb keine Warnung', () => {
    const terrain = createFixtureTerrain();
    const withStart = (x: number): string[] => {
      const state = createFixtureState();
      state.pistes.push({ id: 'piste-9', name: 'Blau 4', points: [{ x, z: -150 }, { x, z: 240 }], difficulty: 'blue', width: 30, builtAt: 0 , condition: 100});
      return computeWarnings(state, [], terrain).map((w) => w.text);
    };
    expect(withStart(-100)).toContain('Piste Blau 4 hat oben keinen Anschluss – Anfang höchstens 80 m neben die Bergstation');
    expect(withStart(-80).some((t) => /Blau 4/.test(t))).toBe(false);
  });

  it('eine Piste ab der Mittelstation einer Gondel hat oben Anschluss; die Schlange an der Mitte zählt', () => {
    const state = createFixtureState();
    const terrain = createFixtureTerrain();
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.type = 'gondola';
    lift.name = 'Gondel 1';
    // Anfang 40 m neben der Mittelstation, weit weg von „Rot 2“.
    state.pistes.push({ id: 'piste-5', name: 'Rot 5', points: [{ x: -40, z: 50 }, { x: -80, z: 240 }], difficulty: 'red', width: 30, builtAt: 0 , condition: 100});
    const hasStartWarning = (): boolean => computeWarnings(state, [], terrain).some((w) => /Rot 5 hat oben keinen Anschluss/.test(w.text));
    expect(hasStartWarning()).toBe(true);
    lift.middle = { x: 0, z: 50 };
    expect(hasStartWarning()).toBe(false);
    for (let i = 0; i < 300; i++) state.guests.push(guest(`m${i}`, { kind: 'queueing', liftId: 'lift-1:middle', since: 0 }));
    expect(computeWarnings(state, [], terrain).some((w) => /Schlange an Gondel 1/.test(w.text))).toBe(true);
  });

  it('meldet Pisten mit offenem Ende', () => {
    const state = createFixtureState();
    // Anfang 60 m neben der Bergstation (angebunden), Ende am Hang weit weg von jeder Talstation
    state.pistes.push({ id: 'piste-9', name: 'Blau 4', points: [{ x: -60, z: -150 }, { x: -200, z: 0 }], difficulty: 'blue', width: 30, builtAt: 0 , condition: 100});
    const texts = computeWarnings(state, [], createFixtureTerrain()).map((w) => w.text);
    expect(texts).toContain('Piste Blau 4 endet im Nichts – bis auf 80 m an eine Talstation oder ins Tal führen');
  });
});

describe('Warnungen zum Parkplatz', () => {
  it('meldet „Parkplatz voll“; auch weit vom Parkplatz ist der Zubringer ohne Warnung (Gäste gehen geradeaus)', () => {
    const state = createFixtureState();
    state.parking = { position: { x: 0, z: 400 }, capacity: 2 };
    expect(computeWarnings(state, [])).toEqual([]);
    for (let i = 0; i < 6; i++) state.guests.push(guest(`p${i}`, { kind: 'leaving', target: { x: 0, z: 0 } }));
    expect(computeWarnings(state, []).some((w) => /Parkplatz voll/.test(w.text))).toBe(true);
  });
});

describe('Warnung „keine Piste“ nennt den Grund', () => {
  const beginners: GiveUpRecord[] = Array.from({ length: 3 }, () => ({ time: 9_900, reason: 'nothingSuitable', skill: 'beginner' }));

  /** Fixture plus eine getrennte Gondel am Hang (nicht im Tal, kein Zubringer) mit einer blauen Piste. */
  function stateWithSeparateLift(): ReturnType<typeof createFixtureState> {
    const state = createFixtureState();
    state.time = 10_000;
    state.lifts.push({ ...(state.lifts[0] as NonNullable<(typeof state.lifts)[number]>), id: 'lift-8', name: 'Gondel 7', bottom: { x: -300, z: 0 }, top: { x: -300, z: -400 }, feeder: false });
    state.pistes.push({ id: 'piste-9', name: 'Blau 4', points: [{ x: -270, z: -400 }, { x: -270, z: -200 }, { x: -280, z: -10 }], difficulty: 'blue', width: 30, builtAt: 0 , condition: 100});
    return state;
  }

  it('Pisten gibt es, aber ihr Lift ist vom Zubringer aus nicht erreichbar', () => {
    const state = stateWithSeparateLift();
    const terrain = createFixtureTerrain();
    const texts = computeWarnings(state, beginners, terrain).map((w) => w.text);
    expect(texts).toContain('Anfänger finden keine blaue Piste – Gondel 7 ist vom Zubringer aus nicht erreichbar');
    expect(texts.join('|')).not.toMatch(/baue eine blaue Piste/);
  });

  it('ist der Lift erreichbar, bleibt der Hinweis auf die fehlende Piste am Zubringer', () => {
    const state = stateWithSeparateLift();
    const terrain = createFixtureTerrain();
    // Rote Piste von der Bergstation des Zubringers bis 11 m neben die Talstation der Gondel: jetzt erreichbar.
    state.pistes.push({ id: 'piste-10', name: 'Rot 3', points: [{ x: -20, z: -150 }, { x: -290, z: -5 }], difficulty: 'red', width: 30, builtAt: 0 , condition: 100});
    const texts = computeWarnings(state, beginners, terrain).map((w) => w.text);
    expect(texts.some((t) => /vom Zubringer aus nicht erreichbar/.test(t))).toBe(false);
    expect(texts).toContain('Anfänger finden keine blaue Piste – baue eine blaue Piste ab der Bergstation von Sessellift 1');
  });

  it('Pisten ohne Anschluss an eine Bergstation', () => {
    const state = createFixtureState();
    state.time = 10_000;
    state.pistes.push({ id: 'piste-9', name: 'Blau 4', points: [{ x: -270, z: -400 }, { x: -270, z: -200 }], difficulty: 'blue', width: 30, builtAt: 0 , condition: 100});
    const texts = computeWarnings(state, beginners, createFixtureTerrain()).map((w) => w.text);
    expect(texts.some((t) => /^Anfänger finden keine blaue Piste – keine Piste beginnt an einer Bergstation/.test(t))).toBe(true);
  });
});

describe('Warnung „Pisten ungepflegt“', () => {
  it('schweigt bei gutem Zustand, meldet bei mittlerem Zustand unter 50 oder einer Piste unter 30', () => {
    const state = createFixtureState();
    expect(pisteCareWarning(state)).toBeNull();
    for (const piste of state.pistes) piste.condition = 45;
    expect(pisteCareWarning(state)?.text).toBe('Pisten ungepflegt – baue eine Garage und kaufe Raupen');
    for (const piste of state.pistes) piste.condition = 90;
    expect(pisteCareWarning(state)).toBeNull();
    const first = state.pistes[0];
    if (first) first.condition = 20;
    expect(pisteCareWarning(state)).not.toBeNull();
    expect(computeWarnings(state, []).some((w) => /ungepflegt/.test(w.text))).toBe(true);
  });

  it('Text nennt, ob Garage, Raupen oder genug Raupen fehlen', () => {
    const state = createFixtureState();
    for (const piste of state.pistes) piste.condition = 10;
    state.garages.push({ id: 'garage-1', name: 'Garage 1', position: { x: 0, z: 0 }, cats: 0, builtAt: 0 });
    expect(pisteCareWarning(state)?.text).toBe('Pisten ungepflegt – kaufe Raupen');
    state.garages[0]!.cats = 1;
    expect(pisteCareWarning(state)?.text).toBe('Pisten ungepflegt – zu wenige Raupen');
  });

  it('Meldung der Raupen nennt Pisten und Meter', () => {
    expect(groomedToastText(3, 4500)).toBe('Raupen haben 3 Pisten präpariert (4.500 m)');
    expect(groomedToastText(1, 800)).toBe('Raupen haben 1 Piste präpariert (800 m)');
  });
});

describe('Sichtbare Warnungen', () => {
  const w = (text: string, level: Warning['level']): Warning => ({ text, level });

  it('leere Liste: nichts sichtbar, nichts versteckt', () => {
    expect(visibleWarnings([], false)).toEqual({ shown: [], hidden: 0 });
    expect(visibleWarnings([], true)).toEqual({ shown: [], hidden: 0 });
  });

  it('zeigt höchstens drei, der Rest steht im Zähler', () => {
    expect(MAX_VISIBLE_WARNINGS).toBe(3);
    const all = ['a', 'b', 'c', 'd', 'e'].map((t) => w(t, 'warn'));
    const { shown, hidden } = visibleWarnings(all, false);
    expect(shown.map((x) => x.text)).toEqual(['a', 'b', 'c']);
    expect(hidden).toBe(2);
    expect(visibleWarnings(all.slice(0, 3), false)).toEqual({ shown: all.slice(0, 3), hidden: 0 });
  });

  it('dringende zuerst, sonst stabile Reihenfolge', () => {
    const all = [w('h1', 'warn'), w('d1', 'bad'), w('h2', 'warn'), w('d2', 'bad'), w('h3', 'warn')];
    const { shown, hidden } = visibleWarnings(all, false);
    expect(shown.map((x) => x.text)).toEqual(['d1', 'd2', 'h1']);
    expect(hidden).toBe(2);
  });

  it('aufgeklappt zeigt alle, in derselben Reihenfolge', () => {
    const all = [w('h1', 'warn'), w('d1', 'bad'), w('h2', 'warn'), w('h3', 'warn'), w('h4', 'warn')];
    const { shown, hidden } = visibleWarnings(all, true);
    expect(shown.map((x) => x.text)).toEqual(['d1', 'h1', 'h2', 'h3', 'h4']);
    expect(hidden).toBe(0);
  });

  it('eigenes Maximum', () => {
    const all = ['a', 'b', 'c'].map((t) => w(t, 'warn'));
    expect(visibleWarnings(all, false, 1)).toEqual({ shown: [all[0]], hidden: 2 });
  });
});

describe('Stufen der Warnungen', () => {
  it('Unzufriedenheit ist dringend, Parkplatz voll ein Hinweis, computeWarnings kürzt nicht mehr', () => {
    const state = createFixtureState();
    state.satisfaction = 30;
    expect(computeWarnings(state, []).find((x) => x.text === LOW_SATISFACTION_TEXT)?.level).toBe('bad');
    const care = createFixtureState();
    for (const piste of care.pistes) piste.condition = 10;
    expect(pisteCareWarning(care)?.level).toBe('warn');
    const many = createFixtureState();
    many.satisfaction = 30;
    for (const piste of many.pistes) piste.condition = 10;
    many.parking = { position: { x: 0, z: 400 }, capacity: 2 };
    for (let i = 0; i < 6; i++) many.guests.push(guest(`p${i}`, { kind: 'leaving', target: { x: 0, z: 0 } }));
    expect(computeWarnings(many, []).length).toBeGreaterThanOrEqual(3);
  });
});

describe('Geld-Warnungen', () => {
  const day = (result: number) => ({ day: 1, guests: 0, ticketIncome: 0, hutIncome: 0, operationCost: 0, interest: 0, result, balance: 0, loan: 0 });

  it('rot im Minus, mit Weg zur Bank', () => {
    const state = createFixtureState();
    state.economy.balance = -1;
    const [warning] = moneyWarnings(state);
    expect(warning?.level).toBe('bad');
    expect(warning?.text).toMatch(/Bank/);
    expect(computeWarnings(state, [])[0]?.text).toMatch(/Konto im Minus/);
  });

  it('gelb, wenn das Konto bei Verlust nur noch wenige Tage reicht; sonst still', () => {
    const state = createFixtureState();
    state.economy.balance = 100_000;
    expect(moneyWarnings(state)).toEqual([]);
    state.economy.dayHistory = [day(-40_000)];
    const [warning] = moneyWarnings(state);
    expect(warning?.level).toBe('warn');
    expect(warning?.text).toMatch(/noch etwa 2 Tage/);
    expect(warning?.text).toMatch(/−40\.000 €/);
    state.economy.balance = 1_000_000;
    expect(moneyWarnings(state)).toEqual([]);
    state.economy.balance = 20_000;
    expect(moneyWarnings(state)[0]?.text).toMatch(/weniger als einen Tag/);
    state.economy.dayHistory = [day(5_000)];
    expect(moneyWarnings(state)).toEqual([]);
  });
});
