// Pistenzustand (reine Funktionen, Bau, Nachterholung, Speichern).
import { describe, expect, it } from 'vitest';
import { loadGame, saveGame } from './save';
import { CLOSE_SECONDS } from './day';
import { createFixtureGame, createFixtureState } from './testing/fixture';
import { createEconomyModule } from '../economy';
import { buildTestResort } from '../testing/test-resort';
import {
  conditionAppeal,
  conditionLabel,
  conditionLevel,
  conditionMoodLoss,
  groomPiste,
  MOOD_BAD_PISTE_LOSS,
  MOOD_WORN_PISTE_LOSS,
  NIGHT_RECOVERY,
  recoverOvernight,
  wearPiste,
  WEAR_PER_RUN,
} from './piste-condition';
import { createMemoryStore } from '../testing/helpers';

describe('Pistenzustand: Verschleiß und Pflege', () => {
  it('Abfahrten senken den Zustand, schmale Pisten schneller als breite', () => {
    const narrow = { condition: 100, width: 15 };
    const reference = { condition: 100, width: 30 };
    const wide = { condition: 100, width: 60 };
    for (const piste of [narrow, reference, wide]) wearPiste(piste, 100);
    expect(reference.condition).toBeCloseTo(100 - 100 * WEAR_PER_RUN, 9);
    expect(narrow.condition).toBeCloseTo(100 - 100 * WEAR_PER_RUN * 2, 9);
    expect(wide.condition).toBeCloseTo(100 - 100 * WEAR_PER_RUN * 0.5, 9);
    expect(narrow.condition).toBeLessThan(reference.condition);
    expect(reference.condition).toBeLessThan(wide.condition);
  });

  it('der Zustand bleibt zwischen 0 und 100', () => {
    const piste = { condition: 1, width: 30 };
    expect(wearPiste(piste, 1_000_000)).toBe(0);
    expect(groomPiste(piste, 30)).toBe(30);
    expect(groomPiste(piste, 1000)).toBe(100);
    expect(groomPiste(piste, -1000)).toBe(0);
  });

  it('Pflege hebt den Zustand nach dem Verschleiß wieder an', () => {
    const piste = { condition: 100, width: 30 };
    wearPiste(piste, 4000);
    const worn = piste.condition;
    expect(worn).toBeLessThan(100);
    expect(groomPiste(piste, 10)).toBeCloseTo(worn + 10, 9);
  });

  it('Stufen, Gewichtsfaktor und Stimmungsverlust', () => {
    expect(conditionLevel(100)).toBe('good');
    expect(conditionLevel(70)).toBe('good');
    expect(conditionLevel(69.9)).toBe('worn');
    expect(conditionLevel(40)).toBe('worn');
    expect(conditionLevel(39.9)).toBe('bad');
    expect(conditionLabel('bad')).toBe('schlecht');
    expect(conditionAppeal(100)).toBe(1);
    expect(conditionAppeal(0)).toBeCloseTo(0.4, 9);
    expect(conditionAppeal(50)).toBeCloseTo(0.7, 9);
    expect(conditionMoodLoss(100)).toBe(0);
    expect(conditionMoodLoss(55)).toBe(MOOD_WORN_PISTE_LOSS);
    expect(conditionMoodLoss(10)).toBe(MOOD_BAD_PISTE_LOSS);
  });
});

describe('Pistenzustand im Spiel', () => {
  it('eine neu gebaute Piste hat Zustand 100', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxLifts: 1 });
    expect(game.state.pistes.length).toBeGreaterThan(0);
    for (const piste of game.state.pistes) expect(piste.condition).toBe(100);
  });

  it('Piste ändern behält den Zustand', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxLifts: 1 });
    const piste = game.state.pistes[0];
    if (!piste) throw new Error('keine Piste');
    piste.condition = 42;
    const result = game.execute({ type: 'editPiste', pisteId: piste.id, points: piste.points.map((p) => ({ x: p.x, z: p.z })), width: piste.width });
    expect(result.ok).toBe(true);
    expect(piste.condition).toBe(42);
  });

  it('über Nacht erholen sich die Pisten um NIGHT_RECOVERY, höchstens bis 100', () => {
    const game = createFixtureGame();
    game.register(createEconomyModule());
    const first = game.state.pistes[0];
    if (!first) throw new Error('Fixture ohne Piste');
    const second = { ...first, id: 'piste-9', points: first.points.map((p) => ({ x: p.x + 200, z: p.z })) };
    game.state.pistes.push(second);
    first.condition = 50;
    second.condition = 95;
    game.state.time = CLOSE_SECONDS - 2;
    let started = false;
    game.events.on('dayStarted', () => {
      started = true;
    });
    for (let i = 0; i < 10 && !started; i++) game.step(1);
    expect(started).toBe(true);
    expect(first.condition).toBe(50 + NIGHT_RECOVERY);
    expect(second.condition).toBe(100);
  });

  it('recoverOvernight wirkt auf alle Pisten', () => {
    const pistes = [{ condition: 0 }, { condition: 100 - NIGHT_RECOVERY / 2 }];
    recoverOvernight(pistes);
    expect(pistes.map((p) => p.condition)).toEqual([NIGHT_RECOVERY, 100]);
  });

  it('der Zustand übersteht Speichern und Laden', () => {
    const state = createFixtureState();
    const piste = state.pistes[0];
    if (!piste) throw new Error('Fixture ohne Piste');
    piste.condition = 61.25;
    const store = createMemoryStore();
    saveGame(store, 's', 's', 'S', state, 0);
    const loaded = loadGame(store, 's');
    expect(loaded.ok && loaded.state.pistes[0]?.condition).toBe(61.25);
  });
});
