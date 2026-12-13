// Kommando terraform, Kosten, Grenzen, Zonen, „nichts zerstören“, Speichern, Determinismus.
import { describe, expect, it, vi } from 'vitest';
import type { Game } from '../core/game';
import { parseSave, saveGame } from '../core/save';
import type { Vec2 } from '../core/state';
import { createSharedTestGame, createTestGame, TEST_SEED } from '../testing/test-resort';
import { TERRAIN_MAX_DELTA, cellKey, commitTerrainDeltas, syncTerrain } from '../core/terrain-edits';
import { buildNetwork, networkSignature } from '../skiers/network';
import { generateTerrain } from '../terrain';
import { HOTEL_MAX_SLOPE } from '../core/hotel';
import { LIFT_MAX_STATION_SLOPE, evaluateLift, pisteDifficulty } from './rules';
import {
  TERRAFORM_COST_PER_M3,
  TERRAFORM_MAX_RADIUS,
  TERRAFORM_MIN_COST,
  TERRAFORM_MIN_RADIUS,
  TERRAFORM_SOFT_EDGE,
  TERRAFORM_STEP,
  brushWeight,
  evaluateTerraform,
  planTerraform,
  findDestroyed,
  terraformCost,
  type TerraformMode,
} from './terraform';
import { createMemoryStore, recordEvents } from '../testing/helpers';

/** Freie Stelle ohne Anlagen, im Wald/Tal, genau auf dem Raster (x = -1200 → ix 180, z = 800 → iz 280; Ursprung des Rasters links oben bei x = -3000, z = -2000). */
const FREE: Vec2 = { x: -1200, z: 800 };
/** Anfang einer flachen (blauen) Testpiste bei x = -1200; weiter oben ist der Hang inzwischen dort schwarz (Steilstufe). */
const PISTE_Z0 = 500;

function shape(game: Game, mode: TerraformMode, points: Vec2[], radius: number, targetHeight?: number) {
  return game.execute({ type: 'terraform', mode, points, radius, ...(targetHeight !== undefined ? { targetHeight } : {}) });
}

function sumVolume(deltas: Readonly<Record<string, number>>): number {
  return Object.values(deltas).reduce((sum, d) => sum + Math.abs(d) * 100, 0);
}

describe('Pinsel und Kosten', () => {
  it('Weichkante: 1 im Kern, 0 am Rand, 0,5 in der Mitte der Weichkante (30 % des Radius)', () => {
    const r = 50;
    const core = r * (1 - TERRAFORM_SOFT_EDGE);
    expect(brushWeight(0, r)).toBe(1);
    expect(brushWeight(core, r)).toBe(1);
    expect(brushWeight(core + (r - core) / 2, r)).toBeCloseTo(0.5, 6);
    expect(brushWeight(r, r)).toBe(0);
    expect(brushWeight(r + 5, r)).toBe(0);
    expect(brushWeight(core + 1, r)).toBeLessThan(1);
  });

  it('Kosten: 4 € je m³, mindestens 500 €', () => {
    expect(TERRAFORM_COST_PER_M3).toBe(4);
    expect(terraformCost(10_000)).toBe(40_000);
    expect(terraformCost(10)).toBe(TERRAFORM_MIN_COST);
    expect(terraformCost(0)).toBe(TERRAFORM_MIN_COST);
  });

  it('Radiusgrenzen 20 bis 80 m', () => {
    const { game } = createSharedTestGame();
    for (const radius of [TERRAFORM_MIN_RADIUS - 1, TERRAFORM_MAX_RADIUS + 1, NaN]) {
      const q = game.quote({ type: 'terraform', mode: 'raise', points: [FREE], radius });
      expect(q.ok).toBe(false);
      expect(q.reason).toContain('Pinselradius');
    }
    for (const radius of [TERRAFORM_MIN_RADIUS, TERRAFORM_MAX_RADIUS]) {
      expect(game.quote({ type: 'terraform', mode: 'raise', points: [FREE], radius }).ok).toBe(true);
    }
  });

  it('mehr als 40 Punkte und leerer Strich werden abgelehnt', () => {
    const { game } = createSharedTestGame();
    const many = Array.from({ length: 41 }, (_, i) => ({ x: -1200 + i * 3, z: 800 }));
    expect(game.quote({ type: 'terraform', mode: 'raise', points: many, radius: 20 }).ok).toBe(false);
    expect(game.quote({ type: 'terraform', mode: 'raise', points: [], radius: 20 }).ok).toBe(false);
  });

  it('Mindestkosten bei winzigem Volumen', () => {
    const { game, terrain } = createSharedTestGame(10_000_000);
    const target = terrain.heightAt(FREE.x, FREE.z) + 3;
    expect(shape(game, 'level', [FREE], 40, target).ok).toBe(true);
    // Der Kern ist jetzt eben: noch 0,1 m darauf bewegt nur wenige m³.
    const quote = game.quote({ type: 'terraform', mode: 'level', points: [FREE], radius: 20, targetHeight: target + 0.1 });
    expect(quote.ok).toBe(true);
    expect(quote.volume ?? Infinity).toBeLessThan(125 + 1);
    expect(quote.cost).toBe(TERRAFORM_MIN_COST);
  });
});

