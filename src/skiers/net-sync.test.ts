// Kommandos, die das Netz ändern, gleichen die Gäste sofort ab, nicht erst im nächsten
// Schritt. Wird direkt nach dem Kommando gespeichert (Pause, Tab-Wechsel, „Speichern und beenden“), läuft das geladene
// Spiel genauso weiter wie das ununterbrochene. Dazu: Netzschlüssel (Signatur und Hash) reagieren auf dieselben Eingaben.
import { describe, expect, it } from 'vitest';
import { OPEN_SECONDS } from '../core/day';
import type { Command } from '../core/commands';
import type { Game } from '../core/game';
import type { GameState, Lift, Piste } from '../core/state';
import { buildTestResort, TEST_SEED } from '../testing/test-resort';
import { generateTerrain } from '../terrain';
import { buildNetwork, networkHash, networkSignature } from './network';
import { newGame, roundTripState, runUntil } from '../testing/helpers';

/** Speichern und in ein neues Spiel mit denselben Modulen laden (ohne Schritt dazwischen). */
function saveAndLoad(game: Game): Game {
  return newGame(roundTripState(game.state, 'net'), generateTerrain(TEST_SEED));
}

const T0 = OPEN_SECONDS + 2 * 3600 + 7;

/** Piste mit den meisten Abfahrenden. */
function busiestPiste(game: Game): Piste {
  const count = new Map<string, number>();
  for (const guest of game.state.guests) {
    if (guest.activity.kind === 'skiing') count.set(guest.activity.pisteId, (count.get(guest.activity.pisteId) ?? 0) + 1);
  }
  const sorted = game.state.pistes.slice().sort((p, q) => (count.get(q.id) ?? 0) - (count.get(p.id) ?? 0));
  const piste = sorted[0];
  if (!piste) throw new Error('keine Piste');
  return piste;
}

/** Testresort bis T0, Kommando ausführen, sofort speichern/laden; danach 60 s und 1 h gleich dem ununterbrochenen Lauf. */
function expectSameAfterSave(pick: (game: Game) => Command, check?: (game: Game) => void): void {
  const { game } = buildTestResort({ maxHuts: 2 });
  runUntil(game, T0);
  const command = pick(game);
  const result = game.execute(command);
  expect(result.ok).toBe(true);
  check?.(game);
  const resumed = saveAndLoad(game);
  for (const at of [T0 + 60, T0 + 3600]) {
    runUntil(game, at);
    runUntil(resumed, at);
    expect(resumed.state.rngState).toBe(game.state.rngState);
    expect(JSON.stringify(resumed.state)).toBe(JSON.stringify(game.state));
  }
}

describe('Speichern direkt nach einem Kommando, das das Netz ändert', () => {
  it('editPiste, das die befahrene Strecke aus dem Netz nimmt', () => {
    let pisteId = '';
    expectSameAfterSave(
      (game) => {
        const piste = busiestPiste(game);
        pisteId = piste.id;
        for (const cut of [4, 3, 2]) {
          const points = piste.points.slice(0, piste.points.length - cut).map((p) => ({ ...p }));
          const command: Command = { type: 'editPiste', pisteId: piste.id, points, snap: false };
          if (points.length >= 2 && game.quote(command).ok) return command;
        }
        throw new Error('kein gültiges Kürzen gefunden');
      },
      (game) => {
        // Voraussetzung des Falls: die Strecke liegt nicht mehr im Netz.
        expect(buildNetwork(game.state, game.terrain).pisteById.has(pisteId)).toBe(false);
      },
    );
  }, 120_000);

  it('editPiste, das die befahrene Strecke verlängert (bleibt im Netz, Abfahrende neu geplant)', () => {
    let pisteId = '';
    expectSameAfterSave(
      (game) => {
        const piste = busiestPiste(game);
        pisteId = piste.id;
        const last = piste.points[piste.points.length - 1];
        if (!last) throw new Error('Piste ohne Punkte');
        for (const dz of [40, 60, 80, 30, 120]) {
          const command: Command = { type: 'editPiste', pisteId: piste.id, points: [...piste.points.map((p) => ({ ...p })), { x: last.x, z: last.z + dz }], snap: false };
          if (game.quote(command).ok) return command;
        }
        throw new Error('keine gültige Verlängerung gefunden');
      },
      (game) => {
        expect(buildNetwork(game.state, game.terrain).pisteById.has(pisteId)).toBe(true);
      },
    );
  }, 120_000);

  it('editPiste, das die befahrene Strecke um einen Punkt kürzt (Ende bleibt angebunden)', () => {
    let pisteId = '';
    expectSameAfterSave(
      (game) => {
        const piste = busiestPiste(game);
        pisteId = piste.id;
        const command: Command = { type: 'editPiste', pisteId: piste.id, points: piste.points.slice(0, -1).map((p) => ({ ...p })), snap: false };
        if (piste.points.length < 3 || !game.quote(command).ok) throw new Error('Kürzen um einen Punkt nicht möglich');
        return command;
      },
      (game) => {
        expect(buildNetwork(game.state, game.terrain).pisteById.has(pisteId)).toBe(true);
        // Wer hinter dem neuen Ende war, steht am Ende (Fortschritt 1); keine ungültigen Zahlen.
        for (const guest of game.state.guests) {
          const a = guest.activity;
          expect(Number.isFinite(guest.position.x) && Number.isFinite(guest.position.z) && Number.isFinite(guest.wake ?? 0)).toBe(true);
          if (a.kind === 'skiing') {
            expect(Number.isFinite(a.progress)).toBe(true);
            expect(Number.isFinite(a.until ?? 0)).toBe(true);
          }
        }
      },
    );
  }, 120_000);

  it('upgradeLift chair4 → chair6', () => {
    expectSameAfterSave((game) => {
      const lift = game.state.lifts.find((l) => l.type === 'chair4');
      if (!lift) throw new Error('kein 4er-Sessel');
      return { type: 'upgradeLift', liftId: lift.id, toType: 'chair6' };
    });
  }, 120_000);

  it('upgradeLift chair6 → chair8', () => {
    expectSameAfterSave((game) => {
      const lift = game.state.lifts.find((l) => l.type === 'chair6');
      if (!lift) throw new Error('kein 6er-Sessel');
      return { type: 'upgradeLift', liftId: lift.id, toType: 'chair8' };
    });
  }, 120_000);

  it('Terraforming an einer befahrenen Piste', () => {
    expectSameAfterSave((game) => {
      const piste = busiestPiste(game);
      const reasons = new Set<string>();
      for (const point of piste.points.slice(1, -1)) {
        for (const mode of ['raise', 'lower'] as const) {
          for (const radius of [40, 25, 15]) {
            const command: Command = { type: 'terraform', mode, points: [{ x: point.x, z: point.z }], radius };
            const quote = game.quote(command);
            if (quote.ok) return command;
            reasons.add(quote.reason ?? '?');
          }
        }
      }
      throw new Error(`kein gültiges Terraforming gefunden: ${[...reasons].join(' / ')}`);
    });
  }, 120_000);
});

