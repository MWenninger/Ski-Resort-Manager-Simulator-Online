import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../core/events';
import { Game } from '../core/game';
import { hutCost, hutSeats, HUT_TYPES, totalHutOperatingCostPerHour } from '../core/huts';
import { createFixtureGame } from '../core/testing/fixture';
import { createResortModule } from './index';
import { evaluateHut } from './huts';
import { recordEvents } from '../testing/helpers';

function resortGame(): { game: Game; events: GameEvent[] } {
  const game = createFixtureGame();
  game.register(createResortModule());
  const events = recordEvents(game);
  return { game, events };
}

describe('Hüttentypen bauen', () => {
  /** Plätze der Fixture: an der Piste im Wald (z = 120), über der Baumgrenze (z = -100, 90 m hoch). */
  const forest = { x: 100, z: 120 };
  const high = { x: 90, z: -100 };
  const spotFor = (type: string): { x: number; z: number } => (type === 'summit' ? high : forest);

  it('jeder Typ kostet seinen Preis und legt Typ, Stufe 1 und Namen im Zustand an', () => {
    const { game, events } = resortGame();
    const names = { lodge: 'Berghütte 1', summit: 'Gipfelrestaurant 1' } as const;
    for (const type of HUT_TYPES) {
      const spot = spotFor(type);
      const quote = game.quote({ type: 'buildHut', position: spot, hutType: type });
      expect(quote, type).toMatchObject({ ok: true, cost: hutCost(type) });
      const result = game.execute({ type: 'buildHut', position: spot, hutType: type });
      expect(result.ok, type).toBe(true);
      const hut = game.state.huts.at(-1);
      expect(hut).toMatchObject({ type, level: 1, name: names[type] });
      expect(events).toContainEqual({ type: 'hutBuilt', hutId: hut?.id ?? '', cost: hutCost(type) });
      // Platz für den nächsten Typ frei machen.
      game.state.huts.length = 0;
    }
  });

  it('ohne Typ im Kommando wird eine Berghütte gebaut', () => {
    const { game } = resortGame();
    expect(game.execute({ type: 'buildHut', position: forest }).ok).toBe(true);
    expect(game.state.huts[0]?.type).toBe('lodge');
  });

  it('Gipfelrestaurant nur über der Baumgrenze, mit Grund als Text', () => {
    const { game } = resortGame();
    expect(game.terrain.heightAt(forest.x, forest.z)).toBeLessThan(game.terrain.treeLine);
    expect(game.quote({ type: 'buildHut', position: forest, hutType: 'summit' })).toMatchObject({ ok: false, reason: 'Gipfelrestaurant nur über der Baumgrenze' });
    expect(game.terrain.heightAt(high.x, high.z)).toBeGreaterThan(game.terrain.treeLine);
    expect(game.quote({ type: 'buildHut', position: high, hutType: 'summit' }).ok).toBe(true);
    // Die Berghütte darf dort oben ebenfalls stehen.
    expect(game.quote({ type: 'buildHut', position: high, hutType: 'lodge' }).ok).toBe(true);
    // Die Ortsregel kommt vor der Abstandsregel; die allgemeinen Regeln gelten weiter.
    const far = { x: 300, z: 300 };
    expect(game.terrain.heightAt(far.x, far.z)).toBeLessThan(game.terrain.treeLine);
    expect(evaluateHut(game.terrain, game.state, far, 'summit').reason).toBe('Gipfelrestaurant nur über der Baumgrenze');
    expect(evaluateHut(game.terrain, game.state, far, 'lodge').reason).toMatch(/neben Pisten/);
    expect(evaluateHut(game.terrain, game.state, { x: 300, z: -300 }, 'summit').reason).toMatch(/neben Pisten/);
  });

  it('Abriss erstattet ein Viertel des Preises des Typs', () => {
    for (const type of HUT_TYPES) {
      const { game, events } = resortGame();
      const built = game.execute({ type: 'buildHut', position: spotFor(type), hutType: type });
      if (!built.ok || !built.id) throw new Error('Bau fehlgeschlagen');
      expect(game.quote({ type: 'demolish', targetId: built.id }).cost, type).toBe(-hutCost(type) / 4);
      expect(game.execute({ type: 'demolish', targetId: built.id }).ok).toBe(true);
      expect(events, type).toContainEqual({ type: 'demolished', targetId: built.id, kind: 'hut', refund: hutCost(type) / 4 });
    }
  });
});

describe('Berghütte ausbauen', () => {
  const forest = { x: 100, z: 120 };

  function built(): { game: Game; events: GameEvent[]; id: string } {
    const { game, events } = resortGame();
    const result = game.execute({ type: 'buildHut', position: forest });
    if (!result.ok || !result.id) throw new Error('Bau fehlgeschlagen');
    return { game, events, id: result.id };
  }

  it('zwei Stufen: je 100.000 €, +40 Plätze, Ereignis mit Stufe und Plätzen, Betrieb steigt', () => {
    const { game, events, id } = built();
    const hut = game.state.huts[0];
    expect(hut?.level).toBe(1);
    expect(hutSeats('lodge', hut?.level)).toBe(40);
    expect(game.quote({ type: 'upgradeHut', hutId: id })).toMatchObject({ ok: true, cost: 100_000 });

    expect(game.execute({ type: 'upgradeHut', hutId: id }).ok).toBe(true);
    expect(hut?.level).toBe(2);
    expect(events).toContainEqual({ type: 'hutUpgraded', hutId: id, level: 2, seats: 80, cost: 100_000 });
    expect(totalHutOperatingCostPerHour(game.state.huts)).toBe(450);

    expect(game.execute({ type: 'upgradeHut', hutId: id }).ok).toBe(true);
    expect(hut?.level).toBe(3);
    expect(events).toContainEqual({ type: 'hutUpgraded', hutId: id, level: 3, seats: 120, cost: 100_000 });
    expect(totalHutOperatingCostPerHour(game.state.huts)).toBe(600);

    // Nicht über Stufe 3.
    expect(game.quote({ type: 'upgradeHut', hutId: id })).toMatchObject({ ok: false, reason: 'Die Hütte ist voll ausgebaut' });
    expect(game.execute({ type: 'upgradeHut', hutId: id }).ok).toBe(false);
    expect(hut?.level).toBe(3);
  });

  it('Gipfelrestaurant und unbekannte Hütten lassen sich nicht ausbauen', () => {
    const { game } = resortGame();
    const result = game.execute({ type: 'buildHut', position: { x: 90, z: -100 }, hutType: 'summit' });
    if (!result.ok || !result.id) throw new Error('Bau fehlgeschlagen');
    expect(game.quote({ type: 'upgradeHut', hutId: result.id })).toMatchObject({ ok: false, reason: 'Gipfelrestaurant lässt sich nicht ausbauen' });
    expect(game.quote({ type: 'upgradeHut', hutId: 'hut-99' })).toMatchObject({ ok: false, reason: 'Hütte nicht gefunden' });
  });

  it('Abriss erstattet 25 % von Bau plus Ausbauten', () => {
    const { game, events, id } = built();
    game.execute({ type: 'upgradeHut', hutId: id });
    game.execute({ type: 'upgradeHut', hutId: id });
    const refund = (150_000 + 2 * 100_000) / 4;
    expect(game.quote({ type: 'demolish', targetId: id }).cost).toBe(-refund);
    expect(game.execute({ type: 'demolish', targetId: id }).ok).toBe(true);
    expect(events).toContainEqual({ type: 'demolished', targetId: id, kind: 'hut', refund });
  });
});
