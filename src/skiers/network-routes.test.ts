// Obergrenzen der Strecken je Lift und Länge der Ketten (network-routes.ts).
import { describe, expect, it } from 'vitest';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { Piste } from '../core/state';
import { buildNetwork, MAX_ROUTE_PISTES, MAX_ROUTES_PER_LIFT } from './network';

function piste(id: string, points: [number, number][]): Piste {
  return { id, points: points.map(([x, z]) => ({ x, z })), difficulty: 'red', width: 30, builtAt: 0, condition: 100 };
}

describe('Netz: Obergrenzen der Strecken', () => {
  const terrain = createFixtureTerrain();

  it('MAX_ROUTES_PER_LIFT: ab der Obergrenze bricht das Sammeln ab, es bleiben genau so viele Strecken', () => {
    const state = createFixtureState();
    state.pistes.length = 0;
    // 70 Pisten, deren Anfang im Verbindungsradius der Bergstation (0, -150) liegt und die im Tal enden.
    for (let i = 0; i < MAX_ROUTES_PER_LIFT + 10; i++) state.pistes.push(piste(`many-${i}`, [[-17 + i * 0.5, -150], [-60 + i * 2, 230]]));
    const routes = buildNetwork(state, terrain).liftById.get('lift-1')?.pistes ?? [];
    expect(routes).toHaveLength(MAX_ROUTES_PER_LIFT);
    // Stumm und reihenfolgeabhängig: die ersten Pisten im Zustand kommen zuerst dran.
    expect(routes[0]?.piste.id).toBe('many-0');
    expect(new Set(routes.map((r) => r.piste.id)).size).toBe(routes.length);
  });

  it('MAX_ROUTES_PER_LIFT: unter der Obergrenze fällt keine Strecke weg', () => {
    const state = createFixtureState();
    for (let i = 0; i < 5; i++) state.pistes.push(piste(`few-${i}`, [[-20 + i * 10, -150], [-60 + i * 30, 230]]));
    const routes = buildNetwork(state, terrain).liftById.get('lift-1')?.pistes ?? [];
    expect(routes.length).toBeGreaterThanOrEqual(6);
    expect(routes.length).toBeLessThan(MAX_ROUTES_PER_LIFT);
  });

  it('MAX_ROUTE_PISTES: keine Strecke führt über mehr als die erlaubte Zahl von Pisten', () => {
    const state = createFixtureState();
    state.pistes.length = 0;
    // Kette aus sechs Pisten, jede beginnt am Ende der vorigen (Einmündung bzw. Anschluss); nur die letzte endet im Tal.
    const zs = [-150, -90, -30, 30, 90, 150, 230];
    for (let i = 0; i < 6; i++) state.pistes.push(piste(`chain-${i}`, [[0, zs[i] ?? 0], [0, zs[i + 1] ?? 0]]));
    const net = buildNetwork(state, terrain);
    for (const info of net.pisteById.values()) expect(info.pisteIds.length).toBeLessThanOrEqual(MAX_ROUTE_PISTES);
    for (const route of net.liftById.get('lift-1')?.pistes ?? []) expect(route.pisteIds.length).toBeLessThanOrEqual(MAX_ROUTE_PISTES);
  });
});
