import { describe, expect, it } from 'vitest';
import { CONNECTION_RADIUS, STATION_GAP } from '../core/connect';
import { liftRidePath, SUPPORT_MAX_HEIGHT } from '../core/geometry';
import { Game } from '../core/game';
import { createInitialState } from '../core/initial-state';
import { type Vec2 } from '../core/state';
import type { Terrain, Zone } from '../core/terrain';
import { createFixtureGame, createFixtureTerrain, staticTerrain } from '../core/testing/fixture';
import { createResortModule } from './index';
import {
  LIFT_BASE_COST,
  LIFT_MIN_HEIGHT_DIFF,
  liftCostDetails,
  PISTE_COST_PER_METER,
  PISTE_MIN_DROP,
  PISTE_MIN_LENGTH,
  PISTE_FOREST_SURCHARGE,
  pisteCost,
  pisteDifficulty,
} from './rules';
import { recordEvents } from '../testing/helpers';

function resortGame(): Game {
  const game = createFixtureGame();
  game.register(createResortModule());
  return game;
}

/** Kleines eigenes Gelände: z-abhängige Höhe, überall bebaubar, Wald zwischen 5 und 60 m. */
function makeTerrain(heightAt: (x: number, z: number) => number, size = 2000): Terrain {
  const half = size / 2;
  const contains = (x: number, z: number): boolean => Math.abs(x) <= half && Math.abs(z) <= half;
  const slopeAt = (x: number, z: number): number => {
    const gx = (heightAt(x + 1, z) - heightAt(x - 1, z)) / 2;
    const gz = (heightAt(x, z + 1) - heightAt(x, z - 1)) / 2;
    return Math.hypot(gx, gz);
  };
  return staticTerrain({
    width: size,
    depth: size,
    minHeight: -1000,
    maxHeight: 1000,
    treeLine: 60,
    arrival: { x: 0, z: half },
    heightAt,
    slopeAt,
    zoneAt: (x, z): Zone => {
      const h = heightAt(x, z);
      if (h < 5) return 'valley';
      if (h < 60) return 'forest';
      return 'meadow';
    },
    isBuildable: contains,
    contains,
  });
}

/** Gleichmäßiger Hang mit Gefälle `slope` Richtung +z (Gipfel bei -z). Höhe 500 m bei z = 0. */
function slopeGame(slope: number): Game {
  const terrain = makeTerrain((_x, z) => 500 - z * slope);
  const game = new Game(createInitialState(1, { balance: 10_000_000, ticketPrice: 40 }), terrain);
  game.register(createResortModule());
  return game;
}

