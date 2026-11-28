import { describe, expect, it } from 'vitest';
import type { Command } from '../core/commands';
import type { Game } from '../core/game';
import { loadGame, saveGame } from '../core/save';
import { villageZone } from '../core/hotel';
import { startGame } from '../app/sim-setup';
import { buildTestResort } from '../testing/test-resort';
import { createMemoryStore, recordEvents, runSeconds, stepUntil } from '../testing/helpers';
import { UNDO_TOO_LATE_REASON, UNDO_WINDOW_SECONDS, NOTHING_TO_UNDO_REASON } from './undo';

const UNDO: Command = { type: 'undoLastBuild' };

/** Ein Resort mit einem Lift und Pisten; die Hütte, Garage und das Hotel baut jeder Test selbst. */
function baseGame(): Game {
  return buildTestResort({ maxLifts: 1, maxHuts: 0, parkingUpgrades: 2 }).game;
}

function hotelCommand(game: Game): Command {
  const parking = game.state.parking;
  if (!parking) throw new Error('Parkplatz fehlt');
  const zone = villageZone(parking.position);
  for (let x = zone.x0 + 60; x < zone.x1; x += 40) {
    for (let z = zone.z0 + 60; z < zone.z1; z += 40) {
      const command: Command = { type: 'buildHotel', position: { x, z } };
      if (game.quote(command).ok) return command;
    }
  }
  throw new Error('keine Stelle für das Hotel');
}

function hutCommand(game: Game): Command {
  for (const piste of game.state.pistes) {
    const p = piste.points[Math.floor(piste.points.length / 2)];
    if (!p) continue;
    for (const dx of [40, -40, 55, -55]) {
      const command: Command = { type: 'buildHut', position: { x: p.x + dx, z: p.z } };
      if (game.quote(command).ok) return command;
    }
  }
  throw new Error('keine Stelle für die Hütte');
}

function garageCommand(game: Game): Command {
  const parking = game.state.parking;
  if (!parking) throw new Error('Parkplatz fehlt');
  for (let r = 150; r <= 1400; r += 50) {
    for (let a = 0; a < 24; a++) {
      const command: Command = { type: 'buildGarage', position: { x: parking.position.x + Math.cos((a * Math.PI) / 12) * r, z: parking.position.z + Math.sin((a * Math.PI) / 12) * r } };
      if (game.quote(command).ok) return command;
    }
  }
  throw new Error('keine Stelle für die Garage');
}

function liftCommand(): Command {
  return { type: 'buildLift', liftType: 'chair6', bottom: { x: -250, z: 1050 }, top: { x: -250, z: 200 } };
}

function pisteCommand(game: Game): Command {
  const lift = game.state.lifts[0];
  if (!lift) throw new Error('Lift fehlt');
  for (const offset of [200, -200, 260, -260, 320, -320]) {
    for (let sway = 0; sway < 3; sway++) {
      const points = [0, 1, 2, 3, 4].map((i) => ({ x: lift.top.x + offset + sway * 10 * Math.sin(i), z: lift.top.z + i * 150 }));
      const command: Command = { type: 'buildPiste', points };
      if (game.quote(command).ok) return command;
    }
  }
  throw new Error('keine Stelle für die Piste');
}

const COUNTS: Record<string, (game: Game) => number> = {
  buildLift: (g) => g.state.lifts.length,
  buildPiste: (g) => g.state.pistes.length,
  buildHut: (g) => g.state.huts.length,
  buildGarage: (g) => g.state.garages.length,
  buildHotel: (g) => g.state.hotels.length,
};

const CASES: ReadonlyArray<{ name: string; make: (game: Game) => Command }> = [
  { name: 'Lift', make: () => liftCommand() },
  { name: 'Piste', make: pisteCommand },
  { name: 'Hütte', make: hutCommand },
  { name: 'Garage', make: garageCommand },
  { name: 'Hotel', make: hotelCommand },
];

describe('Rückgängig: jede Bauart', () => {
  for (const { name, make } of CASES) {
    it(`${name}: Objekt weg, Geld exakt wie vorher, nur einmal`, () => {
      const game = baseGame();
      const command = make(game);
      const count = COUNTS[command.type];
      if (!count) throw new Error('Bauart unbekannt');
      const countBefore = count(game);
      const balanceBefore = game.state.economy.balance;
      const events = recordEvents(game);
      expect(game.execute(command).ok).toBe(true);
      const paid = balanceBefore - game.state.economy.balance;
      expect(paid).toBeGreaterThan(0);
      expect(count(game)).toBe(countBefore + 1);

      // Die Prüfung nennt die Erstattung (negativ wie beim Abriss).
      expect(game.quote(UNDO)).toEqual({ ok: true, cost: -paid });
      expect(game.execute(UNDO).ok).toBe(true);
      expect(count(game)).toBe(countBefore);
      expect(game.state.economy.balance).toBe(balanceBefore);
      expect(events.filter((e) => e.type === 'buildUndone')).toHaveLength(1);

      // Doppelt geht nicht: kein zweites Geld.
      const again = game.execute(UNDO);
      expect(again).toEqual({ ok: false, reason: NOTHING_TO_UNDO_REASON });
      expect(game.state.economy.balance).toBe(balanceBefore);
    });
  }

  it('Namen werden nicht neu vergeben', () => {
    const game = baseGame();
    const first = game.execute(liftCommand());
    expect(first.ok).toBe(true);
    const name = game.state.lifts.at(-1)?.name;
    game.execute(UNDO);
    game.execute(liftCommand());
    expect(game.state.lifts.at(-1)?.name).not.toBe(name);
  });
});

