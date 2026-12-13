import { describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { createLiftUsage } from '../core/state';
import type { Guest, Lift, Piste } from '../core/state';
import { waitingAtLift } from './inspect';
import { liftMapInfo, pisteMapInfo, queueRow } from './map-info';

const terrain = createFixtureTerrain();

function fixtureLift(): Lift {
  const lift = createFixtureState().lifts[0];
  if (!lift) throw new Error('Fixture ohne Lift');
  return { ...lift, usage: createLiftUsage(0) };
}

function fixturePiste(): Piste {
  const piste = createFixtureState().pistes[0];
  if (!piste) throw new Error('Fixture ohne Piste');
  return piste;
}

const value = (rows: readonly { label: string; value: string }[], label: string): string | undefined => rows.find((r) => r.label === label)?.value;
const de = (n: number): string => n.toLocaleString('de-DE');
const plain = (lift: Lift) => ({ lift, typeName: 'Sessellift', time: 0, waiting: 0, waitSeconds: 0 });

describe('Info-Kasten: Lift', () => {
  it('zeigt Name, Typ, Länge, Höhenunterschied, Leistung, Auslastung und Schlange', () => {
    const lift = fixtureLift();
    const info = liftMapInfo(terrain, { ...plain(lift), time: 3600 });
    expect(info.kind).toBe('lift');
    expect(info.id).toBe(lift.id);
    expect(info.title.length).toBeGreaterThan(0);
    expect(info.rows.map((r) => r.label)).toEqual(['Typ', 'Länge', 'Höhenunterschied', 'Förderleistung', 'Auslastung', 'Schlange']);
    expect(value(info.rows, 'Typ')).toBe('Sessellift');
    const length = Math.hypot(lift.top.x - lift.bottom.x, lift.top.z - lift.bottom.z);
    expect(value(info.rows, 'Länge')).toBe(`${de(Math.round(length))} m`);
    expect(value(info.rows, 'Förderleistung')).toBe(`${de(lift.capacityPerMinute * 60)} P/h`);
    expect(value(info.rows, 'Auslastung')).toBe('0 %');
    expect(value(info.rows, 'Schlange')).toBe('keine');
  });

  it('der Höhenunterschied ist die Höhe von Berg- minus Talstation', () => {
    const lift = fixtureLift();
    const rise = Math.round(Math.abs(terrain.heightAt(lift.top.x, lift.top.z) - terrain.heightAt(lift.bottom.x, lift.bottom.z)));
    expect(value(liftMapInfo(terrain, plain(lift)).rows, 'Höhenunterschied')).toBe(`${de(rise)} m`);
  });

  it('eigener Name gilt, die Mittelstation verlängert die Linie', () => {
    const lift = { ...fixtureLift(), name: 'Zwölferhorn' };
    expect(liftMapInfo(terrain, plain(lift)).title).toBe('Zwölferhorn');
    const straight = value(liftMapInfo(terrain, plain(lift)).rows, 'Länge');
    const bent = { ...lift, middle: { x: (lift.bottom.x + lift.top.x) / 2 + 300, z: (lift.bottom.z + lift.top.z) / 2 } };
    expect(value(liftMapInfo(terrain, plain(bent)).rows, 'Länge')).not.toBe(straight);
  });

  it('Auslastung aus den Einstiegen der letzten Stunde, mit Ampelstufe', () => {
    const lift = fixtureLift();
    const max = lift.capacityPerMinute * 60;
    lift.usage = { perMinute: new Array<number>(60).fill(Math.round(max / 60)), lastMinute: 59, since: 0 };
    const row = liftMapInfo(terrain, { ...plain(lift), time: 3600 }).rows.find((r) => r.label === 'Auslastung');
    expect(row?.value).toMatch(/^(9\d|100|10\d) %$/);
    expect(row?.level).toBe('bad');
  });

  it('Schlange: Wartende und Wartezeit, Stufen nach Dauer', () => {
    expect(queueRow(0, 0)).toEqual({ label: 'Schlange', value: 'keine', level: 'good' });
    expect(queueRow(1, 10).value).toBe('1 Wartender, kaum Wartezeit');
    expect(queueRow(40, 200)).toMatchObject({ value: '40 Wartende, ca. 3 Min.', level: 'warn' });
    expect(queueRow(300, 900)).toMatchObject({ value: '300 Wartende, ca. 15 Min.', level: 'bad' });
    expect(queueRow(5, Number.POSITIVE_INFINITY)).toMatchObject({ value: '5 Wartende, Wartezeit unbegrenzt', level: 'bad' });
  });
});

describe('Info-Kasten: Piste', () => {
  it('zeigt Name, Schwierigkeit, Länge, Höhenunterschied, Gefälle, Auslastung und Zustand', () => {
    const piste = { ...fixturePiste(), condition: 55 };
    const info = pisteMapInfo(terrain, { piste, load: 0.42 });
    expect(info.kind).toBe('piste');
    expect(info.id).toBe(piste.id);
    expect(info.rows.map((r) => r.label)).toEqual(['Schwierigkeit', 'Länge', 'Höhenunterschied', 'Mittleres Gefälle', 'Auslastung', 'Pistenzustand']);
    expect(value(info.rows, 'Schwierigkeit')).toBe({ blue: 'blau', red: 'rot', black: 'schwarz' }[piste.difficulty]);
    expect(value(info.rows, 'Auslastung')).toBe('42 %');
    expect(value(info.rows, 'Pistenzustand')).toBe('55 % (abgenutzt)');
    expect(info.rows.find((r) => r.label === 'Pistenzustand')?.level).toBe('warn');
  });

  it('Gefälle = Höhenunterschied durch waagerechte Länge', () => {
    const piste = fixturePiste();
    const first = piste.points[0];
    const last = piste.points[piste.points.length - 1];
    if (!first || !last) throw new Error('Piste ohne Punkte');
    let length = 0;
    for (let i = 1; i < piste.points.length; i++) {
      const a = piste.points[i - 1];
      const b = piste.points[i];
      if (a && b) length += Math.hypot(b.x - a.x, b.z - a.z);
    }
    const drop = Math.abs(terrain.heightAt(first.x, first.z) - terrain.heightAt(last.x, last.z));
    expect(value(pisteMapInfo(terrain, { piste }).rows, 'Mittleres Gefälle')).toBe(`${Math.round((drop / length) * 100)} %`);
  });

  it('ohne Belegung fehlt die Zeile; neue Piste gilt als frisch (100 %)', () => {
    const { condition: _ignored, ...rest } = fixturePiste();
    void _ignored;
    // Pisten ohne Wert (nur in Tests von Hand gebaut) gelten als frisch
    const info = pisteMapInfo(terrain, { piste: rest as unknown as Piste });
    expect(info.rows.some((r) => r.label === 'Auslastung')).toBe(false);
    expect(value(info.rows, 'Pistenzustand')).toBe('100 % (gut)');
  });
});

describe('Wartende am Lift (`waitingAtLift`)', () => {
  const queueing = (liftId: string) => ({ activity: { kind: 'queueing', liftId, since: 0 } }) as unknown as Guest;
  const skiing = { activity: { kind: 'skiing' } } as unknown as Guest;

  it('zählt Tal- und Mittelstation getrennt und nimmt das Mehr; andere Gäste und Lifte zählen nicht', () => {
    const guests = [queueing('lift-1'), queueing('lift-1'), queueing('lift-1:middle'), queueing('lift-2'), skiing];
    expect(waitingAtLift(guests, 'lift-1')).toBe(2);
    expect(waitingAtLift([queueing('lift-1:middle'), queueing('lift-1:middle'), queueing('lift-1')], 'lift-1')).toBe(2);
    expect(waitingAtLift([skiing], 'lift-1')).toBe(0);
    expect(waitingAtLift([], 'lift-1')).toBe(0);
  });
});
