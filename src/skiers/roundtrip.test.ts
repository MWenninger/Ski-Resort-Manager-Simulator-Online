// A-Rest: Speichern und Laden im aktuellen Format mitten in einem mehrtägigen Spiel auf dem Berg.
// Ein Resort mit Liften (Stützen, 6er/8er, Gondel mit Mittelstation, Schlepplift), Pisten, Hütten, Parkplatz und Kredit;
// Gäste bleiben über Nacht. Gespeichert, geladen und weitergespielt muss dasselbe herauskommen wie ohne Unterbrechung.
import { describe, expect, it } from 'vitest';
import { DAY_SECONDS, OPEN_SECONDS, secondsOfDay } from '../core/day';
import type { Game } from '../core/game';
import { buildTestGarage, buildTestResort, TEST_SEED } from '../testing/test-resort';
import { generateTerrain } from '../terrain';
import { expectResumeEqual, newGame } from '../testing/helpers';

/** Testresort mit fünf Liften, Kredit, Garage mit Raupen und eigenem Ticketpreis; zweimal gebaut ergibt es denselben Zustand. */
function buildResort(): Game {
  const r = buildTestResort({ parkingUpgrades: 0, maxLifts: 5 });
  expect(r.built.lifts).toBeGreaterThanOrEqual(5);
  expect(r.built.pistes).toBeGreaterThanOrEqual(6);
  expect(r.built.huts).toBeGreaterThanOrEqual(1);
  expect(r.game.execute({ type: 'borrow', amount: 1_000_000 }).ok).toBe(true);
  // Garage mit Raupen, damit auch die Nachtarbeit im Rundlauf steckt
  buildTestGarage(r.game, 2);
  expect(r.game.execute({ type: 'setTicketPrice', price: 25 }).ok).toBe(true);
  return r.game;
}

describe('A-Rest: Rundlauf Speichern/Laden auf dem Berg', () => {
  it('Spiel über mehrere Tage mit Gästen über Nacht, nach Speichern und Laden mitten im Lauf, gleicht dem ununterbrochenen', () => {
    const { uninterrupted, resumed } = expectResumeEqual({
      build: buildResort,
      resume: (state) => newGame(state, generateTerrain(TEST_SEED)),
      // Am zweiten Tag mitten am Nachmittag speichern (Gäste vom ersten Tag sind über Nacht geblieben), nicht auf runder Sekunde.
      saveAt: DAY_SECONDS + OPEN_SECONDS + 3 * 3600 + 13,
      // Weiter über Betriebsschluss, Nacht und den dritten Skitag.
      endAt: 2 * DAY_SECONDS + OPEN_SECONDS + 3600,
      beforeSave: (interrupted) => {
        const types = new Set(interrupted.state.lifts.map((l) => l.type));
        for (const t of ['chair6', 'chair8', 'gondola', 'drag']) expect(types.has(t as never)).toBe(true);
        // Gäste am Ende des ersten Tages: der Nachtsprung (16:30 → 8:30) lässt sie im Gebiet.
        expect(interrupted.state.guests.length).toBeGreaterThan(0);
        expect(interrupted.state.economy.dayHistory.length).toBeGreaterThanOrEqual(1);
      },
    });

    expect(resumed.state.economy.loan).toBe(uninterrupted.state.economy.loan);
    expect(resumed.state.economy.dayHistory.length).toBeGreaterThanOrEqual(2);
    expect(resumed.state.season.totals.guests).toBe(uninterrupted.state.season.totals.guests);
    expect(resumed.state.garages).toEqual(uninterrupted.state.garages);
    expect(resumed.state.garages[0]?.cats).toBe(2);
    expect(resumed.state.pistes.map((p) => p.condition)).toEqual(uninterrupted.state.pistes.map((p) => p.condition));
    expect(secondsOfDay(resumed.state.time)).toBeGreaterThan(OPEN_SECONDS);
  }, 120_000);
});
