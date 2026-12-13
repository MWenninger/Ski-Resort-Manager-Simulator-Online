import { describe, expect, it } from 'vitest';
import { createInitialState } from '../core/initial-state';
import type { Piste } from '../core/state';
import { testMountain } from '../testing/mountain';
import { createObstacleSource } from './obstacle-source-render';
import { createObstacleField, moveAndCollide } from './obstacles';

const SEED = 4242;

describe('Hindernisquelle (Bäume aus placeTrees und Lichtungen)', () => {
  it('Hash wird nur bei geänderter Lichtungskennung neu aufgebaut; eine Piste rodet die Bäume darunter', () => {
    const terrain = testMountain(SEED);
    const state = createInitialState(SEED, { balance: 1_000_000, ticketPrice: 40 });
    const field = createObstacleField();
    const source = createObstacleSource(terrain, SEED, field);
    expect(source.refresh(state)).toBe(true);
    expect(source.treeBuilds).toBe(1);
    expect(source.refresh(state)).toBe(false);
    expect(source.treeBuilds).toBe(1);
    const before = field.treeCount;
    expect(before).toBeGreaterThan(1000);

    // Eine Piste mitten durch den Wald (Mittellinie der Karte, vom Mittelhang bis weit nach unten).
    const piste: Piste = {
      id: 'piste-1',
      points: [
        { x: 0, z: -400 },
        { x: 0, z: 300 },
      ],
      difficulty: 'red',
      width: 30,
      builtAt: 0,
      condition: 100,
    };
    state.pistes.push(piste);
    expect(source.refresh(state)).toBe(true);
    expect(source.treeBuilds).toBe(2);
    expect(field.treeCount).toBeLessThan(before);

    // Auf der Piste (30 m breit plus 5 m Rand) steht kein Baum im Weg: Fahrt längs der Mitte trifft nichts.
    let x = 0;
    let z = -390;
    let vx = 0;
    let vz = 20;
    let hits = 0;
    for (let i = 0; i < 340; i++) {
      const r = moveAndCollide(field, { x, z }, { x: vx, z: vz }, 0.1);
      ({ x, z, vx, vz } = r);
      if (r.hit) hits++;
    }
    expect(hits).toBe(0);
    expect(z).toBeGreaterThan(280);

    // Wieder entfernt: der Hash baut sich erneut auf und hat wieder alle Bäume.
    state.pistes.length = 0;
    expect(source.refresh(state)).toBe(true);
    expect(source.treeBuilds).toBe(3);
    expect(field.treeCount).toBe(before);
  });

  it('applyRegions erzwingt den Neuaufbau beim nächsten refresh', () => {
    const terrain = testMountain(SEED);
    const state = createInitialState(SEED, { balance: 1_000_000, ticketPrice: 40 });
    const field = createObstacleField();
    const source = createObstacleSource(terrain, SEED, field);
    source.refresh(state);
    source.applyRegions([{ x0: -100, z0: -100, x1: 100, z1: 100 }]);
    expect(source.refresh(state)).toBe(true);
    expect(source.treeBuilds).toBe(2);
  });
});
