import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../core/events';
import { Game } from '../core/game';
import { CONNECTION_RADIUS } from '../core/connect';
import { createLiftUsage, type GameState, type Lift, type Piste } from '../core/state';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { analyzeConnections, connectionsOf } from './connections';
import { buildNetwork, destinationsFrom, preferredDifficulties } from './network';
import { baseLiftId, middleSectionId } from '../core/lift-ids';
import { createSkiersModule } from './index';
import { recordEvents } from '../testing/helpers';

const terrain = createFixtureTerrain();

function liftAt(id: string, bottom: [number, number], top: [number, number], name: string): Lift {
  return {
    id,
    name,
    type: 'chair4',
    bottom: { x: bottom[0], z: bottom[1] },
    top: { x: top[0], z: top[1] },
    capacityPerMinute: 20,
    speed: 5,
    builtAt: 0,
    feeder: false,
    usage: createLiftUsage(0),
  };
}

function piste(id: string, points: [number, number][], name: string): Piste {
  return { id, name, points: points.map(([x, z]) => ({ x, z })), difficulty: 'red', width: 30, builtAt: 0 , condition: 100};
}

/**
 * Fixture mit Lift 1 (Tal → 105 m) und einem zweiten Lift, dessen Talstation bei `secondBottom` liegt und der
 * höher hinaufführt (Bergstation bei z = -400, 180 m); an seiner Bergstation beginnt eine Piste ins Tal.
 */
function twoLifts(secondBottom: [number, number]): GameState {
  const state = createFixtureState();
  state.lifts.push(liftAt('lift-3', secondBottom, [30, -400], 'Sessellift 2'));
  state.pistes.push(piste('piste-4', [[30, -400], [30, 240]], 'Rot 2'));
  state.nextId = 5;
  return state;
}

function runWith(state: GameState, seconds: number): GameEvent[] {
  const game = new Game(state, terrain);
  game.register(createSkiersModule());
  state.economy.arrivalsPerHour = 300;
  const events = recordEvents(game);
  for (let i = 0; i < seconds; i++) game.step(1);
  return events;
}

const boardedLift = (events: GameEvent[], liftId: string): number =>
  events.filter((e) => e.type === 'guestBoardedLift' && e.liftId === liftId).length;

describe('Umstieg von Lift zu Lift', () => {
  it('Talstation nahe der Bergstation: Gäste dürfen hinüberwechseln', () => {
    // 50 m von der Bergstation (0, -150) entfernt, 9 m tiefer
    const net = buildNetwork(twoLifts([40, -120]), terrain);
    const first = net.liftById.get('lift-1');
    expect(first?.transfers.map((t) => t.to.lift.id)).toEqual(['lift-3']);
    expect(net.liftById.get('lift-3')?.transfers).toEqual([]);
  });

  it('weiter weg als der Verbindungsradius gibt es keinen Umstieg', () => {
    const net = buildNetwork(twoLifts([CONNECTION_RADIUS + 40, -150]), terrain);
    expect(net.liftById.get('lift-1')?.transfers).toEqual([]);
  });

  it('Umstieg genau am Rand des Verbindungsradius (80 m) gilt, 1 m weiter nicht', () => {
    // Talstation auf derselben Höhe wie die Bergstation (0, -150)
    const at = (x: number): string[] => buildNetwork(twoLifts([x, -150]), terrain).liftById.get('lift-1')?.transfers.map((t) => t.to.lift.id) ?? [];
    expect(at(CONNECTION_RADIUS)).toEqual(['lift-3']);
    expect(at(CONNECTION_RADIUS + 1)).toEqual([]);
  });

  it('Höhenregel des Fußwegs: 15 m höher auf 50 m (30 %) ist erlaubt, am doppelt so steilen Hang (30 m) nicht', () => {
    expect(buildNetwork(twoLifts([0, -200]), terrain).liftById.get('lift-1')?.transfers.map((t) => t.to.lift.id)).toEqual(['lift-3']);
    const steep = { ...terrain, heightAt: (x: number, z: number) => 2 * terrain.heightAt(x, z) };
    expect(buildNetwork(twoLifts([0, -200]), steep).liftById.get('lift-1')?.transfers).toEqual([]);
  });

  it('der zweite, höhere Lift wird tatsächlich benutzt', () => {
    const events = runWith(twoLifts([40, -120]), 4000);
    expect(boardedLift(events, 'lift-1')).toBeGreaterThan(20);
    expect(boardedLift(events, 'lift-3')).toBeGreaterThan(5);
    // und die Gäste fahren die Piste vom höheren Lift ab
    expect(events.some((e) => e.type === 'guestFinishedRun' && e.pisteId === 'piste-4')).toBe(true);
  });

  it('ohne Anbindung bleibt der zweite Lift unbenutzt', () => {
    const events = runWith(twoLifts([300, -100]), 4000);
    expect(boardedLift(events, 'lift-3')).toBe(0);
  });
});

