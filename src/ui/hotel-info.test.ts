// Hotel im Info-Fenster, Werkzeug und Auswahl.
import { describe, expect, it } from 'vitest';
import { ToolController, type ToolHost } from '../camera/tool-machine';
import { findDemolishTarget } from '../camera/picking';
import type { Command, CommandResult, Quote } from '../core/commands';
import { HOTEL_MAX_BEDS, HOTEL_MAX_UPGRADES } from '../core/hotel';
import { createParking } from '../core/parking';
import type { Hotel } from '../core/state';
import { createFixtureGame, createFixtureState } from '../core/testing/fixture';
import { hotelInfoRows } from './info-panel';
import { categoryOfTool, TOOLBAR_TOOLS } from './index';
import { TOOL_HINTS } from './intro-steps';
import { computeWarnings } from './warnings';

const hotel: Hotel = { id: 'hotel-3', name: 'Hotel 1', position: { x: -100, z: 300 }, beds: HOTEL_MAX_BEDS, builtAt: 0 };

describe('Hotel im Info-Fenster', () => {
  it('zeigt Belegung, Stufe, Übernachtungspreis, Betrieb und das ganze Dorf', () => {
    const rows = hotelInfoRows(hotel, 120, 250, 2 * HOTEL_MAX_BEDS);
    expect(rows.map((r) => r.label)).toEqual(['Belegung', 'Ausbaustufe', 'Übernachtung', 'Betrieb', 'Dorf gesamt']);
    expect(rows[0]?.value).toBe(`120 / ${HOTEL_MAX_BEDS} Betten`);
    expect(rows[1]?.value).toMatch(new RegExp(`^${HOTEL_MAX_UPGRADES} von ${HOTEL_MAX_UPGRADES} \\(6 Stockwerke`));
    expect(rows[2]?.value).toMatch(/80/);
    // 60 € + 300 Betten × 0,50 €
    expect(rows[3]?.value).toMatch(/210/);
    expect(rows[4]?.value).toBe(`250 / ${2 * HOTEL_MAX_BEDS} Betten`);
  });

  it('belegt nie mehr als die Betten (Gäste eines abgerissenen Nachbarn zählen nicht)', () => {
    expect(hotelInfoRows(hotel, 999, HOTEL_MAX_BEDS, HOTEL_MAX_BEDS)[0]?.value).toBe(`${HOTEL_MAX_BEDS} / ${HOTEL_MAX_BEDS} Betten`);
  });
});

describe('Hotel-Werkzeug im Bau-Menü', () => {
  it('steht in der Gruppe Gebäude, nicht in der unteren Leiste', () => {
    expect(categoryOfTool('hotel')).toBe(categoryOfTool('hut'));
    expect(TOOLBAR_TOOLS).not.toContain('hotel');
    expect(TOOL_HINTS.hotel).toMatch(/Dorfzone/);
  });

  function host(quote: Quote): ToolHost & { executed: Command[] } {
    const executed: Command[] = [];
    return {
      state: { ...createFixtureState(), hotels: [] },
      executed,
      quote: () => quote,
      execute(command): CommandResult {
        executed.push(command);
        return { ok: true, id: 'hotel-9' };
      },
    };
  }

  it('Klick baut ein Hotel mit der Drehung; die Vorschau nennt Kosten bzw. den Grund', () => {
    const h = host({ ok: true, cost: 120_000 });
    const tools = new ToolController(h);
    tools.setTool('hotel');
    tools.rotateBuilding(Math.PI / 2);
    tools.hover({ x: -100, z: 300 });
    const preview = tools.preview();
    expect(preview.status).toBe('valid');
    expect(preview.text).toMatch(/Hotel · .*120\.000/);
    expect(tools.click({ x: -100, z: 300 }).kind).toBe('built');
    expect(h.executed).toEqual([{ type: 'buildHotel', position: { x: -100, z: 300 }, rotation: Math.PI / 2 }]);
    const refused = new ToolController(host({ ok: false, cost: 0, reason: 'Hotels stehen nur in der markierten Dorfzone neben dem Parkplatz' }));
    refused.setTool('hotel');
    refused.hover({ x: 300, z: 300 });
    expect(refused.preview().status).toBe('invalid');
    expect(refused.preview().text).toMatch(/Dorfzone/);
  });
});

describe('Hotel wählen und Warnung', () => {
  it('Start-Hotels sind nur mit dem Info-Werkzeug wählbar, gebaute auch zum Abreißen', () => {
    const game = createFixtureGame();
    game.state.hotels.push({ ...hotel, id: 'hotel-1', starter: true }, { ...hotel, id: 'hotel-2', position: { x: -300, z: 300 } });
    expect(findDemolishTarget(game.state, { x: -100, z: 305 })).toBeNull();
    expect(findDemolishTarget(game.state, { x: -100, z: 305 }, undefined, true)?.kind).toBe('hotel');
    expect(findDemolishTarget(game.state, { x: -295, z: 305 })?.id).toBe('hotel-2');
    // am Rand des 36-m-Grundrisses wird noch getroffen
    expect(findDemolishTarget(game.state, { x: -300 + 25, z: 300 })?.id).toBe('hotel-2');
  });

  it('„Betten voll“ erscheint, wenn alle Betten belegt sind', () => {
    const game = createFixtureGame();
    game.state.parking = createParking({ x: 400, z: 300 });
    game.state.hotels.push({ ...hotel, beds: 2 });
    const guest = (id: string) => ({ id, skill: 'beginner' as const, activity: { kind: 'queueing' as const, liftId: 'lift-1', since: 0 }, position: { x: 0, y: 0, z: 250 }, arrivedAt: 0, departAt: 1e9, runs: 0, hotelId: 'hotel-3' });
    game.state.guests.push(guest('g1'));
    expect(computeWarnings(game.state, []).some((w) => w.text.startsWith('Betten voll'))).toBe(false);
    game.state.guests.push(guest('g2'));
    expect(computeWarnings(game.state, []).some((w) => w.text.startsWith('Betten voll'))).toBe(true);
    // Hotelgäste füllen den Parkplatz nicht
    expect(computeWarnings(game.state, []).some((w) => w.text.startsWith('Parkplatz voll'))).toBe(false);
  });
});
