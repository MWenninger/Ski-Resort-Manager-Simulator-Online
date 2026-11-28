// Zwei Lifte übereinander (Referenz-Aufbau). Unterer Lift L1 (Zubringer im Tal) mit Pisten von seiner
// Bergstation T1 ins Tal; an T1 liegt die Talstation des oberen Lifts L2, dessen Piste P2 von T2 zurück zur
// Talstation von L2 (bei T1) führt. Gemessen wird, wohin die Gäste an T1 gehen (Abfahrt oder Umstieg), wie stark
// beide Lifte und die Pisten genutzt werden und ob Gäste von oben wieder ins Tal kommen.
// Schneller Verhaltenstest (läuft in jedem `npm test`).
import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import { createInitialState } from '../core/initial-state';
import { createLiftUsage, type Difficulty, type GameState, type Lift, type Vec2 } from '../core/state';
import type { Terrain, Zone } from '../core/terrain';
import { staticTerrain } from '../core/testing/fixture';
import { createSkiersModule } from './index';
import { buildNetwork } from './network';
import { baseLiftId } from '../core/lift-ids';

/** Langer Hang (4 km): Tal ab z = 600 (Höhe 0), darüber 30 % Steigung Richtung −z, überall bebaubar. */
function longTerrain(): Terrain {
  const size = 4000;
  const half = size / 2;
  const clamp = (v: number): number => Math.max(-half, Math.min(half, v));
  const heightAt = (_x: number, z: number): number => (clamp(z) >= 600 ? 0 : (600 - clamp(z)) * 0.3);
  const contains = (x: number, z: number): boolean => Math.abs(x) <= half && Math.abs(z) <= half;
  return staticTerrain({
    width: size,
    depth: size,
    minHeight: 0,
    maxHeight: heightAt(0, -half),
    treeLine: 300,
    arrival: { x: 0, z: 900 },
    heightAt,
    slopeAt: (_x, z) => (clamp(z) >= 600 ? 0 : 0.3),
    zoneAt: (x, z): Zone => (heightAt(x, z) < 5 ? 'valley' : 'meadow'),
    isBuildable: contains,
    contains,
  });
}

function chair(id: string, bottom: Vec2, top: Vec2, feeder: boolean): Lift {
  return { id, type: 'chair4', bottom, top, capacityPerMinute: 40, speed: 5, builtAt: 0, feeder, usage: createLiftUsage(8.5 * 3600) };
}

/** Zickzack-Piste von `from` nach `to` (seitlich ausholend, damit sie lang und flach genug wirkt). */
function zigzag(from: Vec2, to: Vec2, swing: number): Vec2[] {
  const points: Vec2[] = [];
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const side = i === 0 || i === n ? 0 : i % 2 === 0 ? -1 : 1;
    points.push({ x: from.x + (to.x - from.x) * f + side * swing, z: from.z + (to.z - from.z) * f });
  }
  return points;
}

function piste(id: string, difficulty: Difficulty, points: Vec2[]): GameState['pistes'][number] {
  return { id, difficulty, width: 30, points, builtAt: 0, condition: 100 };
}

interface StackedOptions {
  /** Schwierigkeit der Piste P2 am oberen Lift. */
  upper?: Difficulty;
  /** Endet P2 nahe dem Anfang der unteren Pisten (Abzweig/Einmündung ins untere Netz)? */
  linked?: boolean;
  /** Zweite (rote) Piste am unteren Lift? Ohne sie entspricht der Aufbau Referenz-Spielstand (je eine blaue Piste). */
  lowerRed?: boolean;
  arrivalsPerHour?: number;
  seed?: number;
}

/**
 * Aufbau: L1 Tal (0, 760) → T1 (0, 0), Höhe 0 → 180 m. L2 Talstation (40, −20) 45 m neben T1 → T2 (40, −800), 420 m.
 * Pisten an L1: P1 blau (Zickzack) und P1r rot (gerade) von T1 ins Tal. P2 von T2 zur Talstation von L2.
 */
function stackedGame(options: StackedOptions = {}): Game {
  const { upper = 'blue', linked = true, lowerRed = true, arrivalsPerHour = 900, seed = 11 } = options;
  const state = createInitialState(seed, { balance: 0, ticketPrice: 60 });
  state.lifts.push(chair('lift-1', { x: 0, z: 760 }, { x: 0, z: 0 }, true), chair('lift-2', { x: 40, z: -20 }, { x: 40, z: -800 }, false));
  // P1 beginnt rechts neben T1; ist P2 „verbunden“, endet sie 25 m daneben (Einmündung in P1), sonst links von L2.
  const p2End = linked ? { x: 70, z: -25 } : { x: -20, z: -40 };
  state.pistes.push(
    piste('P1', 'blue', zigzag({ x: 60, z: 0 }, { x: 60, z: 740 }, 120)),
    ...(lowerRed ? [piste('P1r', 'red', [{ x: -60, z: 30 }, { x: -60, z: 740 }])] : []),
    piste('P2', upper, upper === 'blue' ? zigzag({ x: 90, z: -800 }, p2End, 120) : [{ x: 90, z: -800 }, p2End]),
  );
  // P1r beginnt 66 m von T1 (im Radius), aber weit genug von P2, damit nur P1 die Einmündung bekommt.
  state.nextId = 10;
  const game = new Game(state, longTerrain());
  game.register(createSkiersModule());
  game.state.economy.arrivalsPerHour = arrivalsPerHour;
  return game;
}