describe('Rückgängig: wann es gilt', () => {
  it('ohne vorherigen Bau: abgelehnt', () => {
    const game = baseGame();
    // buildTestResort baut Hütten usw. (Pisten als letztes Kommando): erst nach einer neutralen Aktion prüfen, dann ein Bau
    game.execute({ type: 'setSpeed', speed: 1 });
    expect(game.execute({ type: 'upgradeParking' }).ok).toBe(true);
    expect(game.quote(UNDO)).toMatchObject({ ok: false, reason: NOTHING_TO_UNDO_REASON });
  });

  it('jede spätere zustandsändernde Aktion macht es ungültig, die neutralen nicht', () => {
    const game = baseGame();
    const command = hutCommand(game);
    game.execute(command);
    const hutId = game.state.huts[0]?.id ?? '';
    expect(game.execute({ type: 'setSpeed', speed: 3 }).ok).toBe(true);
    expect(game.execute({ type: 'setTicketPrice', price: 55 }).ok).toBe(true);
    expect(game.execute({ type: 'renameObject', id: hutId, name: 'Sonnenhütte' }).ok).toBe(true);
    expect(game.quote(UNDO).ok).toBe(true);
    // Ein anderer Befehl (Kredit) dazwischen: ungültig
    expect(game.execute({ type: 'borrow', amount: 100_000 }).ok).toBe(true);
    expect(game.quote(UNDO)).toMatchObject({ ok: false, reason: NOTHING_TO_UNDO_REASON });
  });

  it('ein zweiter Bau ersetzt den ersten: nur der letzte lässt sich zurücknehmen', () => {
    const game = baseGame();
    game.execute(hutCommand(game));
    game.execute(garageCommand(game));
    expect(game.execute(UNDO).ok).toBe(true);
    expect(game.state.garages).toHaveLength(0);
    expect(game.state.huts).toHaveLength(1);
  });

  it('ein abgelehnter Bau macht es nicht ungültig', () => {
    const game = baseGame();
    game.execute(hutCommand(game));
    expect(game.execute({ type: 'buildHut', position: { x: 1e9, z: 1e9 } }).ok).toBe(false);
    expect(game.quote(UNDO).ok).toBe(true);
  });

  it('nach Ablauf des Fensters: zu spät (Spielzeit aus dem Zustand)', () => {
    const game = baseGame();
    game.execute(hutCommand(game));
    game.state.speed = 1;
    runSeconds(game, UNDO_WINDOW_SECONDS - 60);
    expect(game.quote(UNDO).ok).toBe(true);
    runSeconds(game, 120);
    expect(game.quote(UNDO)).toMatchObject({ ok: false, reason: UNDO_TOO_LATE_REASON });
    expect(game.execute(UNDO).ok).toBe(false);
    expect(game.state.huts).toHaveLength(1);
  });

  it('nach dem Laden eines Spielstands gibt es kein Rückgängig; der Spielstand bleibt gleich', () => {
    const game = baseGame();
    game.execute(hutCommand(game));
    const store = createMemoryStore();
    expect(saveGame(store, 'u', 'u', 'Test', game.state, 0).ok).toBe(true);
    const loaded = loadGame(store, 'u');
    if (!loaded.ok) throw new Error(loaded.reason);
    const resumed = startGame(loaded.state, { hotels: false }).game;
    expect(resumed.quote(UNDO)).toMatchObject({ ok: false, reason: NOTHING_TO_UNDO_REASON });
  });
});

describe('Rückgängig mit Gästen im Gebiet', () => {
  it('Lift mit Gästen: Simulation läuft sauber weiter, Geld wie vorher', () => {
    const game = baseGame();
    game.state.speed = 1;
    game.execute({ type: 'setSpeed', speed: 1 });
    // Lift und Gäste einrichten; erst wenn Gäste am Lift sind, den neuesten Lift bauen und zurücknehmen.
    stepUntil(game, () => game.state.guests.length > 20 && game.state.time > 9 * 3600, 20_000);
    const lifts = game.state.lifts.length;
    const second = game.execute({ type: 'buildLift', liftType: 'chair8', bottom: { x: 0, z: 1050 }, top: { x: 0, z: 150 } });
    if (!second.ok) throw new Error(`Lift nicht baubar: ${second.reason}`);
    runSeconds(game, 600);
    const before = game.state.economy.balance;
    const built = game.execute(liftCommand());
    // Der Lift kann nach dem Fenster nicht mehr dran sein; hier gleich zurück.
    let removedId = '';
    if (built.ok) {
      removedId = built.id ?? '';
      const paid = before - game.state.economy.balance;
      expect(game.execute(UNDO).ok).toBe(true);
      expect(game.state.economy.balance).toBe(before);
      expect(paid).toBeGreaterThan(0);
    }
    expect(() => runSeconds(game, 300)).not.toThrow();
    expect(game.state.lifts.length).toBeGreaterThanOrEqual(lifts + 1);
    // Kein Gast hängt mehr am entfernten Lift.
    expect(removedId).not.toBe('');
    expect(JSON.stringify(game.state.guests)).not.toContain(`"${removedId}"`);
  });
});