describe('Netzschlüssel: Signatur und Hash berücksichtigen dieselben Eingaben', () => {
  function baseState(): Pick<GameState, 'lifts' | 'pistes'> {
    const lift = (id: string, type: Lift['type'], x: number): Lift =>
      ({
        id,
        name: id,
        type,
        bottom: { x, z: 900 },
        top: { x, z: 200 },
        capacityPerMinute: 30,
        speed: 5,
        feeder: true,
      }) as Lift;
    const gondola = { ...lift('lift-3', 'gondola', 300), middle: { x: 300, z: 550 } } as Lift;
    const piste = {
      id: 'piste-1',
      name: 'Blau 1',
      difficulty: 'blue',
      width: 30,
      points: [
        { x: 20, z: 200 },
        { x: 40, z: 550 },
        { x: 20, z: 900 },
      ],
    } as Piste;
    return { lifts: [lift('lift-1', 'chair4', 0), lift('lift-2', 'chair6', -300), gondola], pistes: [piste] };
  }

  type Mutation = (s: { lifts: Lift[]; pistes: Piste[] }) => void;
  const MUTATIONS: ReadonlyArray<[string, Mutation]> = [
    ['Lifttyp', (s) => (s.lifts[0]!.type = 'chair6')],
    ['Talstation', (s) => (s.lifts[0]!.bottom = { x: 5, z: 900 })],
    ['Bergstation', (s) => (s.lifts[0]!.top = { x: 0, z: 210 })],
    ['Mittelstation', (s) => (s.lifts[2]!.middle = { x: 300, z: 600 })],
    ['Mittelstation entfernt', (s) => delete s.lifts[2]!.middle],
    ['Talfahrt gesperrt', (s) => (s.lifts[2]!.descentAllowed = false)],
    ['Lift-Id', (s) => (s.lifts[1]!.id = 'lift-9')],
    ['Lift entfernt', (s) => s.lifts.pop()],
    ['Pistenpunkt', (s) => (s.pistes[0]!.points = s.pistes[0]!.points.map((p, i) => (i === 1 ? { x: p.x + 5, z: p.z } : p)))],
    ['Pistenpunkt angehängt', (s) => (s.pistes[0]!.points = [...s.pistes[0]!.points, { x: 20, z: 950 }])],
    ['Pistenbreite', (s) => (s.pistes[0]!.width = 40)],
    ['Pisten-Id', (s) => (s.pistes[0]!.id = 'piste-2')],
  ];

  const clone = (s: Pick<GameState, 'lifts' | 'pistes'>): { lifts: Lift[]; pistes: Piste[] } => structuredClone({ lifts: [...s.lifts], pistes: [...s.pistes] });

  it.each(MUTATIONS)('%s ändert Signatur und Hash', (_name, mutate) => {
    const before = clone(baseState());
    const after = clone(before);
    mutate(after);
    expect(networkSignature(after)).not.toBe(networkSignature(before));
    expect(networkHash(after)).not.toEqual(networkHash(before));
  });

  it('gleiche Eingaben ergeben gleiche Signatur und gleichen Hash; die Geländerevision geht in beide ein', () => {
    const a = clone(baseState());
    const b = clone(baseState());
    expect(networkSignature(a)).toBe(networkSignature(b));
    expect(networkHash(a)).toEqual(networkHash(b));
    expect(networkSignature(a, undefined, 1)).not.toBe(networkSignature(a, undefined, 0));
    expect(networkHash(a, 1)).not.toEqual(networkHash(a, 0));
  });
});