describe('Modi', () => {
  it('level: Kern liegt auf der Zielhöhe, außerhalb des Radius bleibt alles; Kosten nach Volumen; Ereignisse', () => {
    const { game, terrain } = createSharedTestGame(1_000_000);
    const events = recordEvents(game);
    const target = terrain.heightAt(FREE.x, FREE.z) + 6;
    const before = game.state.economy.balance;
    const quote = game.quote({ type: 'terraform', mode: 'level', points: [FREE], radius: 40, targetHeight: target });
    expect(quote.ok).toBe(true);
    const result = shape(game, 'level', [FREE], 40, target);
    expect(result.ok).toBe(true);
    // Kern (bis 28 m): auf 0,1 m genau auf der Zielhöhe
    for (const dx of [0, 10, 20]) expect(terrain.heightAt(FREE.x + dx, FREE.z)).toBeCloseTo(target, 0);
    // jenseits des Radius unverändert
    expect(terrain.heightAt(FREE.x + 60, FREE.z)).toBe(terrain.baseHeightAt(FREE.x + 60, FREE.z));
    // Kosten = bewegtes Volumen × Preis
    const volume = sumVolume(game.state.terrain.deltas);
    expect(quote.cost).toBe(Math.max(TERRAFORM_MIN_COST, Math.round(volume * TERRAFORM_COST_PER_M3)));
    expect(quote.volume).toBeCloseTo(volume, 3);
    expect(game.state.economy.balance).toBe(before - quote.cost);
    expect(game.state.terrain.revision).toBe(1);
    expect(events.some((e) => e.type === 'terrainChanged')).toBe(true);
    const shaped = events.find((e) => e.type === 'terrainShaped');
    expect(shaped && shaped.type === 'terrainShaped' ? shaped.cost : -1).toBe(quote.cost);
    expect(events.some((e) => e.type === 'moneyChanged' && e.kind === 'terraform' && e.delta === -quote.cost)).toBe(true);
  });

  it('level ohne Zielhöhe nimmt die Höhe am ersten Punkt (nur das Gelände zwischen Strichanfang und Rand ändert sich)', () => {
    const { game, terrain } = createSharedTestGame(1_000_000);
    const start = { x: FREE.x - 30, z: FREE.z };
    const h0 = terrain.heightAt(start.x, start.z);
    expect(shape(game, 'level', [start, { x: FREE.x + 30, z: FREE.z }], 30).ok).toBe(true);
    expect(terrain.heightAt(FREE.x + 30, FREE.z)).toBeCloseTo(h0, 0);
    expect(terrain.heightAt(FREE.x, FREE.z)).toBeCloseTo(h0, 0);
  });

  it('raise und lower: ±1,5 m im Kern je Strich, kumulativ', () => {
    const { game, terrain } = createSharedTestGame(10_000_000);
    const key = cellKey(180, 280);
    expect(TERRAFORM_STEP).toBe(1.5);
    expect(shape(game, 'raise', [FREE], 30).ok).toBe(true);
    expect(game.state.terrain.deltas[key]).toBe(1.5);
    expect(shape(game, 'raise', [FREE], 30).ok).toBe(true);
    expect(game.state.terrain.deltas[key]).toBe(3);
    expect(shape(game, 'lower', [FREE], 30).ok).toBe(true);
    expect(shape(game, 'lower', [FREE], 30).ok).toBe(true);
    expect(game.state.terrain.deltas[key]).toBeUndefined();
    expect(terrain.heightAt(FREE.x, FREE.z)).toBe(terrain.baseHeightAt(FREE.x, FREE.z));
  });

  it('Fels bleibt unverändert; Teil-Zellen werden ausgelassen und gemeldet; nur Fels wird abgelehnt', () => {
    const { game, terrain } = createSharedTestGame(10_000_000);
    const rock = { x: 0, z: -1900 };
    expect(terrain.zoneAt(rock.x, rock.z)).toBe('highAlpine');
    const onlyRock = game.quote({ type: 'terraform', mode: 'raise', points: [rock], radius: 40 });
    expect(onlyRock.ok).toBe(false);
    expect(onlyRock.reason).toContain('Fels');
    const mixed: Vec2[] = [{ x: 0, z: -1650 }, { x: 0, z: -1900 }];
    expect(terrain.zoneAt(mixed[0]!.x, mixed[0]!.z)).not.toBe('highAlpine');
    expect(terrain.zoneAt(mixed[1]!.x, mixed[1]!.z)).toBe('highAlpine');
    const quote = game.quote({ type: 'terraform', mode: 'raise', points: mixed, radius: 80 });
    expect(quote.ok).toBe(true);
    expect(quote.costNote).toMatch(/\d+ Zellen im Fels ausgelassen/);
    expect(shape(game, 'raise', mixed, 80).ok).toBe(true);
    const keys = Object.keys(game.state.terrain.deltas);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      const [ix, iz] = k.split(',').map(Number);
      expect(terrain.zoneAt(-3000 + ix! * 10, -2000 + iz! * 10)).not.toBe('highAlpine');
    }
  });

  it('Höhengrenzen: kumulativ höchstens 60 m, nie tiefer als Talboden − 5 m', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    expect(shape(game, 'level', [FREE], 40, terrain.heightAt(FREE.x, FREE.z) + 500).ok).toBe(true);
    const deltas = Object.values(game.state.terrain.deltas);
    expect(Math.max(...deltas.map(Math.abs))).toBe(TERRAIN_MAX_DELTA);
    expect(game.state.terrain.deltas[cellKey(180, 280)]).toBe(TERRAIN_MAX_DELTA);
    // tief absenken: tiefster Punkt der Karte − 5 m
    const low: Vec2 = { x: 0, z: 1300 };
    expect(shape(game, 'level', [low], 40, terrain.minHeight - 200).ok).toBe(true);
    const floor = terrain.minHeight - 5;
    for (const k of Object.keys(game.state.terrain.deltas)) {
      const [ix, iz] = k.split(',').map(Number);
      expect(terrain.heightAt(-3000 + ix! * 10, -2000 + iz! * 10)).toBeGreaterThanOrEqual(Math.min(floor, terrain.baseHeightAt(-3000 + ix! * 10, -2000 + iz! * 10)) - 0.06);
    }
  });

  it('Zellengrenze: zu viele Änderungen werden abgelehnt', () => {
    const { game, terrain } = createSharedTestGame();
    const current: Record<string, number> = {};
    // 24.950 Zellen weit weg vom Strich belegen (Raster 601 × 401)
    let n = 0;
    for (let iz = 300; iz < 401 && n < 24_950; iz++) for (let ix = 0; ix < 601 && n < 24_950; ix++, n++) current[cellKey(ix, iz)] = 1;
    const plan = planTerraform(terrain, current, { mode: 'raise', points: [FREE], radius: 80 });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toContain('Zu viel Gelände');
    expect(game.state.terrain.revision).toBe(0);
  });

  it('die Vorschau (quote) ändert nichts', () => {
    const { game, terrain } = createSharedTestGame();
    expect(game.quote({ type: 'terraform', mode: 'raise', points: [FREE], radius: 40 }).ok).toBe(true);
    expect(game.state.terrain.revision).toBe(0);
    expect(Object.keys(game.state.terrain.deltas)).toHaveLength(0);
    expect(terrain.revision).toBe(0);
  });
});