describe('buildLift', () => {
  it('baut einen gültigen Lift und meldet liftBuilt mit Kosten', () => {
    const game = resortGame();
    const events = recordEvents(game);
    game.state.time = 42;
    const bottom = { x: 100, z: 250 };
    const top = { x: 100, z: -150 };
    // Seit 1.3.5 bekommt das Seil über dem Knick Tal → Hang Stützen (höchstens 15 m Seilhöhe), die Länge folgt den Stützen.
    const expected = liftCostDetails(game.terrain, { type: 'chair4', bottom, top }).total;

    const result = game.execute({ type: 'buildLift', liftType: 'chair4', bottom, top });

    expect(result.ok).toBe(true);
    expect(game.state.lifts).toHaveLength(2);
    const lift = game.state.lifts[1];
    expect(lift).toMatchObject({ type: 'chair4', bottom, top, capacityPerMinute: 40, speed: 5, builtAt: 42 });
    expect(result).toEqual({ ok: true, id: lift?.id });
    expect(lift?.id).toBe('lift-3');
    expect(events).toEqual([{ type: 'liftBuilt', liftId: 'lift-3', cost: expected }]);
    expect(expected).toBeGreaterThan(LIFT_BASE_COST);
  });

  it('lehnt eine tiefere Bergstation ab', () => {
    const game = resortGame();
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 100, z: -150 }, top: { x: 100, z: 250 } });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Die Bergstation muss höher liegen');
  });

  it('Bergstation mindestens 10 m höher – 10 m gehen, 9,9 m nicht', () => {
    expect(LIFT_MIN_HEIGHT_DIFF).toBe(10);
    // 5 % Gefälle: 200 m lang, genau 10 m höher
    const game = slopeGame(0.05);
    const ok = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 100 }, top: { x: 0, z: -100 } });
    expect(ok.ok).toBe(true);
    // 196 m lang, nur 9,9 m höher
    const low = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 100 }, top: { x: 0, z: -96 } });
    expect(low.ok).toBe(false);
    expect(low.reason).toBe('Die Bergstation muss höher liegen (mind. 10 m)');
    // Schlepplift ebenso: 100 m bei 10 % = 10 m
    const drag = slopeGame(0.1).quote({ type: 'buildLift', liftType: 'drag', bottom: { x: 0, z: 50 }, top: { x: 0, z: -50 } });
    expect(drag.ok).toBe(true);
  });

  it('auf ebenem Gelände bleibt die Bergstation strikt höher', () => {
    const quote = slopeGame(0).quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 100 }, top: { x: 0, z: -100 } });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Die Bergstation muss höher liegen');
  });

  it('lehnt einen zu kurzen Lift ab', () => {
    const game = resortGame();
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 100, z: 100 }, top: { x: 100, z: 60 } });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toContain('zu kurz');
  });

  it('lehnt einen zu langen Lift ab', () => {
    const terrain = makeTerrain((_x, z) => 500 - z * 0.3, 6000);
    const game = new Game(createInitialState(1, { balance: 1e9, ticketPrice: 40 }), terrain);
    game.register(createResortModule());
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 2000 }, top: { x: 0, z: -600 } });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toContain('zu lang');
  });

  it('lehnt Punkte außerhalb der Karte ab', () => {
    const game = resortGame();
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 250 }, top: { x: 0, z: -900 } });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Außerhalb der Karte');
  });

  it('lehnt nicht bebaubares Gelände ab', () => {
    const game = resortGame();
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 450, z: 250 }, top: { x: 450, z: -150 } });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Hier kann nicht gebaut werden');
  });

  it('lehnt zu steile Stationen ab', () => {
    const game = slopeGame(0.7);
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 400 }, top: { x: 0, z: 0 } });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Station zu steil');
  });

  it('lehnt Stationen zu nah an einer fremden Station ab', () => {
    const game = resortGame();
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 10, z: 250 }, top: { x: 100, z: -150 } });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Zu nah an einer anderen Station');
  });

  it('führt das Seil über einen hohen Rücken, wenn nötig dicht am Gelände (kein Ablehnen, Stützen unter der Höchsthöhe)', () => {
    // 300 m hoher Rücken mit 80-%-Flanken zwischen flacher Talstation und etwas höherer Bergstation: das Seil folgt dem Gelände.
    const ridge = (z: number): number => Math.max(z < -300 ? 60 : 0, 300 - 0.8 * Math.abs(z));
    const terrain = makeTerrain((_x, z) => ridge(z));
    const game = new Game(createInitialState(1, { balance: 1e9, ticketPrice: 40 }), terrain);
    game.register(createResortModule());
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 0, z: 450 }, top: { x: 0, z: -500 } });
    expect(quote.ok).toBe(true);
    const path = liftRidePath(terrain, { type: 'chair4', bottom: { x: 0, z: 450 }, top: { x: 0, z: -500 } });
    for (const support of path.supports) expect(support.height).toBeLessThanOrEqual(SUPPORT_MAX_HEIGHT + 1e-9);
  });

  it('quote ändert den Zustand nicht', () => {
    const game = resortGame();
    const before = JSON.stringify(game.state);
    const events = recordEvents(game);
    game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 100, z: 250 }, top: { x: 100, z: -150 } });
    game.quote({ type: 'buildPiste', points: [{ x: 200, z: -100 }, { x: 200, z: 100 }] });
    game.quote({ type: 'demolish', targetId: 'lift-1' });
    expect(JSON.stringify(game.state)).toBe(before);
    expect(events).toEqual([]);
  });
});

/** Waagerechter Abstand eines Punkts zu einer Station. */
function gapTo(point: Vec2 | undefined, station: Vec2): number {
  if (!point) return Number.NaN;
  return Math.hypot(point.x - station.x, point.z - station.z);
}