describe('Verbindungsradius zwischen Lift und Piste', () => {
  it('Bergstation → Pistenanfang: innerhalb des Radius verbunden, genau am Rand auch, darüber nicht', () => {
    // links der Bergstation (0, -150), weit weg von „Rot 1“ (kein Abzweig); Ende im Tal
    const withStart = (x: number): GameState => {
      const state = createFixtureState();
      state.pistes.push(piste('piste-4', [[x, -150], [x, 240]], 'Rot 2'));
      return state;
    };
    const routes = (x: number): string[] => buildNetwork(withStart(x), terrain).liftById.get('lift-1')?.pistes.map((p) => p.piste.id).sort() ?? [];
    expect(routes(-40)).toEqual(['piste-2', 'piste-4']);
    expect(routes(-CONNECTION_RADIUS)).toEqual(['piste-2', 'piste-4']);
    expect(routes(-CONNECTION_RADIUS - 1)).toEqual(['piste-2']);
    expect(analyzeConnections(withStart(-CONNECTION_RADIUS), terrain).pistes).toEqual([]);
    expect(analyzeConnections(withStart(-CONNECTION_RADIUS - 1), terrain).pistes.map((p) => [p.piste.id, p.issue])).toEqual([['piste-4', 'start']]);
  });

  it('Pistenende → Talstation: innerhalb des Radius befahrbar und Gäste erreichen den Lift, darüber endet sie im Nichts', () => {
    // Links vom Fixture (weit weg von „Rot 1“, kein Abzweig): Die Piste endet im Hang (Höhe 24 m), nicht im Tal;
    // Talstation des zweiten Lifts bei (-300, -80).
    const withEnd = (x: number): GameState => {
      const state = createFixtureState();
      state.lifts.push(liftAt('lift-3', [-300, -80], [-300, -300], 'Sessellift 2'));
      state.pistes.push(piste('piste-4', [[-40, -150], [x, -80]], 'Rot 2'));
      return state;
    };
    const edge = -300 + CONNECTION_RADIUS;
    const inside = buildNetwork(withEnd(edge), terrain);
    expect(inside.liftById.get('lift-1')?.pistes.map((p) => p.piste.id).sort()).toEqual(['piste-2', 'piste-4']);
    expect(destinationsFrom(inside, terrain, { x: edge, z: -80 }).map((d) => d.info.lift.id)).toEqual(['lift-3']);
    expect(analyzeConnections(withEnd(edge), terrain).unreachableLifts).toEqual([]);
    const outside = buildNetwork(withEnd(edge + 1), terrain);
    expect(outside.liftById.get('lift-1')?.pistes.map((p) => p.piste.id)).toEqual(['piste-2']);
    expect(destinationsFrom(outside, terrain, { x: edge + 1, z: -80 })).toEqual([]);
    const report = analyzeConnections(withEnd(edge + 1), terrain);
    expect(report.pistes.map((p) => [p.piste.id, p.issue])).toEqual([['piste-4', 'end']]);
    expect(report.unreachableLifts.map((l) => l.id)).toEqual(['lift-3']);
  });
});

