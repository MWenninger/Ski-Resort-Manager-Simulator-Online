import { describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { Piste } from '../core/state';
import { Game } from '../core/game';
import type { GameEvent } from '../core/events';
import { createSkiersModule } from './index';
import { buildNetwork, networkSignature } from './network';

function piste(id: string, points: [number, number][], width = 30, difficulty: Piste['difficulty'] = 'red'): Piste {
  return { id, points: points.map(([x, z]) => ({ x, z })), difficulty, width, builtAt: 0 , condition: 100};
}

describe('Netz: Abzweige und Einmündungen', () => {
  const terrain = createFixtureTerrain();

  it('ohne zusätzliche Pisten gibt es nur die eine Strecke ab der Bergstation', () => {
    const net = buildNetwork(createFixtureState(), terrain);
    const info = net.liftById.get('lift-1');
    expect(info?.pistes.map((p) => p.piste.id)).toEqual(['piste-2']);
    expect(info?.pistes[0]?.pisteIds).toEqual(['piste-2']);
  });

  it('Abzweig: Piste, die auf einer anderen beginnt, ergibt eine zusätzliche Strecke ab der Bergstation', () => {
    const state = createFixtureState();
    // (45, -75) liegt auf piste-2 (30,-150) → (60,0)
    state.pistes.push(piste('piste-3', [[45, -75], [100, 230]]));
    const net = buildNetwork(state, terrain);
    const routes = net.liftById.get('lift-1')?.pistes ?? [];
    expect(routes.map((p) => p.piste.id).sort()).toEqual(['piste-2', 'piste-2>piste-3']);
    const branch = routes.find((p) => p.piste.id === 'piste-2>piste-3');
    expect(branch?.pisteIds).toEqual(['piste-2', 'piste-3']);
    expect(branch?.end).toEqual({ x: 100, z: 230 });
    expect(branch?.start).toEqual({ x: 30, z: -150 });
    // abgekürzt: kürzer als die Hauptpiste plus die Abzweig-Piste ganz
    expect(branch?.length).toBeGreaterThan(300);
    expect(net.pisteById.get('piste-2>piste-3')).toBe(branch);
  });

  it('eine Anschlusspiste verbindet eine in der Luft endende Piste mit dem Tal (Kette, schmalste Breite zählt)', () => {
    const state = createFixtureState();
    state.pistes.length = 0;
    state.pistes.push(piste('piste-4', [[0, -150], [-100, 0]]));
    // Alleine endet piste-4 im Nichts: keine Strecke.
    expect(buildNetwork(state, terrain).liftById.get('lift-1')?.pistes).toEqual([]);
    state.pistes.push(piste('piste-5', [[-100, 0], [-100, 230]], 20, 'blue'));
    const info = buildNetwork(state, terrain).liftById.get('lift-1');
    expect(info?.pistes.map((p) => p.piste.id)).toEqual(['piste-4>piste-5']);
    expect(info?.pistes[0]?.piste.width).toBe(20);
    expect(info?.pistes[0]?.piste.difficulty).toBe('red');
    expect(info?.suits.intermediate).toBe(true);
  });

  it('Einmündung: eine Piste, die auf einer anderen endet, fährt dort weiter bis zu deren Ende', () => {
    const state = createFixtureState();
    state.pistes.push(piste('piste-6', [[0, -150], [55, 5]]));
    const net = buildNetwork(state, terrain);
    const route = net.liftById.get('lift-1')?.pistes.find((p) => p.piste.id === 'piste-6>piste-2');
    expect(route).toBeDefined();
    expect(route?.end.x).toBeCloseTo(30);
    expect(route?.end.z).toBeCloseTo(240);
  });

  it('Kennung ändert sich, wenn eine Piste geändert wird', () => {
    const state = createFixtureState();
    const before = networkSignature(state);
    const first = state.pistes[0];
    if (!first) throw new Error('Fixture ohne Piste');
    first.width = 60;
    expect(networkSignature(state)).not.toBe(before);
    const widthChanged = networkSignature(state);
    first.points[1] = { x: 70, z: 0 };
    expect(networkSignature(state)).not.toBe(widthChanged);
  });

  it('wiederholt keine Piste in einer Kette (Kreis)', () => {
    const state = createFixtureState();
    state.pistes.push(piste('piste-7', [[45, -75], [60, 0]]));
    state.pistes.push(piste('piste-8', [[60, 0], [45, -75]]));
    const net = buildNetwork(state, terrain);
    for (const route of net.liftById.get('lift-1')?.pistes ?? []) {
      expect(new Set(route.pisteIds).size).toBe(route.pisteIds.length);
    }
  });
});

describe('Gäste nutzen Abzweige', () => {
  it('fahren über den Abzweig ins Tal und melden beide beteiligten Pisten', () => {
    const state = createFixtureState();
    state.pistes.push(piste('piste-3', [[45, -75], [100, 230]]));
    state.economy.arrivalsPerHour = 400;
    const game = new Game(state, createFixtureTerrain());
    game.register(createSkiersModule());
    const finished: string[] = [];
    game.events.onAny((event: GameEvent) => {
      if (event.type === 'guestFinishedRun') finished.push(event.pisteId);
    });
    for (let i = 0; i < 1500; i++) game.step(1);
    expect(finished).toContain('piste-3');
    expect(finished).toContain('piste-2');
  });
});