interface StackedStats {
  hours: number;
  /** Entscheidungen an T1 (Ankunft oben an L1): Abfahrt oder Umstieg zu L2. */
  atT1: { descend: number; transfer: number };
  /** Entscheidungen an T2: nur P2 (zurück zu L2) oder über P2 weiter ins Tal (Kette). */
  atT2: { p2Only: number; toValley: number; other: number };
  /** Woher die Gäste in der Schlange von L2 kommen: Umstieg von L1 oder Ende von P2 (Schleife). */
  intoL2: { fromL1: number; fromP2: number };
  boards: Record<string, number>;
  /** Abfahrten je Piste (Ketten zählen für jede beteiligte Piste). */
  runs: Record<string, number>;
  /** Mittlere Zahl der Gäste je Piste (gleichzeitig, Stichprobe alle 30 s nach der ersten Stunde). */
  meanOnPiste: Record<string, number>;
  /** Mittlere Zahl der Gäste in der Schlange je Lift. */
  meanQueue: Record<string, number>;
  /** Gäste, die oberhalb von T1 (Bergstation L1) das Gebiet verlassen (zu Fuß vom Berg zum Parkplatz). */
  leftFromUpper: number;
  guestsEnd: number;
}

/** Ids im Aufbau: unterer Lift, oberer Lift, Pisten am unteren Lift, Piste am oberen Lift. */
interface StackedIds {
  l1: string;
  l2: string;
  lower: readonly string[];
  p2: string;
}

const NACHBAU: StackedIds = { l1: 'lift-1', l2: 'lift-2', lower: ['P1', 'P1r'], p2: 'P2' };
/** Simuliert `hours` Spielstunden ab Öffnung und zählt das Verhalten an T1 und T2. */
function measureStacked(game: Game, hours: number, ids: StackedIds = NACHBAU): StackedStats {
  const s = game.state;
  const stats: StackedStats = {
    hours,
    atT1: { descend: 0, transfer: 0 },
    atT2: { p2Only: 0, toValley: 0, other: 0 },
    intoL2: { fromL1: 0, fromP2: 0 },
    boards: {},
    runs: {},
    meanOnPiste: {},
    meanQueue: {},
    leftFromUpper: 0,
    guestsEnd: 0,
  };
  game.events.on('guestBoardedLift', (e) => {
    const id = baseLiftId(e.liftId);
    stats.boards[id] = (stats.boards[id] ?? 0) + 1;
  });
  game.events.on('guestFinishedRun', (e) => {
    stats.runs[e.pisteId] = (stats.runs[e.pisteId] ?? 0) + 1;
  });
  const l2Bottom = s.lifts.find((l) => l.id === ids.l2)?.bottom ?? { x: 0, z: 0 };
  const towardL2 = (a: GameState['guests'][number]['activity']): boolean =>
    (a.kind === 'queueing' && a.liftId === ids.l2) || (a.kind === 'walking' && a.target.x === l2Bottom.x && a.target.z === l2Bottom.z);
  const last = new Map<string, string>();
  const sums: Record<string, number> = {};
  const queueSums: Record<string, number> = {};
  let samples = 0;
  const steps = hours * 3600;
  for (let t = 0; t < steps; t++) {
    game.step(1);
    for (const g of s.guests) {
      const a = g.activity;
      const key = a.kind === 'riding' || a.kind === 'queueing' ? `${a.kind}:${a.liftId}` : a.kind === 'skiing' ? `skiing:${a.pisteId}` : towardL2(a) ? 'toL2' : a.kind;
      const before = last.get(g.id);
      if (before !== key) {
        if (before === `riding:${ids.l1}`) {
          if (a.kind === 'skiing') stats.atT1.descend++;
          else if (towardL2(a)) stats.atT1.transfer++;
        } else if (before === `riding:${ids.l2}`) {
          if (a.kind === 'skiing') {
            if (a.pisteId === ids.p2) stats.atT2.p2Only++;
            else if (a.pisteId.startsWith(`${ids.p2}>`)) stats.atT2.toValley++;
            else stats.atT2.other++;
          }
          if (a.kind === 'leaving') stats.leftFromUpper++;
        } else if (before === `skiing:${ids.p2}`) {
          if (towardL2(a)) stats.intoL2.fromP2++;
          if (a.kind === 'leaving') stats.leftFromUpper++;
        }
        if (before === `riding:${ids.l1}` && towardL2(a)) stats.intoL2.fromL1++;
        last.set(g.id, key);
      }
    }
    if (t >= 3600 && t % 30 === 0) {
      samples++;
      for (const g of s.guests) {
        const a = g.activity;
        if (a.kind === 'skiing') for (const id of a.pisteId.split('>')) sums[id] = (sums[id] ?? 0) + 1;
        if (a.kind === 'queueing') queueSums[baseLiftId(a.liftId)] = (queueSums[baseLiftId(a.liftId)] ?? 0) + 1;
      }
    }
  }
  for (const [id, sum] of Object.entries(sums)) stats.meanOnPiste[id] = Math.round((10 * sum) / Math.max(1, samples)) / 10;
  for (const [id, sum] of Object.entries(queueSums)) stats.meanQueue[id] = Math.round((10 * sum) / Math.max(1, samples)) / 10;
  stats.guestsEnd = s.guests.length;
  return stats;
}