describe('Anbindung und „Verbunden mit“', () => {
  it('meldet lose Enden und nennt Verbindungen mit Namen', () => {
    const far = analyzeConnections(twoLifts([260, -100]), terrain);
    expect(far.unreachableLifts.map((l) => l.id)).toEqual(['lift-3']);
    expect(far.pistes).toEqual([]);
    // Talstation im Verbindungsradius der Bergstation (0, -150), 9 m tiefer: Umstieg
    const state = twoLifts([70, -120]);
    expect(analyzeConnections(state, terrain).unreachableLifts).toEqual([]);
    expect(connectionsOf(state, terrain, 'lift-1')).toContain('Sessellift 2');
    expect(connectionsOf(state, terrain, 'lift-3')).toContain('Sessellift 1');
    expect(connectionsOf(state, terrain, 'lift-3')).toContain('Rot 2');
    expect(connectionsOf(state, terrain, 'piste-4')).toContain('Sessellift 2');
  });

  it('Bergstation als Knoten (R5): Pisten, die an derselben Bergstation enden und beginnen, nennen sich in „Verbunden mit“', () => {
    const state = createFixtureState();
    state.pistes.length = 0;
    // „Rot 5“ endet 50 m über der Bergstation (0, -150), „Rot 6“ beginnt 30 m darunter (Abstand 80 m, kein Abzweig)
    state.pistes.push(piste('piste-5', [[0, -300], [0, -200]], 'Rot 5'));
    state.pistes.push(piste('piste-6', [[0, -120], [0, 240]], 'Rot 6'));
    state.nextId = 7;
    expect(connectionsOf(state, terrain, 'piste-5')).toContain('Rot 6');
    expect(connectionsOf(state, terrain, 'piste-6')).toContain('Rot 5');
    // gleiche Regel wie in den Verbindungslinien: ohne Knoten (Anfang weit weg von der Bergstation) keine Nennung
    state.pistes[1] = piste('piste-6', [[0, 100], [0, 240]], 'Rot 6');
    expect(connectionsOf(state, terrain, 'piste-5')).not.toContain('Rot 6');
    expect(connectionsOf(state, terrain, 'piste-6')).not.toContain('Rot 5');
  });

  it('Lift ohne Piste und ohne Umstieg an der Bergstation wird gemeldet', () => {
    const state = createFixtureState();
    state.pistes.length = 0;
    expect(analyzeConnections(state, terrain).noExitLifts.map((l) => l.id)).toEqual(['lift-1']);
  });
});

/**
 * Fixture-Lift als Gondel mit Mittelstation bei (0, 50): „Rot 3“ führt von der Bergstation zur Mittelstation,
 * „Rot 4“ von der Mittelstation ins Tal. Die Enden liegen bewusst etwas neben der Station (ohne Einrasten,
 * im Netz erlaubt bis zum Verbindungsradius).
 */
function gondolaWithMiddle(): GameState {
  const state = createFixtureState();
  const lift = state.lifts[0];
  if (!lift) throw new Error('Fixture ohne Lift');
  lift.type = 'gondola';
  lift.name = 'Gondel 1';
  lift.middle = { x: 0, z: 50 };
  state.pistes.push(piste('piste-3', [[0, -150], [-30, 50]], 'Rot 3'));
  state.pistes.push(piste('piste-4', [[-20, 50], [-60, 240]], 'Rot 4'));
  state.nextId = 5;
  return state;
}