describe('Geld', () => {
  it('Guard: zu wenig Geld wird abgelehnt, das Gelände bleibt', () => {
    const { game } = createSharedTestGame(1_000);
    const result = shape(game, 'raise', [FREE], 40);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/^Nicht genug Geld/);
    expect(game.state.terrain.revision).toBe(0);
    expect(game.state.economy.balance).toBe(1_000);
  });
});

describe('nichts zerstören', () => {
  it('ein Lift, der danach zu steil wäre, verhindert die Änderung; Name steht im Grund', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    expect(game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: -500, z: 1000 }, top: { x: -500, z: 300 } }).ok).toBe(true);
    // Der Liftbau kann die Stationen schon geebnet haben (inzwischen auf üblichen Hängen); danach ändert sich nichts mehr.
    const revision = game.state.terrain.revision;
    const mid = { x: -500, z: 650 };
    const result = shape(game, 'level', [mid], 60, terrain.heightAt(mid.x, mid.z) + 40);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('Sessellift 1');
    expect(game.state.terrain.revision).toBe(revision);
    // sanfte Änderung neben der Trasse geht
    expect(shape(game, 'raise', [{ x: -700, z: 650 }], 20).ok).toBe(true);
  });

  it('eine Station auf nicht mehr bebaubarem Gelände verhindert die Änderung', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    expect(game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: -500, z: 1000 }, top: { x: -500, z: 300 } }).ok).toBe(true);
    const result = shape(game, 'level', [{ x: -500, z: 1034 }], 40, terrain.heightAt(-500, 1000) + 45);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('Sessellift 1');
  });

  it('der Parkplatz muss bebaubar bleiben', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    const p = game.state.parking!.position;
    const result = shape(game, 'level', [{ x: p.x + 34, z: p.z }], 40, terrain.heightAt(p.x, p.z) + 40);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('Parkplatz');
    // flaches Absenken des Parkplatzes ist erlaubt
    expect(shape(game, 'level', [p], 40, terrain.heightAt(p.x, p.z) - 4).ok).toBe(true);
  });

  it('eine Piste, die danach bergauf führen würde, verhindert die Änderung', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    const points = [0, 1, 2, 3, 4, 5].map((i) => ({ x: -1200, z: PISTE_Z0 + i * 80 }));
    expect(game.execute({ type: 'buildPiste', points }).ok).toBe(true);
    const result = shape(game, 'level', [{ x: -1200, z: PISTE_Z0 + 40 }], 40, terrain.heightAt(-1200, PISTE_Z0 + 40) + 20);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('Blau 1');
  });

  it('eine gültige Änderung an einer Piste ändert ihre Schwierigkeit aus der Geometrie', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    const points = [0, 1, 2, 3, 4, 5].map((i) => ({ x: -1200, z: PISTE_Z0 + i * 80 }));
    expect(game.execute({ type: 'buildPiste', points }).ok).toBe(true);
    const piste = game.state.pistes[0]!;
    expect(piste.difficulty).toBe('blue');
    expect(shape(game, 'level', [{ x: -1200, z: PISTE_Z0 + 40 }], 40, terrain.heightAt(-1200, PISTE_Z0 + 40) + 8).ok).toBe(true);
    expect(piste.difficulty).toBe(pisteDifficulty(terrain, piste.points));
    expect(piste.difficulty).not.toBe('blue');
  });

  it('eine Hütte auf zu steilem Gelände verhindert die Änderung', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    const points = [0, 1, 2, 3, 4, 5].map((i) => ({ x: -1200, z: PISTE_Z0 + i * 80 }));
    expect(game.execute({ type: 'buildPiste', points }).ok).toBe(true);
    const hutAt = { x: -1160, z: PISTE_Z0 + 100 };
    expect(game.execute({ type: 'buildHut', position: hutAt }).ok).toBe(true);
    const result = shape(game, 'level', [{ x: hutAt.x + 34, z: hutAt.z }], 40, terrain.heightAt(hutAt.x, hutAt.z) + 40);
    expect(result.ok).toBe(false);
  });

  it('ein Hotel auf zu steilem Gelände nach der Änderung verhindert sie, mit Namen in der Meldung', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    const at = { x: -1200, z: 800 };
    game.state.hotels.push({ id: 'hotel-t', name: 'Hotel T', position: at, beds: 100, builtAt: 0 });
    // Das Hotel steht vorher gültig (flach, bebaubar), sonst blockiert es nichts.
    expect(terrain.isBuildable(at.x, at.z)).toBe(true);
    expect(terrain.slopeAt(at.x, at.z)).toBeLessThanOrEqual(HOTEL_MAX_SLOPE);
    const request = { mode: 'level' as const, points: [{ x: at.x + 34, z: at.z }], radius: 40, targetHeight: terrain.heightAt(at.x, at.z) + 40 };
    const quote = evaluateTerraform(terrain, game.state, request);
    expect(quote.ok).toBe(false);
    expect(quote.reason).toContain('Hotel T');
    expect(shape(game, 'level', request.points, request.radius, request.targetHeight).ok).toBe(false);
    // Ohne das Hotel geht dieselbe Änderung.
    game.state.hotels.length = 0;
    expect(evaluateTerraform(terrain, game.state, request).ok).toBe(true);
  }, 60_000);
});

