import { describe, expect, it } from 'vitest';
import {
  CONNECTION_RADIUS,
  canTransfer,
  connectionLinks,
  maxWalkUphill,
  NEAR_MISS_RADIUS,
  TRANSFER_MAX_GRADE,
  TRANSFER_MAX_UPHILL,
  walkUphillOk,
  withinConnectionRadius,
  type ConnectionLink,
  type ConnectionWorld,
} from './connect';
import type { Vec2 } from './state';
import type { Terrain } from './terrain';
import { createFixtureTerrain } from './testing/fixture';

const terrain = createFixtureTerrain();
/** Derselbe Hang doppelt so steil (60 %): Fußwege direkt bergauf sind dort zu steil. */
const steep: Terrain = { ...terrain, heightAt: (x, z) => 2 * terrain.heightAt(x, z) };
const p = (x: number, z: number): Vec2 => ({ x, z });

/** Fixture-Hang: Lift 1 Tal (0, 250) → Berg (0, -150); dazu eine Piste mit den angegebenen Punkten. */
function world(points: Vec2[], extraLifts: ConnectionWorld['lifts'] = []): ConnectionWorld {
  return {
    lifts: [{ id: 'lift-1', bottom: p(0, 250), top: p(0, -150) }, ...extraLifts],
    pistes: [{ id: 'piste-9', points }],
  };
}

const short = (links: readonly ConnectionLink[]): [string, string, string, boolean][] =>
  links.map((l) => [l.kind, l.fromId, l.toId, l.connected]);

describe('Verbindungsradius', () => {
  it('ist 80 m, der Rand zählt noch dazu, die rote Linie reicht bis 120 m', () => {
    expect(CONNECTION_RADIUS).toBe(80);
    expect(NEAR_MISS_RADIUS).toBe(120);
    expect(withinConnectionRadius(p(0, 0), p(80, 0))).toBe(true);
    expect(withinConnectionRadius(p(0, 0), p(80.01, 0))).toBe(false);
    // nur waagerecht (x/z): die Höhe der Station spielt keine Rolle
    expect(withinConnectionRadius(p(0, -150), p(0, -70))).toBe(true);
  });
});