describe('Mittelstation einer Gondel', () => {
  it('Pisten ab der Mittelstation gehören zur Gondel, ein Pistenende dort führt in den Abschnitt ab der Mitte', () => {
    const state = gondolaWithMiddle();
    const net = buildNetwork(state, terrain);
    const info = net.liftById.get('lift-1');
    expect(info?.middlePistes.map((p) => p.piste.id)).toEqual(['piste-4']);
    expect(info?.pistes.map((p) => p.piste.id)).toContain('piste-3');
    expect(info?.middleProgress).toBeGreaterThan(0);
    expect(info?.middleProgress).toBeLessThan(1);
    const section = net.liftById.get(middleSectionId('lift-1'));
    expect(section).toBe(info?.middleSection);
    expect(section?.baseId).toBe('lift-1');
    expect(section?.lift.bottom).toEqual({ x: 0, z: 50 });
    expect(section?.lift.feeder).toBe(false);
    expect(section?.pistes).toBe(info?.pistes);
    expect(net.lifts).toHaveLength(1);
    expect(net.boardable).toHaveLength(2);
    // Vom Ende von „Rot 3“ geht es zu Fuß in den Abschnitt ab der Mittelstation.
    expect(destinationsFrom(net, terrain, { x: -30, z: 50 }).map((d) => d.info)).toContain(section);
    expect(baseLiftId(middleSectionId('lift-1'))).toBe('lift-1');
    expect(baseLiftId('lift-1')).toBe('lift-1');
  });

  it('ohne Mittelstation bleibt alles beim Alten', () => {
    const net = buildNetwork(createFixtureState(), terrain);
    expect(net.middleSections).toEqual([]);
    expect(net.liftById.get('lift-1')?.middlePistes).toEqual([]);
    expect(net.liftById.get('lift-1')?.middleProgress).toBeNull();
  });

  it('keine Warnung „oben keinen Anschluss“ oder „endet im Nichts“ an der Mittelstation; „Verbunden mit“ nennt beide', () => {
    const state = gondolaWithMiddle();
    const report = analyzeConnections(state, terrain);
    expect(report.pistes).toEqual([]);
    expect(report.noExitLifts).toEqual([]);
    expect(connectionsOf(state, terrain, 'lift-1')).toEqual(expect.arrayContaining(['Rot 3', 'Rot 4']));
    expect(connectionsOf(state, terrain, 'piste-4')).toContain('Gondel 1');
    expect(connectionsOf(state, terrain, 'piste-3')).toContain('Gondel 1');
    // Ohne Mittelstation hängt „Rot 4“ oben in der Luft und „Rot 3“ endet im Nichts (je einzeln, sonst
    // gelten sie über einander als angebunden).
    const issuesWithout = (keep: string): [string, string][] => {
      const single = gondolaWithMiddle();
      single.pistes = single.pistes.filter((p) => p.id === 'piste-2' || p.id === keep);
      expect(analyzeConnections(single, terrain).pistes).toEqual([]);
      delete single.lifts[0]?.middle;
      return analyzeConnections(single, terrain).pistes.map((p) => [p.piste.id, p.issue]);
    };
    expect(issuesWithout('piste-3')).toEqual([['piste-3', 'end']]);
    expect(issuesWithout('piste-4')).toEqual([['piste-4', 'start']]);
  });

  it('Gäste steigen an der Mittelstation aus und wieder ein; gezählt wird bei der Gondel', () => {
    const state = gondolaWithMiddle();
    const game = new Game(state, terrain);
    game.register(createSkiersModule());
    state.economy.arrivalsPerHour = 600;
    const events = recordEvents(game);
    let alighted = false;
    let boardedMiddle = false;
    for (let i = 0; i < 4 * 3600 && !(alighted && boardedMiddle); i++) {
      game.step(1);
      for (const guest of state.guests) {
        const a = guest.activity;
        // „piste-4“ allein (ohne Kette davor) gibt es nur ab der Mittelstation.
        if (a.kind === 'skiing' && a.pisteId === 'piste-4') alighted = true;
        if (a.kind === 'riding' && a.liftId === middleSectionId('lift-1')) boardedMiddle = true;
      }
    }
    expect(alighted).toBe(true);
    expect(boardedMiddle).toBe(true);
    const boardedIds = new Set(events.flatMap((e) => (e.type === 'guestBoardedLift' ? [e.liftId] : [])));
    expect([...boardedIds]).toEqual(['lift-1']);
    // Abriss der Gondel: niemand hängt mehr an ihr, auch nicht an der Mittelstation.
    game.events.emit({ type: 'demolished', targetId: 'lift-1', kind: 'lift', refund: 0 });
    for (const guest of state.guests) {
      const a = guest.activity;
      if (a.kind === 'queueing' || a.kind === 'riding') expect(baseLiftId(a.liftId)).not.toBe('lift-1');
    }
  });
});

describe('Pistenwunsch nach Können', () => {
  it('nennt die bevorzugten Schwierigkeiten', () => {
    expect(preferredDifficulties('beginner')).toEqual(['blue']);
    expect(preferredDifficulties('intermediate')).toEqual(['red', 'blue']);
    expect(preferredDifficulties('expert')).toEqual(['black', 'red']);
  });
});