describe('nichts zerstören', () => {
  const BOTTOM = { x: -500, z: 1000 };
  const TOP = { x: -500, z: 300 };

  it('Seil und Trasse: ein schmaler Höcker unter dem Seil macht den Lift ungültig, Name und Grund stehen in der Ablehnung', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    expect(game.execute({ type: 'buildLift', liftType: 'chair4', bottom: BOTTOM, top: TOP }).ok).toBe(true);
    // Eine einzelne Zelle 60 m höher (schmaler Höcker, wie ein Strich ihn nie direkt macht) trifft Seil und Steigung.
    const spike = { [cellKey(250, 265)]: 60 };
    const after = terrain.withDeltas(spike, 1);
    const area = { x0: -520, z0: 630, x1: -480, z1: 670 };
    const reason = findDestroyed(terrain, () => after, game.state, area);
    expect(reason).toContain('Sessellift 1');
    expect(reason).toMatch(/steil|Seil|Stütze/);
    // Ein kleiner Höcker (Stützen genügen) ist erlaubt.
    expect(findDestroyed(terrain, () => terrain.withDeltas({ [cellKey(250, 265)]: 3 }, 1), game.state, area)).toBeNull();
    // Breite Anhebung unter dem Seil ist über evaluateTerraform gültig oder abgelehnt, aber nie ohne Liftnamen im Grund.
    const wide = evaluateTerraform(terrain, game.state, { mode: 'level', points: [{ x: -500, z: 650 }], radius: 60, targetHeight: terrain.heightAt(-500, 650) + 30 });
    expect(wide.ok).toBe(false);
    expect(wide.reason).toContain('Sessellift 1');
  }, 60_000);

  it('eine Station auf einem Hang zwischen 0,6 und 0,9 ist abgelehnt, der Liftname steht im Grund', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    expect(game.execute({ type: 'buildLift', liftType: 'chair4', bottom: BOTTOM, top: TOP }).ok).toBe(true);
    // Der Liftbau kann die Stationen schon geebnet haben (inzwischen auf üblichen Hängen); danach ändert sich nichts mehr.
    const revision = game.state.terrain.revision;
    const p = { x: BOTTOM.x + 20, z: BOTTOM.z };
    const request = { mode: 'level' as const, points: [p], radius: 20, targetHeight: terrain.heightAt(p.x, p.z) - 12 };
    const plan = planTerraform(terrain, game.state.terrain.deltas, request);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const slope = terrain.withDeltas(plan.deltas, 1).slopeAt(BOTTOM.x, BOTTOM.z);
    expect(slope).toBeGreaterThan(LIFT_MAX_STATION_SLOPE);
    expect(slope).toBeLessThan(0.9);
    const quote = evaluateTerraform(terrain, game.state, request);
    expect(quote.ok).toBe(false);
    expect(quote.reason).toContain('Sessellift 1');
    expect(quote.reason).toContain('Station zu steil');
    expect(game.state.terrain.revision).toBe(revision);
  }, 60_000);

  it('ein schon vorher ungültiger Lift blockiert eine Änderung in seiner Nähe nicht', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    expect(game.execute({ type: 'buildLift', liftType: 'chair4', bottom: BOTTOM, top: TOP }).ok).toBe(true);
    // Bestand ungültig machen (an der Prüfung vorbei, wie ein alter Spielstand): Mitte der Trasse stark anheben.
    const bump: Record<string, number> = {};
    for (let ix = 248; ix <= 252; ix++) for (let iz = 262; iz <= 268; iz++) bump[cellKey(ix, iz)] = 50;
    commitTerrainDeltas(game.ctx, bump);
    expect(evaluateLift(game.terrain, [], { type: 'chair4', bottom: BOTTOM, top: TOP }).ok).toBe(false);
    const quote = evaluateTerraform(game.terrain, game.state, { mode: 'raise', points: [{ x: -500, z: 800 }], radius: 20 });
    expect(quote.ok).toBe(true);
    // Ein vorher gültiger Lift daneben wird dagegen weiter geschützt.
    expect(game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: -900, z: 1000 }, top: { x: -900, z: 300 } }).ok).toBe(true);
    const q2 = evaluateTerraform(game.terrain, game.state, { mode: 'level', points: [{ x: -900, z: 650 }], radius: 60, targetHeight: terrain.heightAt(-900, 650) + 40 });
    expect(q2.ok).toBe(false);
    expect(q2.reason).toContain('Sessellift 2');
  }, 60_000);

  it('Umstiege: das Netz wird nach commitTerrainDeltas aus der neuen Geometrie neu berechnet', () => {
    const { game } = createSharedTestGame(100_000_000);
    expect(game.execute({ type: 'buildLift', liftType: 'chair4', bottom: BOTTOM, top: TOP }).ok).toBe(true);
    const second = game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: -440, z: 330 }, top: { x: -440, z: -250 } });
    expect(second.ok).toBe(true);
    const before = buildNetwork(game.state, game.terrain);
    const a = before.liftById.get(game.state.lifts[0]!.id)!;
    expect(a.transfers.length).toBe(1);
    // Gelände unter der Talstation des zweiten Lifts um 50 m anheben: bergauf zu steil (Höhenregel des Fußwegs: höchstens max(10 m, 30 % des Abstands), hier rund 20 m bei 67 m).
    const bump: Record<string, number> = {};
    for (let ix = 254; ix <= 258; ix++) for (let iz = 231; iz <= 235; iz++) bump[cellKey(ix, iz)] = 50;
    commitTerrainDeltas(game.ctx, bump);
    expect(networkSignature(game.state, undefined, game.terrain.revision)).not.toBe(before.signature);
    const after = buildNetwork(game.state, game.terrain);
    expect(after.signature).not.toBe(before.signature);
    expect(after.liftById.get(game.state.lifts[0]!.id)!.transfers.length).toBe(0);
  }, 60_000);

  it('Cache: gleiche Quotes bauen das Gelände danach nur einmal; andere Änderung oder neue Revision rechnet neu', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    expect(game.execute({ type: 'buildLift', liftType: 'chair4', bottom: BOTTOM, top: TOP }).ok).toBe(true);
    const spy = vi.spyOn(terrain, 'withDeltas');
    const request = { mode: 'raise' as const, points: [{ x: -500, z: 650 }], radius: 30 };
    const q1 = evaluateTerraform(terrain, game.state, request);
    const q2 = evaluateTerraform(terrain, game.state, { ...request, points: [{ x: -500, z: 650 }] });
    expect(q2).toEqual(q1);
    expect(spy).toHaveBeenCalledTimes(1);
    // andere Änderung
    evaluateTerraform(terrain, game.state, { mode: 'lower', points: [{ x: -500, z: 650 }], radius: 30 });
    expect(spy).toHaveBeenCalledTimes(2);
    // gleiche Änderung, aber neue Revision (echter Strich an anderer Stelle, dann wieder Quote)
    expect(shape(game, 'raise', [{ x: -900, z: 800 }], 20).ok).toBe(true);
    const calls = spy.mock.calls.length;
    evaluateTerraform(terrain, game.state, request);
    expect(spy.mock.calls.length).toBe(calls + 1);
    evaluateTerraform(terrain, game.state, request);
    expect(spy.mock.calls.length).toBe(calls + 1);
    spy.mockRestore();
  }, 60_000);
});