describe('buildPiste', () => {
  it('baut eine Piste auf dem 30-%-Hang als rote Piste', () => {
    const game = resortGame();
    const events = recordEvents(game);
    const points = [{ x: 200, z: -100 }, { x: 200, z: 100 }];

    const result = game.execute({ type: 'buildPiste', points });

    expect(result.ok).toBe(true);
    const piste = game.state.pistes[1];
    expect(piste).toMatchObject({ difficulty: 'red', width: 30, points });
    const expected = pisteCost(game.terrain, points);
    expect(events).toEqual([{ type: 'pisteBuilt', pisteId: piste?.id, cost: expected }]);
  });

  it('nennt in der Prüfung Schwierigkeit, Punkte und Länge für die Vorschau', () => {
    const game = resortGame();
    const points = [{ x: 200, z: -100 }, { x: 200, z: 100 }];
    const quote = game.quote({ type: 'buildPiste', points });
    expect(quote.ok).toBe(true);
    expect(quote.difficulty).toBe('red');
    expect(quote.points).toEqual(points);
    expect(quote.length).toBeCloseTo(200, 0);
  });

  it('berechnet die Kosten aus Länge plus Waldzuschlag', () => {
    const game = resortGame();
    // z 100 → 200: Höhe 30 → 0 m; Wald (5–60 m) bis z = 183, danach Tal.
    const points = [{ x: 200, z: -100 }, { x: 200, z: 300 }];
    const quote = game.quote({ type: 'buildPiste', points });
    expect(quote.ok).toBe(true);
    const length = 400;
    // Wald: Höhe 5..60 ↔ z von 183.3 bis 0; darüber Alm. Wald-Länge ≈ 183 m.
    expect(quote.cost).toBeGreaterThan(PISTE_COST_PER_METER * length);
    expect(quote.cost).toBeLessThan(PISTE_COST_PER_METER * length + PISTE_FOREST_SURCHARGE * 200);
  });

  it('färbt flache Pisten blau', () => {
    const game = slopeGame(0.15);
    const points = [{ x: 0, z: -300 }, { x: 0, z: 100 }];
    expect(pisteDifficulty(game.terrain, points)).toBe('blue');
    game.execute({ type: 'buildPiste', points });
    expect(game.state.pistes[0]?.difficulty).toBe('blue');
  });

  it('färbt steile Pisten schwarz', () => {
    const game = slopeGame(0.5);
    const points = [{ x: 0, z: -300 }, { x: 0, z: -100 }];
    game.execute({ type: 'buildPiste', points });
    expect(game.state.pistes[0]?.difficulty).toBe('black');
  });

  it('nimmt den steilsten Abschnitt für die Schwierigkeit', () => {
    // 200 m flach, dann 200 m mit 45 % Gefälle, dann wieder flach
    const heightAt = (_x: number, z: number): number => {
      if (z < 0) return 400;
      if (z < 200) return 400 - z * 0.45;
      return 310;
    };
    const terrain = makeTerrain(heightAt);
    expect(pisteDifficulty(terrain, [{ x: 0, z: -400 }, { x: 0, z: 400 }])).toBe('black');
  });

  it('rastet am Anfang an der Bergstation und am Ende an der Talstation ein', () => {
    const game = resortGame();
    // lift-1: Tal (0, 250), Berg (0, -150)
    const quote = game.quote({ type: 'buildPiste', points: [{ x: 20, z: -140 }, { x: 40, z: 0 }, { x: 10, z: 230 }] });
    expect(quote.ok).toBe(true);
    game.execute({ type: 'buildPiste', points: [{ x: 20, z: -140 }, { x: 40, z: 0 }, { x: 10, z: 230 }] });
    const piste = game.state.pistes[1];
    // Anfang und Ende liegen STATION_GAP vor der Station (Abstand zum Gebäude), nicht genau auf ihr.
    expect(gapTo(piste?.points[0], { x: 0, z: -150 })).toBeCloseTo(STATION_GAP, 5);
    expect(piste?.points[1]).toEqual({ x: 40, z: 0 });
    expect(gapTo(piste?.points[2], { x: 0, z: 250 })).toBeCloseTo(STATION_GAP, 5);
  });

  it('Andocken aus (snap: false): Anfang und Ende bleiben, wo sie gesetzt wurden', () => {
    const game = resortGame();
    const points = [{ x: 20, z: -140 }, { x: 40, z: 0 }, { x: 10, z: 230 }];
    const quote = game.quote({ type: 'buildPiste', points, snap: false });
    expect(quote.ok).toBe(true);
    expect(quote.points).toEqual(points);
    expect(game.quote({ type: 'buildPiste', points, snap: true }).points).not.toEqual(points);
  });

  it('Abstand zur Station ist höchstens die halbe Strecke bis zum nächsten Punkt', () => {
    const game = resortGame();
    // Der nächste Punkt liegt nur 20 m von der Bergstation (0, -150) entfernt: Abstand 10 m statt 25 m.
    const quote = game.quote({ type: 'buildPiste', points: [{ x: 5, z: -140 }, { x: 0, z: -130 }, { x: 0, z: 100 }] });
    expect(gapTo(quote.points?.[0], { x: 0, z: -150 })).toBeLessThanOrEqual(STATION_GAP);
  });

  it('rastet an der Mittelstation einer Gondel ein: Anfang (Ausstieg) und Ende (Einstieg)', () => {
    const game = resortGame();
    // lift-1 als Gondel mit Mittelstation bei (0, 50); Tal (0, 250), Berg (0, -150)
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    lift.type = 'gondola';
    lift.middle = { x: 0, z: 50 };
    game.execute({ type: 'buildPiste', points: [{ x: 20, z: 60 }, { x: -40, z: 230 }] });
    expect(gapTo(game.state.pistes[1]?.points[0], { x: 0, z: 50 })).toBeCloseTo(STATION_GAP, 5);
    expect(gapTo(game.state.pistes[1]?.points[1], { x: 0, z: 250 })).toBeCloseTo(STATION_GAP, 5);
    game.execute({ type: 'buildPiste', points: [{ x: 20, z: -140 }, { x: -15, z: 40 }] });
    expect(gapTo(game.state.pistes[2]?.points[0], { x: 0, z: -150 })).toBeCloseTo(STATION_GAP, 5);
    expect(gapTo(game.state.pistes[2]?.points[1], { x: 0, z: 50 })).toBeCloseTo(STATION_GAP, 5);
  });

  it('rastet nicht ein, wenn die Station weiter als der Verbindungsradius entfernt ist', () => {
    const game = resortGame();
    game.execute({ type: 'buildPiste', points: [{ x: 100, z: -140 }, { x: 100, z: 100 }] });
    expect(game.state.pistes[1]?.points[0]).toEqual({ x: 100, z: -140 });
  });

  it('erster Klick bis zum Verbindungsradius (80 m, waagerecht) neben der Bergstation rastet ein, genau am Rand auch', () => {
    // lift-1: Berg (0, -150). Der Klick liegt auf dem Gelände neben der Station, gemessen wird nur in x/z.
    const at = (x: number): Vec2 | undefined =>
      resortGame().quote({ type: 'buildPiste', points: [{ x, z: -150 }, { x, z: 100 }] }).points?.[0];
    expect(CONNECTION_RADIUS).toBe(80);
    expect(gapTo(at(75), { x: 0, z: -150 })).toBeCloseTo(STATION_GAP, 5);
    expect(gapTo(at(CONNECTION_RADIUS), { x: 0, z: -150 })).toBeCloseTo(STATION_GAP, 5);
    expect(at(CONNECTION_RADIUS + 1)).toEqual({ x: CONNECTION_RADIUS + 1, z: -150 });
  });

  it('Mindestlänge 30 m – 30 m gehen, 29 m nicht', () => {
    expect(PISTE_MIN_LENGTH).toBe(30);
    const game = slopeGame(0.1);
    expect(game.quote({ type: 'buildPiste', points: [{ x: 0, z: 0 }, { x: 0, z: 30 }] }).ok).toBe(true);
    const short = game.quote({ type: 'buildPiste', points: [{ x: 0, z: 0 }, { x: 0, z: 29 }] });
    expect(short.ok).toBe(false);
    expect(short.reason).toBe('Piste zu kurz (mind. 30 m)');
  });

  it('Mindest-Höhenunterschied 2 m – 2 m gehen, 1,9 m nicht', () => {
    expect(PISTE_MIN_DROP).toBe(2);
    // 1 % Gefälle: 200 m mit genau 2 m Höhenunterschied
    const game = slopeGame(0.01);
    const ok = game.quote({ type: 'buildPiste', points: [{ x: 0, z: -100 }, { x: 0, z: 100 }] });
    expect(ok.ok).toBe(true);
    expect(ok.difficulty).toBe('blue');
    const flat = game.quote({ type: 'buildPiste', points: [{ x: 0, z: -95 }, { x: 0, z: 95 }] });
    expect(flat.ok).toBe(false);
    expect(flat.reason).toBe('Die Piste muss mind. 2 m bergab führen');
  });

  it('fast flache Piste (3 m auf 200 m) lässt sich als blaue Piste bauen', () => {
    const game = slopeGame(0.015);
    const result = game.execute({ type: 'buildPiste', points: [{ x: 0, z: -100 }, { x: 0, z: 100 }] });
    expect(result.ok).toBe(true);
    const piste = game.state.pistes[game.state.pistes.length - 1];
    expect(piste?.difficulty).toBe('blue');
    expect(piste?.name).toBe('Blau 1');
  });

  it('lehnt Pisten ohne ausreichendes Gefälle ab', () => {
    const game = resortGame();
    // im flachen Tal
    const quote = game.quote({ type: 'buildPiste', points: [{ x: 200, z: 250 }, { x: 200, z: 400 }] });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toContain('bergab');
  });

  it('lehnt Pisten ab, die bergauf führen (Gegenanstieg)', () => {
    const game = resortGame();
    // erst bergab (z 0 → 150), dann wieder hoch (z 150 → -100): Start höher als Ende, aber Gegenanstieg
    const quote = game.quote({
      type: 'buildPiste',
      points: [{ x: 200, z: -140 }, { x: 200, z: 150 }, { x: 200, z: 20 }],
    });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Die Piste führt bergauf');
  });

  it('lehnt ab: weniger als 2 Punkte, außerhalb der Karte, nicht bebaubar', () => {
    const game = resortGame();
    expect(game.quote({ type: 'buildPiste', points: [{ x: 0, z: 0 }] }).ok).toBe(false);
    expect(game.quote({ type: 'buildPiste', points: [{ x: 0, z: -100 }, { x: 0, z: 900 }] }).reason).toBe(
      'Außerhalb der Karte',
    );
    expect(game.quote({ type: 'buildPiste', points: [{ x: 300, z: -100 }, { x: 450, z: 100 }] }).reason).toBe(
      'Hier kann nicht gebaut werden',
    );
  });

  it('lehnt Pisten ab, die über nicht bebaubares Gelände führen', () => {
    const terrain = makeTerrain((_x, z) => 500 - z * 0.3);
    const blocked: Terrain = { ...terrain, isBuildable: (x, z) => terrain.contains(x, z) && !(z > -100 && z < -80) };
    const game = new Game(createInitialState(1, { balance: 1e9, ticketPrice: 40 }), blocked);
    game.register(createResortModule());
    const quote = game.quote({ type: 'buildPiste', points: [{ x: 0, z: -200 }, { x: 0, z: 0 }] });
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Gelände nicht bebaubar');
  });

  it('liefert in der Vorschau Schwierigkeit und eingerastete Punkte', () => {
    const game = resortGame();
    const quote = game.quote({ type: 'buildPiste', points: [{ x: 20, z: -140 }, { x: 20, z: 100 }] });
    expect(quote).toMatchObject({ ok: true, difficulty: 'red' });
    expect(gapTo(quote.points?.[0], { x: 0, z: -150 })).toBeCloseTo(STATION_GAP, 5);
    expect(quote.points?.[1]).toEqual({ x: 20, z: 100 });
  });
});

