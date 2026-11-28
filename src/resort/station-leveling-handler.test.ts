import { describe, expect, it } from 'vitest';
import type { Vec2 } from '../core/state';
import { createSharedTestGame } from '../testing/test-resort';
import { recordEvents, roundTripState } from '../testing/helpers';
import { levelObstacles, planStationLeveling, stationConflict } from './station-leveling';

// Ebnen steiler Stationshänge im Bau-Handler auf dem Testberg: Schicht im Zustand, kostenfrei,
// Speichern/Laden bitgleich, Rückgängig lässt die Ebnung stehen.

/** Bergauf-Richtung an p (Gefälle über ±25 m), Einheitsvektor. */
function uphill(heightAt: (x: number, z: number) => number, p: Vec2): Vec2 {
  const d = 25;
  const gx = heightAt(p.x + d, p.z) - heightAt(p.x - d, p.z);
  const gz = heightAt(p.x, p.z + d) - heightAt(p.x, p.z - d);
  const len = Math.hypot(gx, gz) || 1;
  return { x: gx / len, z: gz / len };
}

describe('Ebnen steiler Stationshänge: Bau-Handler', () => {
  it('8er auf steilem Hang: Talstation geebnet, ohne Aufpreis, Speichern/Laden bitgleich, Rückgängig lässt die Ebnung stehen', () => {
    const { game, terrain } = createSharedTestGame();
    const { state } = game;
    // Erster steiler Ort (Gefälle 52–60 %) auf eigenem Land, an dem die Talstation eines 300-m-8ers geebnet würde.
    let found: { bottom: Vec2; top: Vec2 } | null = null;
    const obstacles = levelObstacles(state);
    for (let z = -1500; z <= 1500 && !found; z += 40) {
      for (let x = -1800; x <= 1800 && !found; x += 40) {
        const s = terrain.slopeAt(x, z);
        if (s < 0.52 || s > 0.6) continue;
        const up = uphill(terrain.heightAt, { x, z });
        const bottom = { x, z };
        const top = { x: Math.round(x + up.x * 300), z: Math.round(z + up.z * 300) };
        if (!game.quote({ type: 'buildLift', liftType: 'chair8', bottom, top }).ok) continue;
        const plan = planStationLeveling(terrain, { type: 'chair8', bottom, top }, 'bottom', { land: state.land, obstacles });
        if (plan.kind === 'plan') found = { bottom, top };
      }
    }
    if (!found) throw new Error('kein steiler Ort auf dem Testberg');
    const command = { type: 'buildLift' as const, liftType: 'chair8' as const, ...found };
    const quote = game.quote(command);
    const balance = state.economy.balance;
    const events = recordEvents(game);
    const result = game.execute(command);
    expect(result.ok).toBe(true);
    // Schicht im Zustand, eine Revision, Ereignis für Kacheln/Wald/Netz, keine Buchung fürs Gelände.
    expect(state.terrain.revision).toBe(1);
    expect(Object.keys(state.terrain.deltas).length).toBeGreaterThan(0);
    expect(events.filter((e) => e.type === 'terrainChanged')).toHaveLength(1);
    expect(events.some((e) => e.type === 'terrainShaped')).toBe(false);
    expect(state.economy.balance).toBe(balance - quote.cost);
    expect(terrain.revision).toBe(1);
    // Nur Abtrag; die Stationsmitte sinkt höchstens wenig (sie liegt hier auf einem Rasterpunkt).
    expect(Object.values(state.terrain.deltas).every((v) => v < 0)).toBe(true);
    expect(terrain.baseHeightAt(found.bottom.x, found.bottom.z) - terrain.heightAt(found.bottom.x, found.bottom.z)).toBeLessThanOrEqual(0.05);
    // Danach ragt das Gelände nicht mehr an Deck oder Fahrzeuge (vorher schon nah dran oder durch).
    const built = state.lifts[0];
    if (!built) throw new Error('Lift fehlt');
    expect(stationConflict(terrain.withDeltas({}, 0), built, 'bottom')).toBeGreaterThan(-0.25);
    expect(stationConflict(terrain, built, 'bottom')).toBeLessThanOrEqual(0);
    // Speichern und Laden: Zustand samt Schicht bitgleich.
    expect(JSON.stringify(roundTripState(state))).toBe(JSON.stringify(state));
    // Rückgängig: der Lift ist weg, die Ebnung bleibt, kein Fehler.
    const deltas = JSON.stringify(state.terrain);
    const undo = game.execute({ type: 'undoLastBuild' });
    expect(undo.ok).toBe(true);
    expect(state.lifts).toHaveLength(0);
    expect(JSON.stringify(state.terrain)).toBe(deltas);
  }, 60_000);

  it('Lift auf normalem Hang: keine Änderung am Gelände', () => {
    const { game } = createSharedTestGame();
    const result = game.execute({ type: 'buildLift', liftType: 'chair8', bottom: { x: 0, z: 1050 }, top: { x: 0, z: 150 } });
    expect(result.ok).toBe(true);
    expect(game.state.terrain.revision).toBe(0);
    expect(Object.keys(game.state.terrain.deltas)).toHaveLength(0);
  });
});