describe('Speichern und Determinismus', () => {

  it('Speichern und Laden einer geformten Welt ergibt dieselben Höhen', () => {
    const { game, terrain } = createTestGame(10_000_000);
    expect(shape(game, 'level', [FREE, { x: FREE.x + 80, z: FREE.z + 40 }], 50, terrain.heightAt(FREE.x, FREE.z) + 5).ok).toBe(true);
    expect(shape(game, 'raise', [{ x: -900, z: 700 }], 30).ok).toBe(true);
    const store = createMemoryStore();
    expect(saveGame(store, 's', 's', 'S', game.state, 0).ok).toBe(true);
    const loaded = parseSave(store.getItem('ski-sim:save:s') ?? '');
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const fresh = generateTerrain(TEST_SEED);
    syncTerrain(fresh, loaded.state);
    expect(fresh.revision).toBe(game.state.terrain.revision);
    for (let x = -1300; x <= -800; x += 17) for (let z = 650; z <= 900; z += 13) expect(fresh.heightAt(x, z)).toBe(terrain.heightAt(x, z));
  });

  it('gleiche Kommandos ergeben gleiche Schicht', () => {
    const run = (): string => {
      const { game } = createTestGame(10_000_000);
      shape(game, 'raise', [FREE, { x: FREE.x + 50, z: FREE.z }], 40);
      shape(game, 'lower', [{ x: FREE.x + 20, z: FREE.z + 10 }], 25);
      return JSON.stringify(game.state.terrain);
    };
    expect(run()).toBe(run());
  });

  it('evaluateTerraform ohne Anlagen: gleiche Quote wie game.quote', () => {
    const { game, terrain } = createSharedTestGame();
    const request = { mode: 'raise' as const, points: [FREE], radius: 40 };
    expect(evaluateTerraform(terrain, game.state, request)).toEqual(game.quote({ type: 'terraform', ...request }));
  });
});

