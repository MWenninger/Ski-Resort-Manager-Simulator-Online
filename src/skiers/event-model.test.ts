// Härtetests der ereignisbasierten Gäste-Simulation auf dem Testresort (Gondel mit Mittelstation, Hütten, Ketten):
// Speichern/Laden mitten im Lauf und über den Nachtsprung bitgleich, Abriss mitten im Betrieb.
import { describe, expect, it } from 'vitest';
import { buildTestResort } from '../testing/test-resort';
import { OPEN_SECONDS, DAY_SECONDS } from '../core/day';
import { baseLiftId } from '../core/lift-ids';
import type { GameState } from '../core/state';
import { generateTerrain } from '../terrain';
import { TEST_SEED } from '../testing/test-resort';
import { expectResumeEqual, newGame, runUntil } from '../testing/helpers';

describe('Abriss mitten im Betrieb', () => {
  it('Gäste von abgerissenem Lift, Piste und Hütte entscheiden neu; niemand bleibt hängen, der Betrieb läuft weiter', () => {
    const { game } = buildTestResort({ parkingUpgrades: 4 });
    const s = game.state;
    game.execute({ type: 'setSpeed', speed: 1 });
    while (s.time % DAY_SECONDS < OPEN_SECONDS) game.step(1);
    for (let i = 0; i < 4 * 3600; i++) game.step(1);
    const gondola = s.lifts.find((l) => l.type === 'gondola');
    const piste = s.pistes[2];
    const hut = s.huts[0];
    if (!gondola || !piste || !hut) throw new Error('Testresort ohne Gondel, dritte Piste oder Hütte');
    // Vorher: An der Gondel sind tatsächlich Gäste (sonst prüft der Abriss nichts).
    const inHut = (g: GameState['guests'][number]): boolean => g.activity.kind === 'eating' && g.activity.hutId === hut.id;
    const onPiste = (g: GameState['guests'][number]): boolean => g.activity.kind === 'skiing' && g.activity.pisteId.split('>').includes(piste.id);
    const onGondola = (g: GameState['guests'][number]): boolean =>
      (g.activity.kind === 'riding' || g.activity.kind === 'queueing') && baseLiftId(g.activity.liftId) === gondola.id;
    expect(s.guests.filter(onGondola).length, 'Gäste an der Gondel vor dem Abriss').toBeGreaterThan(0);
    const guestsBefore = s.guests.length;
    expect(guestsBefore).toBeGreaterThan(0);
    expect(game.execute({ type: 'demolish', targetId: gondola.id }).ok).toBe(true);
    expect(game.execute({ type: 'demolish', targetId: piste.id }).ok).toBe(true);
    expect(game.execute({ type: 'demolish', targetId: hut.id }).ok).toBe(true);
    let activeAfter = 0;
    for (let i = 0; i < 3 * 3600; i++) {
      game.step(1);
      if (i % 600 !== 0) continue;
      const lifts = new Set(s.lifts.map((l) => l.id));
      for (const g of s.guests) {
        const a = g.activity;
        if ((a.kind === 'riding' || a.kind === 'queueing') && !lifts.has(baseLiftId(a.liftId))) {
          throw new Error(`Gast ${g.id} hängt am abgerissenen Lift ${a.liftId}`);
        }
        if (onPiste(g)) throw new Error(`Gast ${g.id} fährt auf der abgerissenen Piste ${piste.id}`);
        if (inHut(g)) throw new Error(`Gast ${g.id} isst in der abgerissenen Hütte ${hut.id}`);
        if (g.wake === undefined || !Number.isFinite(g.wake)) throw new Error(`Gast ${g.id} hat keine Weckzeit`);
        if (!Number.isFinite(g.position.x + g.position.y + g.position.z)) throw new Error(`Gast ${g.id} hat keine endliche Position`);
        if (a.kind === 'skiing' || a.kind === 'riding') activeAfter++;
      }
    }
    // Die Gäste entscheiden neu: Der Betrieb auf den übrigen Anlagen läuft weiter (es fahren und liften weiter Gäste).
    expect(activeAfter, 'Gäste auf Piste oder im Lift nach dem Abriss').toBeGreaterThan(0);
    expect(s.guests.length).toBeGreaterThan(0);
  }, 300_000);
});

describe('Speichern und Laden im großen Resort', () => {
  for (const offset of [5 * 3600 + 333]) {
    it(`gleicht dem ununterbrochenen Lauf (Speichern ${offset} s nach Öffnung, über die Nacht, Gondel, Hütten, Pisten-Ketten)`, () => {
      expectResumeEqual({
        build: () => {
          const { game } = buildTestResort({ parkingUpgrades: 4 });
          game.execute({ type: 'setSpeed', speed: 1 });
          runUntil(game, OPEN_SECONDS);
          return game;
        },
        resume: (state) => newGame(state, generateTerrain(TEST_SEED)),
        saveAt: OPEN_SECONDS + offset,
        endAt: DAY_SECONDS + OPEN_SECONDS + 5400,
        // das unterbrochene Spiel läuft selbst weiter (kein zweites Vergleichsspiel: der Aufbau ist teuer), Zwischenvergleiche alle 977 s
        independentReference: false,
        compareEvery: 977,
        beforeSave: (game) => {
          const kinds = new Set(game.state.guests.map((g) => g.activity.kind));
          expect(kinds.has('riding') && kinds.has('skiing')).toBe(true);
        },
      });
    }, 300_000);
  }
});