describe('connectionLinks: grüne und rote Verbindungsstellen', () => {
  it('Bergstation → Pistenanfang: grün bis 80 m (Rand eingeschlossen), rot über 80 bis 120 m, darüber nichts', () => {
    const exit = (x: number): [string, string, string, boolean][] =>
      short(connectionLinks(world([p(x, -150), p(x, 240)]), terrain).filter((l) => l.kind === 'exit'));
    expect(exit(-50)).toEqual([['exit', 'lift-1', 'piste-9', true]]);
    expect(exit(-80)).toEqual([['exit', 'lift-1', 'piste-9', true]]);
    expect(exit(-81)).toEqual([['exit', 'lift-1', 'piste-9', false]]);
    expect(exit(-120)).toEqual([['exit', 'lift-1', 'piste-9', false]]);
    expect(exit(-121)).toEqual([]);
    const red = connectionLinks(world([p(-100, -150), p(-100, 240)]), terrain).find((l) => l.kind === 'exit');
    expect(red).toMatchObject({ from: p(0, -150), to: p(-100, -150), distance: 100 });
  });

  it('Pistenende → Talstation: grün im Radius, rot knapp daneben; ein Ende im Tal braucht keine Station', () => {
    // Ende am Hang bei z = 100 (Höhe 30 m); Talstation des zweiten Lifts bei (-300, 100)
    const lift3 = { id: 'lift-3', bottom: p(-300, 100), top: p(-300, -300) };
    const entry = (x: number): [string, string, string, boolean][] =>
      short(connectionLinks(world([p(-40, -150), p(x, 100)], [lift3]), terrain).filter((l) => l.kind === 'entry'));
    expect(entry(-220)).toEqual([['entry', 'piste-9', 'lift-3', true]]);
    expect(entry(-219)).toEqual([['entry', 'piste-9', 'lift-3', false]]);
    expect(entry(-170)).toEqual([]);
    // Ende im Tal (Zone valley), 90 m neben der Talstation von Lift 1: angebunden, also keine rote Linie
    expect(short(connectionLinks(world([p(-40, -150), p(-90, 250)]), terrain).filter((l) => l.kind === 'entry'))).toEqual([]);
  });

  it('ein Pistenanfang auf einer anderen Piste (Abzweig) braucht keine Station: keine rote Linie', () => {
    const state: ConnectionWorld = {
      lifts: [{ id: 'lift-1', bottom: p(0, 250), top: p(0, -150) }],
      pistes: [
        { id: 'piste-2', points: [p(-150, -150), p(-150, 240)] },
        // beginnt auf „piste-2“, 100 m neben der Bergstation
        { id: 'piste-9', points: [p(-100, -100), p(-100, 240)] },
      ],
    };
    expect(connectionLinks(state, terrain).filter((l) => l.toId === 'piste-9')).toEqual([]);
  });

  it('Umstieg Bergstation → fremde Talstation: grün im Radius, rot zu weit oder zu steil bergauf', () => {
    const transfer = (bottom: Vec2, ground: Terrain = terrain): [string, string, string, boolean][] =>
      short(connectionLinks({ lifts: [{ id: 'lift-1', bottom: p(0, 250), top: p(0, -150) }, { id: 'lift-3', bottom, top: p(0, -450) }], pistes: [] }, ground).filter((l) => l.fromId === 'lift-1'));
    expect(transfer(p(80, -150))).toEqual([['transfer', 'lift-1', 'lift-3', true]]);
    expect(transfer(p(100, -150))).toEqual([['transfer', 'lift-1', 'lift-3', false]]);
    expect(transfer(p(130, -150))).toEqual([]);
    // 50 m weiter oben am 30-%-Hang: 15 m höher, genau die erlaubte Steigung des Fußwegs (30 % von 50 m)
    expect(transfer(p(0, -200))).toEqual([['transfer', 'lift-1', 'lift-3', true]]);
    // am 60-%-Hang 30 m höher: zu steil bergauf
    expect(transfer(p(0, -200), steep)).toEqual([['transfer', 'lift-1', 'lift-3', false]]);
    // ganz kurzer Weg: 10 m Anstieg gehen immer (20 m am 60-%-Hang sind 12 m: zu viel, 15 m sind 9 m: erlaubt)
    expect(transfer(p(0, -165), steep)).toEqual([['transfer', 'lift-1', 'lift-3', true]]);
    expect(transfer(p(0, -170), steep)).toEqual([['transfer', 'lift-1', 'lift-3', false]]);
  });

  it('Höhenregel des Fußwegs: max(10 m, 30 % des waagerechten Abstands)', () => {
    expect(TRANSFER_MAX_UPHILL).toBe(10);
    expect(TRANSFER_MAX_GRADE).toBe(0.3);
    expect(maxWalkUphill(0)).toBe(10);
    expect(maxWalkUphill(30)).toBe(10);
    expect(maxWalkUphill(42)).toBeCloseTo(12.6);
    expect(maxWalkUphill(CONNECTION_RADIUS)).toBeCloseTo(24);
    // Beispielberg: 42 m Abstand, 11,0 m höher → erlaubt; 53 m, 11,1 m → erlaubt
    const flat = (rise: number): Pick<Terrain, 'heightAt'> => ({ heightAt: (x) => (x > 0 ? rise : 0) });
    expect(walkUphillOk(flat(11), p(-1, 0), p(41, 0))).toBe(true);
    expect(walkUphillOk(flat(13), p(-1, 0), p(41, 0))).toBe(false);
    expect(canTransfer(flat(11.1), p(-1, 0), p(52, 0))).toBe(true);
    expect(canTransfer(flat(11.1), p(-1, 0), p(90, 0))).toBe(false);
    // bergab ist immer erlaubt, ohne Gelände entfällt die Prüfung
    expect(walkUphillOk(flat(-50), p(-1, 0), p(5, 0))).toBe(true);
    expect(walkUphillOk(undefined, p(-1, 0), p(5, 0))).toBe(true);
  });

  it('Mittelstation einer Gondel: Pistenanfang und Pistenende verbinden sich dort wie an Berg- und Talstation', () => {
    const gondola = { id: 'lift-1', bottom: p(0, 250), middle: p(0, 50), top: p(0, -150) };
    const links = connectionLinks({ lifts: [gondola], pistes: [{ id: 'piste-3', points: [p(0, -150), p(-30, 50)] }, { id: 'piste-4', points: [p(-20, 50), p(-60, 240)] }] }, terrain);
    expect(links).toContainEqual(expect.objectContaining({ kind: 'entry', fromId: 'piste-3', toId: 'lift-1', to: p(0, 50), connected: true }));
    expect(links).toContainEqual(expect.objectContaining({ kind: 'exit', fromId: 'lift-1', toId: 'piste-4', from: p(0, 50), connected: true }));
  });

  it('Bergstation als Knoten (R5): Pistenende und Pistenanfang im Radius derselben Bergstation → grüne Linie „continue“', () => {
    const lifts = [{ id: 'lift-1', bottom: p(0, 250), top: p(0, -150) }];
    const cont = (a: Vec2[], b: Vec2[], ground: Terrain | undefined = terrain): [string, string, string, boolean][] =>
      short(connectionLinks({ lifts, pistes: [{ id: 'piste-a', points: a }, { id: 'piste-b', points: b }] }, ground).filter((l) => l.kind === 'continue'));
    // A endet 50 m über der Bergstation, B beginnt 30 m darunter (tiefer): Weiterfahren, 70 m auseinander
    const a = [p(0, -300), p(0, -200)];
    expect(cont(a, [p(0, -120), p(0, 240)])).toEqual([['continue', 'piste-a', 'piste-b', true]]);
    const link = connectionLinks({ lifts, pistes: [{ id: 'piste-a', points: a }, { id: 'piste-b', points: [p(0, -120), p(0, 240)] }] }, terrain).find((l) => l.kind === 'continue');
    expect(link).toMatchObject({ from: p(0, -200), to: p(0, -120), distance: 80 });
    // Anfang von B liegt deutlich höher als das Ende von A (über der Höhenregel des Fußwegs): mit Gelände keine Linie, ohne Gelände schon
    const high = [p(50, -190), p(50, 240)];
    // (90 m Höhenzug auf 120 m Weg: am 30-%-Hang 27 m, erlaubt 36 m; am 60-%-Hang 54 m: zu steil)
    expect(cont([p(-90, -100), p(-30, -100)], high)).toEqual([['continue', 'piste-a', 'piste-b', true]]);
    expect(cont([p(-90, -100), p(-30, -100)], high, steep)).toEqual([]);
    expect(cont([p(-90, -100), p(-30, -100)], high, undefined)).toEqual([['continue', 'piste-a', 'piste-b', true]]);
    // Anfang von B außerhalb des Radius der Bergstation: keine Linie
    expect(cont(a, [p(0, 100), p(0, 240)])).toEqual([]);
    // liegt der Anfang von B auf A (Abzweig/Einmündung), regelt das schon das Netz: keine zweite Linie
    expect(cont([p(0, -300), p(0, -160)], [p(0, -130), p(0, 240)])).toEqual([]);
  });

  it('eine Piste mit nur einem Punkt (Vorschau) zählt nur mit dem Anfang', () => {
    expect(short(connectionLinks(world([p(-50, -150)]), terrain))).toEqual([['exit', 'lift-1', 'piste-9', true]]);
  });
});