describe('Folgeprüfung der Pisten ohne erneutes Einrasten', () => {
  it('eine Piste ohne Andocken nahe einer Station wird mit ihren gespeicherten Punkten geprüft', () => {
    const { game, terrain } = createSharedTestGame(100_000_000);
    expect(game.execute({ type: 'buildLift', liftType: 'chair4', bottom: { x: -1200, z: 1000 }, top: { x: -1200, z: 500 } }).ok).toBe(true);
    // Gespeicherter Anfang 72 m von der Bergstation: mit erneutem Einrasten wöge die Prüfung eine andere Linie (Anfang 25 m an der Station).
    game.state.pistes.push({
      id: 'piste-snapless',
      points: [{ x: -1130, z: 530 }, { x: -1130, z: 790 }],
      difficulty: 'blue',
      width: 30,
      builtAt: 0,
      name: 'Blau X',
      condition: 100,
    });
    const bump: Record<string, number> = {};
    for (let ix = 186; ix <= 188; ix++) for (let iz = 252; iz <= 254; iz++) bump[cellKey(ix, iz)] = 40;
    const after = terrain.withDeltas(bump, 1);
    const area = { x0: -1150, z0: 510, x1: -1110, z1: 550 };
    const reason = findDestroyed(terrain, () => after, game.state, area);
    expect(reason).toContain('Blau X');
  }, 60_000);
});