describe('demolish', () => {
  it('reißt einen Lift ab und erstattet 25 % der Baukosten', () => {
    const game = resortGame();
    const events = recordEvents(game);
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    const cost = liftCostDetails(game.terrain, lift).total;
    const refund = Math.round(cost * 0.25);

    const quote = game.quote({ type: 'demolish', targetId: 'lift-1' });
    expect(quote).toEqual({ ok: true, cost: -refund });

    expect(game.execute({ type: 'demolish', targetId: 'lift-1' })).toEqual({ ok: true });
    expect(game.state.lifts).toHaveLength(0);
    expect(events).toEqual([expect.objectContaining({ type: 'demolished', targetId: 'lift-1', kind: 'lift', refund, bottom: expect.any(Object) })]);
  });

  it('reißt eine Piste ab und erstattet 25 % der Baukosten', () => {
    const game = resortGame();
    const events = recordEvents(game);
    const piste = game.state.pistes[0];
    if (!piste) throw new Error('Fixture ohne Piste');
    const refund = Math.round(pisteCost(game.terrain, piste.points) * 0.25);

    expect(game.execute({ type: 'demolish', targetId: 'piste-2' }).ok).toBe(true);
    expect(game.state.pistes).toHaveLength(0);
    expect(events).toEqual([{ type: 'demolished', targetId: 'piste-2', kind: 'piste', refund }]);
    expect(refund).toBeGreaterThan(0);
  });

  it('lehnt unbekannte Ids ab', () => {
    const game = resortGame();
    const result = game.execute({ type: 'demolish', targetId: 'lift-99' });
    expect(result).toEqual({ ok: false, reason: 'Nicht gefunden' });
  });

  it('bucht kein Geld', () => {
    const game = resortGame();
    const balance = game.state.economy.balance;
    game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: 100, z: 250 }, top: { x: 100, z: -150 } });
    game.execute({ type: 'demolish', targetId: 'lift-1' });
    expect(game.state.economy.balance).toBe(balance);
  });
});

describe('Regeln mit dem Fixture-Gelände', () => {
  it('der Fixture-Hang ist 30 % steil (rot)', () => {
    const terrain = createFixtureTerrain();
    expect(pisteDifficulty(terrain, [{ x: 0, z: -100 }, { x: 0, z: 100 }])).toBe('red');
  });
});
