// Gibt ein Gast auf, weil der passende Zubringer überlastet ist (erwartete Wartezeit über MAX_WAIT), lautet der
// Grund 'wait' und nicht 'nothingSuitable' (sonst rät das HUD zu neuen Pisten statt zu mehr Liftkapazität).
import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import { createInitialState } from '../core/initial-state';
import { createLiftUsage, type Lift } from '../core/state';
import { staticTerrain } from '../core/testing/fixture';
import type { Zone } from '../core/terrain';
import { registerModules } from '../testing/helpers';

function terrain() {
  const half = 2000;
  const clamp = (v: number): number => Math.max(-half, Math.min(half, v));
  const heightAt = (_x: number, z: number): number => (clamp(z) >= 600 ? 0 : (600 - clamp(z)) * 0.3);
  const contains = (x: number, z: number): boolean => Math.abs(x) <= half && Math.abs(z) <= half;
  return staticTerrain({
    width: 4000, depth: 4000, minHeight: 0, maxHeight: heightAt(0, -half), treeLine: 300, arrival: { x: 0, z: 900 }, heightAt,
    slopeAt: (_x, z) => (clamp(z) >= 600 ? 0 : 0.3),
    zoneAt: (x, z): Zone => (heightAt(x, z) < 5 ? 'valley' : 'meadow'),
    isBuildable: contains, contains,
  });
}

function reasons(capacityPerMinute: number): Record<string, number> {
  const state = createInitialState(5, { balance: 0, ticketPrice: 60 });
  const lift: Lift = { id: 'lift-1', type: 'chair4', bottom: { x: 0, z: 760 }, top: { x: 0, z: 0 }, capacityPerMinute, speed: 5, builtAt: 0, feeder: true, usage: createLiftUsage(8.5 * 3600) };
  state.lifts.push(lift);
  const mk = (id: string, d: 'blue' | 'red' | 'black', x: number) => ({ id, difficulty: d, width: 30, points: [{ x, z: 0 }, { x: x + 20, z: 300 }, { x, z: 740 }], builtAt: 0, condition: 100 });
  state.pistes.push(mk('Pb', 'blue', 60), mk('Pr', 'red', -60), mk('Pk', 'black', 120));
  state.nextId = 10;
  const game = new Game(state, terrain());
  registerModules(game);
  state.economy.arrivalsPerHour = 900;
  const gave: Record<string, number> = {};
  game.events.on('guestGaveUp', (e) => { gave[e.reason] = (gave[e.reason] ?? 0) + 1; });
  for (let t = 0; t < 3 * 3600; t++) game.step(1);
  return gave;
}

describe('Grund des Aufgebens', () => {
  it('überlasteter Zubringer: Grund „wait“, nie „nothingSuitable“', () => {
    const gave = reasons(3);
    expect(gave['wait'] ?? 0).toBeGreaterThan(0);
    expect(gave['nothingSuitable'] ?? 0).toBe(0);
  }, 120000);

  it('ohne passende Piste bleibt „nothingSuitable“', () => {
    const state = createInitialState(5, { balance: 0, ticketPrice: 60 });
    const lift: Lift = { id: 'lift-1', type: 'chair4', bottom: { x: 0, z: 760 }, top: { x: 0, z: 0 }, capacityPerMinute: 40, speed: 5, builtAt: 0, feeder: true, usage: createLiftUsage(8.5 * 3600) };
    state.lifts.push(lift);
    const game = new Game(state, terrain());
    registerModules(game);
    state.economy.arrivalsPerHour = 900;
    const gave: Record<string, number> = {};
    game.events.on('guestGaveUp', (e) => { gave[e.reason] = (gave[e.reason] ?? 0) + 1; });
    for (let t = 0; t < 2 * 3600; t++) game.step(1);
    expect(gave['wait'] ?? 0).toBe(0);
  }, 120000);
});
