import { describe, expect, it } from 'vitest';
import type { Vec2 } from '../core/state';
import { planStationLeveling, levelObstacles } from '../resort/station-leveling';
import { createSharedTestGame } from '../testing/test-resort';
import { buildPreview, levelNote, type PreviewState } from './tool-preview';

// Herrichtungs-Hinweis in der Lift-Vorschau: Text und Umriss nur bei spürbarer Herrichtung, die Vorschau ändert nichts.

const previewState = (bottom: Vec2, top: Vec2): PreviewState => ({
  tool: 'lift',
  lift: { type: 'chair8', middle: false },
  hutType: 'lodge',
  pisteOpts: { width: 30, drawMode: 'click', snap: true },
  terraformOpts: { mode: 'level', radius: 40, startHeight: true },
  placed: [bottom],
  hoverPoint: top,
  stroke: null,
  editId: null,
  editPoints: [],
  grab: null,
  editWidth: 30,
  rotation: 0,
});

function uphill(heightAt: (x: number, z: number) => number, p: Vec2): Vec2 {
  const gx = heightAt(p.x + 25, p.z) - heightAt(p.x - 25, p.z);
  const gz = heightAt(p.x, p.z + 25) - heightAt(p.x, p.z - 25);
  const len = Math.hypot(gx, gz) || 1;
  return { x: gx / len, z: gz / len };
}

describe('levelNote', () => {
  it('schweigt ohne Ebnung und nennt die Stationen', () => {
    expect(levelNote([])).toBeNull();
    expect(levelNote(['bottom'])).toBe('Gelände unter der Talstation wird geebnet');
    expect(levelNote(['bottom', 'top'])).toBe('Gelände unter Talstation und Bergstation wird geebnet');
    expect(levelNote(['bottom', 'middle', 'top'])).toBe('Gelände unter Talstation, Mittelstation und Bergstation wird geebnet');
    expect(levelNote(['bottom', 'top'], [{ which: 'bottom', maxCut: 6.3, maxFill: 0.4 }, { which: 'top', maxCut: 2, maxFill: 4.6 }])).toBe(
      'Gelände unter Talstation und Bergstation wird geebnet (Einschnitt bis 6 m, Aufschüttung bis 5 m)',
    );
  });
});

describe('Lift-Vorschau: Ebnung', () => {
  it('Schlepplift: kein Hinweis, nur die Zone der Talstation (ebenes Gelände: siehe resort/station-leveling.test.ts)', () => {
    const { game, terrain } = createSharedTestGame();
    let found: { bottom: Vec2; top: Vec2 } | null = null;
    for (let z = 1500; z >= -1500 && !found; z -= 40) {
      for (let x = -1800; x <= 1800 && !found; x += 40) {
        const up = uphill(terrain.heightAt, { x, z });
        const bottom = { x, z };
        const top = { x: Math.round(x + up.x * 300), z: Math.round(z + up.z * 300) };
        if (game.quote({ type: 'buildLift', liftType: 'drag', bottom, top }).ok) found = { bottom, top };
      }
    }
    if (!found) throw new Error('kein Ort für einen Schlepplift');
    const state = previewState(found.bottom, found.top);
    const p = buildPreview(game, { ...state, lift: { type: 'drag', middle: false } });
    expect(p.status).toBe('valid');
    expect(p.hint ?? '').not.toContain('geebnet');
    expect(p.zones).toHaveLength(1);
  });

  it('steiler Hang: Hinweis und Umriss, Zustand und Gelände bleiben unverändert', () => {
    const { game, terrain } = createSharedTestGame();
    const { state } = game;
    const obstacles = levelObstacles(state);
    let found: { bottom: Vec2; top: Vec2 } | null = null;
    for (let z = -1500; z <= 1500 && !found; z += 40) {
      for (let x = -1800; x <= 1800 && !found; x += 40) {
        const s = terrain.slopeAt(x, z);
        if (s < 0.52 || s > 0.6) continue;
        const up = uphill(terrain.heightAt, { x, z });
        const bottom = { x, z };
        const top = { x: Math.round(x + up.x * 300), z: Math.round(z + up.z * 300) };
        if (!game.quote({ type: 'buildLift', liftType: 'chair8', bottom, top }).ok) continue;
        if (planStationLeveling(terrain, { type: 'chair8', bottom, top }, 'bottom', { land: state.land, obstacles }).kind === 'plan') found = { bottom, top };
      }
    }
    if (!found) throw new Error('kein steiler Ort auf dem Testberg');
    const before = JSON.stringify(state);
    const rev = terrain.revision;
    const p = buildPreview(game, previewState(found.bottom, found.top));
    expect(p.status).toBe('valid');
    expect(p.hint).toContain('Gelände unter');
    expect(p.hint).toContain('geebnet');
    expect(p.hint).toContain('Einschnitt bis');
    expect(p.hint).toContain('Aufschüttung bis');
    // Zone der Talstation plus je hergerichteter Station Ebene und äußerer Böschungsrand.
    expect(p.zones.length).toBeGreaterThanOrEqual(3);
    // Zweiter Aufruf (Zwischenspeicher) liefert dasselbe; nichts hat sich geändert.
    expect(buildPreview(game, previewState(found.bottom, found.top)).hint).toBe(p.hint);
    expect(JSON.stringify(state)).toBe(before);
    expect(terrain.revision).toBe(rev);
  }, 60_000);
});
