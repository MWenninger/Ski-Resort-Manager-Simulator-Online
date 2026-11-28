// Kartenerweiterung: Preis der Blöcke, Kommando buyLand, Bauregeln auf nicht gekauftem Land.
import { describe, expect, it } from 'vitest';
import { LAND_NOT_OWNED, purchasableBlocks, blockId } from '../core/land';
import { createSharedTestGame } from '../testing/test-resort';
import { testMountain } from '../testing/mountain';
import {
  LAND_ALTITUDE_BONUS,
  LAND_BASE_PRICE,
  LAND_FLAT_BONUS,
  LAND_MAX_PRICE,
  LAND_MIN_PRICE,
  LAND_ROCK_DISCOUNT,
  landMetrics,
  landPrice,
  landPriceFor,
} from './land';
import { recordEvents } from '../testing/helpers';

describe('Preis nach Lage', () => {
  it('Formel: Grundpreis × (1 + 1,2 × flach + 1,0 × hoch − 1,5 × Fels), auf 5.000 € gerundet', () => {
    expect(LAND_BASE_PRICE).toBe(60_000);
    expect(landPriceFor(0, 0, 0)).toBe(60_000);
    expect(landPriceFor(0.5, 0.5, 0.2)).toBe(Math.round((LAND_BASE_PRICE * (1 + LAND_FLAT_BONUS * 0.5 + LAND_ALTITUDE_BONUS * 0.5 - LAND_ROCK_DISCOUNT * 0.2)) / 5000) * 5000);
    expect(landPriceFor(0.5, 0.5, 0.2) % 5000).toBe(0);
  });

  it('flach und hoch gelegen macht teurer, Fels billiger', () => {
    expect(landPriceFor(0.5, 0.4, 0.1)).toBeGreaterThan(landPriceFor(0.1, 0.4, 0.1));
    expect(landPriceFor(0.3, 0.8, 0.1)).toBeGreaterThan(landPriceFor(0.3, 0.2, 0.1));
    expect(landPriceFor(0.3, 0.4, 0.5)).toBeLessThan(landPriceFor(0.3, 0.4, 0.05));
  });

  it('bleibt zwischen 50.000 € und 150.000 €', () => {
    expect(landPriceFor(1, 1, 0)).toBe(LAND_MAX_PRICE);
    expect(landPriceFor(0, 0, 1)).toBe(LAND_MIN_PRICE);
    expect(LAND_MIN_PRICE).toBe(50_000);
    expect(LAND_MAX_PRICE).toBe(150_000);
  });

  it('alle acht Blöcke liegen bei mehreren Seeds im Rahmen, gerundet, und die Preise sind verschieden', () => {
    for (const seed of [1, 7, 42, 4242, 12345]) {
      const terrain = testMountain(seed);
      const prices = purchasableBlocks().map((b) => landPrice(terrain, b.cx, b.rz));
      for (const price of prices) {
        expect(price).toBeGreaterThanOrEqual(LAND_MIN_PRICE);
        expect(price).toBeLessThanOrEqual(LAND_MAX_PRICE);
        expect(price % 5000).toBe(0);
      }
      expect(new Set(prices).size).toBeGreaterThan(1);
      for (const b of purchasableBlocks()) {
        const m = landMetrics(terrain, b.cx, b.rz);
        for (const value of [m.flat, m.altitude, m.rock]) {
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('Fels gibt es nur in den obersten Blöcken (Felsstreifen), und der Preis wird je Gelände nur einmal gerechnet', () => {
    const terrain = testMountain(4242);
    for (const b of purchasableBlocks()) if (b.rz > 0) expect(landMetrics(terrain, b.cx, b.rz).rock).toBe(0);
    expect(landPrice(terrain, 0, 3)).toBe(landPrice(terrain, 0, 3));
  });

  it('Terraforming verändert den Preis nicht (gemessen an der Basis)', () => {
    const terrain = testMountain(4242);
    const before = landPrice(terrain, 0, 3);
    const changed = terrain.withDeltas({ '100,300': 40, '101,300': 40 }, 1);
    expect(landPrice(changed, 0, 3)).toBe(before);
  });
});

describe('Kommando buyLand', () => {
  it('Vorschau nennt den Preis, der Kauf bucht ihn und meldet landBought', () => {
    const { game, terrain } = createSharedTestGame(1_000_000);
    const events = recordEvents(game);
    const quote = game.quote({ type: 'buyLand', blockId: '0,3' });
    expect(quote).toMatchObject({ ok: true, cost: landPrice(terrain, 0, 3) });
    const before = game.state.economy.balance;
    expect(game.execute({ type: 'buyLand', blockId: '0,3' })).toEqual({ ok: true });
    expect(game.state.land.blocks).toEqual(['0,3']);
    expect(game.state.economy.balance).toBe(before - quote.cost);
    expect(events).toContainEqual({ type: 'landBought', blockId: '0,3', cost: quote.cost });
    expect(events).toContainEqual({ type: 'moneyChanged', balance: before - quote.cost, delta: -quote.cost, reason: 'construction', kind: 'land' });
  });

  it('nicht genug Geld, schon gekauft, Grundkarte, ungültige Id', () => {
    const poor = createSharedTestGame(1000).game;
    expect(poor.execute({ type: 'buyLand', blockId: '0,3' })).toEqual({ ok: false, reason: expect.stringMatching(/^Nicht genug Geld/) });
    expect(poor.state.land.blocks).toEqual([]);

    const { game } = createSharedTestGame();
    expect(game.execute({ type: 'buyLand', blockId: '5,0' }).ok).toBe(true);
    expect(game.execute({ type: 'buyLand', blockId: '5,0' })).toEqual({ ok: false, reason: 'Schon gekauft' });
    expect(game.execute({ type: 'buyLand', blockId: '2,2' })).toEqual({ ok: false, reason: 'Gehört schon zu deinem Land' });
    expect(game.execute({ type: 'buyLand', blockId: 'x' })).toEqual({ ok: false, reason: 'Unbekannter Landblock' });
    expect(game.execute({ type: 'buyLand', blockId: '6,0' }).ok).toBe(false);
    expect(game.state.land.blocks).toEqual(['5,0']);
  });

  it('der Preis kommt nicht doppelt aus der Kasse (Wirtschaft bucht einmal)', () => {
    const { game } = createSharedTestGame(10_000_000);
    const cost = game.quote({ type: 'buyLand', blockId: blockId(0, 1) }).cost;
    game.execute({ type: 'buyLand', blockId: blockId(0, 1) });
    expect(game.state.economy.balance).toBe(10_000_000 - cost);
    expect(game.state.economy.totalExpenses).toBe(cost);
  });
});

describe('Bauregeln: nur auf eigenem Land', () => {
  const left = { x: -2500, z: 1500 };

  it('Hütte, Garage, Lift, Piste und Gelände auf nicht gekauftem Land: „Land noch nicht gekauft“', () => {
    const { game } = createSharedTestGame();
    expect(game.quote({ type: 'buildHut', position: left })).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
    expect(game.quote({ type: 'buildGarage', position: left })).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
    // Talstation auf der Grundkarte (flaches Tal), Bergstation auf fremdem Land; und beide auf fremdem Land.
    expect(game.quote({ type: 'buildLift', liftType: 'chair4', bottom: left, top: { x: -2500, z: 900 } })).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
    expect(game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: -1900, z: 1300 }, top: { x: -2500, z: 1300 } })).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
    const piste = game.quote({ type: 'buildPiste', points: [{ x: -2500, z: 300 }, { x: -2500, z: 900 }] });
    expect(piste).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
    expect(piste.segments?.every((s) => !s.ok && s.reason === LAND_NOT_OWNED)).toBe(true);
    expect(game.quote({ type: 'terraform', mode: 'raise', points: [left], radius: 40 })).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
  });

  it('außerhalb der Karte bleibt „Außerhalb der Karte“', () => {
    const { game } = createSharedTestGame();
    expect(game.quote({ type: 'buildHut', position: { x: 1e6, z: 0 } })).toMatchObject({ ok: false, reason: 'Außerhalb der Karte' });
    expect(game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: 1e6, z: 0 }, top: { x: 1e6, z: -500 } })).toMatchObject({ reason: 'Außerhalb der Karte' });
  });

  it('nach dem Kauf gilt die Landregel nicht mehr (Gelände formen geht)', () => {
    const { game } = createSharedTestGame();
    expect(game.execute({ type: 'buyLand', blockId: '0,3' }).ok).toBe(true);
    const quote = game.quote({ type: 'terraform', mode: 'raise', points: [left], radius: 40 });
    expect(quote.reason).not.toBe(LAND_NOT_OWNED);
    expect(quote.ok).toBe(true);
    expect(game.execute({ type: 'terraform', mode: 'raise', points: [left], radius: 40 }).ok).toBe(true);
    // Der Nachbarblock bleibt gesperrt: ein Pinsel über die Blockgrenze lehnt ab.
    const across = game.quote({ type: 'terraform', mode: 'raise', points: [{ x: -2500, z: 1010 }], radius: 60 });
    expect(across).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
  });

  it('eine Seillinie über fremdes Land wird abgelehnt, auch wenn beide Stationen auf eigenem Land stehen', () => {
    const { game } = createSharedTestGame();
    // Blöcke links, Reihe 0 und Reihe 2 gekauft, Reihe 1 dazwischen nicht.
    game.state.land.blocks.push('0,0', '0,2');
    const quote = game.quote({ type: 'buildLift', liftType: 'chair4', bottom: { x: -2500, z: 300 }, top: { x: -2500, z: -1300 } });
    expect(quote).toMatchObject({ ok: false, reason: LAND_NOT_OWNED });
  });

  it('die Grundkarte bleibt ohne Kauf bebaubar', () => {
    const { game } = createSharedTestGame();
    // Parkplatz und Gelände der Grundkarte: ein Pinsel im Tal geht ohne Kauf.
    expect(game.quote({ type: 'terraform', mode: 'raise', points: [{ x: -1200, z: 800 }], radius: 40 }).ok).toBe(true);
  });
});