/** Kennzahlen für die Prüfung: Anteil Abfahrt an T1, Verhältnis der Einstiege, Anteil der Abfahrten auf der unteren Strecke. */
function summary(stats: StackedStats, ids: StackedIds = NACHBAU): { descendShare: number; boardRatio: number; lowerShare: number } {
  const t1 = stats.atT1.descend + stats.atT1.transfer;
  const b1 = stats.boards[ids.l1] ?? 0;
  const b2 = stats.boards[ids.l2] ?? 0;
  const lower = ids.lower.reduce((sum, id) => sum + (stats.runs[id] ?? 0), 0);
  const upper = stats.runs[ids.p2] ?? 0;
  return { descendShare: stats.atT1.descend / Math.max(1, t1), boardRatio: Math.max(b1, b2) / Math.max(1, Math.min(b1, b2)), lowerShare: lower / Math.max(1, lower + upper) };
}

describe('Zwei Lifte übereinander', () => {
  it('das Netz kennt den Umstieg T1 → L2 und die Kette P2 → P1 ins Tal', () => {
    const game = stackedGame();
    const net = buildNetwork(game.state, game.terrain);
    const l1 = net.liftById.get('lift-1');
    const l2 = net.liftById.get('lift-2');
    expect(l1?.transfers.map((t) => t.to.lift.id)).toEqual(['lift-2']);
    expect(l1?.pistes.map((p) => p.piste.id).sort()).toEqual(['P1', 'P1r']);
    expect(l2?.pistes.map((p) => p.piste.id)).toContain('P2');
    expect(l2?.pistes.some((p) => p.pisteIds.join('>') === 'P2>P1')).toBe(true);
  });

  it('endet P2 an T1 ohne Einmündung, führt sie trotzdem weiter auf die Pisten ab T1 (Bergstation als Knoten)', () => {
    const game = stackedGame({ linked: false });
    const net = buildNetwork(game.state, game.terrain);
    const routes = net.liftById.get('lift-2')?.pistes.map((p) => p.pisteIds.join('>')) ?? [];
    // Vorher nur „P2“: Wer oben war, kam nie mehr ins Tal (Schleife L2 → P2 → L2).
    expect(routes).toContain('P2');
    expect(routes).toContain('P2>P1');
    expect(routes).toContain('P2>P1r');
  });

  it('wie im Referenz-Spielstand (je eine blaue Piste): an T1 fährt rund die Hälfte ab, der obere Lift zieht nicht alle', () => {
    const stats = measureStacked(stackedGame({ lowerRed: false, arrivalsPerHour: 150, seed: 5 }), 3);
    const { descendShare, lowerShare } = summary(stats);
    const b1 = stats.boards['lift-1'] ?? 0;
    const b2 = stats.boards['lift-2'] ?? 0;
    // Vorher (Umstieg fest mit Gewicht 3): 16 % Abfahrt an T1, Einstiege L2/L1 1,48, untere Piste 38 % der Abfahrten.
    // Nachher: 48 % Abfahrt, L2/L1 0,93, untere 51 %.
    expect(stats.atT1.transfer).toBeGreaterThan(100);
    expect(descendShare).toBeGreaterThan(0.4);
    expect(descendShare).toBeLessThan(0.7);
    expect(b2 / b1).toBeLessThan(1.1);
    expect(b2 / b1).toBeGreaterThan(0.6);
    expect(lowerShare).toBeGreaterThan(0.5);
  }, 60_000);

  it('mit zwei Pisten unten und viel Andrang zieht auch der untere Lift nicht alle (Schlange am Pistenende zählt)', () => {
    const stats = measureStacked(stackedGame({ arrivalsPerHour: 400, seed: 8 }), 3);
    const b1 = stats.boards['lift-1'] ?? 0;
    const b2 = stats.boards['lift-2'] ?? 0;
    // Nur mit dem Umstieg als Piste (ohne Wartezeit am Pistenende) 0,51 (L1 87 %, L2 45 %, Schlange L1 421, L2 0); mit ihr 0,78.
    expect(b2 / b1).toBeGreaterThan(0.6);
    expect(b2 / b1).toBeLessThan(1.1);
  }, 60_000);
});
