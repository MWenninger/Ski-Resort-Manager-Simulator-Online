// Bauwerkzeug Garage, Auswahl und Abriss, Info-Fenster-Daten, Taste G.
import { describe, expect, it } from 'vitest';
import { findDemolishTarget } from '../camera/picking';
import { cancelOrToolOff, keyAction } from '../camera/keys';
import { ToolController } from '../camera/tool-machine';
import { CAT_METERS_PER_NIGHT, GARAGE_CAPACITY } from '../core/garage';
import type { Vec2 } from '../core/state';
import { buildTestGarage, buildTestResort, createSharedTestGame } from '../testing/test-resort';
import { conditionRowLevel, garageInfoRows, pisteInfoRows } from './info-panel';

/** Findet einen Punkt, an dem eine Garage erlaubt ist (oder nicht). */
function findPoint(game: ReturnType<typeof createSharedTestGame>['game'], wantOk: boolean): Vec2 {
  const parking = game.state.parking;
  if (!parking) throw new Error('Parkplatz fehlt');
  for (let r = 100; r <= 900; r += 50) {
    for (let a = 0; a < 16; a++) {
      const position = { x: parking.position.x + Math.cos((a * Math.PI) / 8) * r, z: parking.position.z + Math.sin((a * Math.PI) / 8) * r };
      if (game.quote({ type: 'buildGarage', position }).ok === wantOk) return position;
    }
  }
  throw new Error('kein passender Punkt');
}

describe('Garage-Werkzeug', () => {
  it('Die Garage hat kein Tastenkürzel mehr (Bau-Menü)', () => {
    expect(keyAction('KeyG', 'none')).toBeNull();
  });

  it('Vorschau zeigt Kosten, ein Klick baut die Garage', () => {
    const { game } = createSharedTestGame();
    const tool = new ToolController(game);
    tool.setTool('garage');
    const point = findPoint(game, true);
    tool.hover(point);
    const preview = tool.preview();
    expect(preview.status).toBe('valid');
    expect(preview.text).toMatch(/^Garage · /);
    expect(preview.command?.type).toBe('buildGarage');
    // Die Vorschau nennt, wie viele Pisten die Garage abdeckt (mit einer Raupe und mit voller Besetzung).
    expect(preview.hint).toMatch(/Pisten im Bereich: \d+ mit 1 Raupe, \d+ mit 4/);
    const outcome = tool.click(point);
    expect(outcome.kind).toBe('built');
    expect(game.state.garages).toHaveLength(1);
  });

  it('Ablehnung zeigt den Grund in Vorschau und Ergebnis', () => {
    const { game } = createSharedTestGame();
    const tool = new ToolController(game);
    tool.setTool('garage');
    const bad = { x: 1e6, z: 0 };
    tool.hover(bad);
    expect(tool.preview().status).toBe('invalid');
    expect(tool.preview().text).toBe('Außerhalb der Karte');
    const outcome = tool.click(bad);
    expect(outcome).toEqual({ kind: 'rejected', reason: 'Außerhalb der Karte' });
    expect(game.state.garages).toHaveLength(0);
  });

  it('Escape schaltet das Werkzeug aus', () => {
    const { game } = createSharedTestGame();
    const tool = new ToolController(game);
    tool.setTool('garage');
    let active = 'garage';
    expect(cancelOrToolOff(tool, (next) => (active = next))).toBe('toolOff');
    expect(active).toBe('none');
  });
});

describe('Garage: Auswahl, Abriss und Info', () => {
  it('Info und Abriss finden die Garage; der Name kommt aus dem Zustand', () => {
    const { game } = createSharedTestGame();
    const id = buildTestGarage(game, 2);
    const garage = game.state.garages[0];
    if (!garage) throw new Error('Garage fehlt');
    const target = findDemolishTarget(game.state, { x: garage.position.x + 3, z: garage.position.z });
    expect(target?.kind).toBe('garage');
    expect(target?.id).toBe(id);
    expect(target?.name).toBe('Garage 1');
    expect(findDemolishTarget(game.state, { x: garage.position.x + 500, z: garage.position.z + 500 })).toBeNull();
    const tool = new ToolController(game);
    tool.setTool('demolish');
    const outcome = tool.click(garage.position);
    expect(outcome.kind).toBe('demolished');
    expect(game.state.garages).toHaveLength(0);
  });

  it('Zeilen der Garage: Raupen, Leistung, Betriebskosten', () => {
    const rows = garageInfoRows({ id: 'garage-1', name: 'Garage 1', position: { x: 0, z: 0 }, cats: 2, builtAt: 0 });
    expect(rows[0]).toEqual({ label: 'Raupen', value: `2 / ${GARAGE_CAPACITY}` });
    expect(rows[1]).toEqual({ label: 'Radius', value: '350 m (70 %)' });
    expect(rows[2]?.value).toContain(new Intl.NumberFormat('de-DE').format(2 * CAT_METERS_PER_NIGHT));
    expect(rows[3]?.label).toBe('Betrieb');
  });

  it('Pistenzeile: Ampelfarbe und Pflegehinweis', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxLifts: 1 });
    const piste = game.state.pistes[0];
    if (!piste) throw new Error('Piste fehlt');
    const rows = (condition: number, cats: number) => pisteInfoRows({ ...piste, condition }, 0, 0, [], cats);
    expect(rows(90, 0).find((r) => r.label === 'Zustand')?.level).toBe('low');
    expect(rows(50, 0).find((r) => r.label === 'Zustand')?.level).toBe('mid');
    expect(rows(10, 0).find((r) => r.label === 'Zustand')?.level).toBe('high');
    expect(rows(90, 0).find((r) => r.label === 'Pflege')?.value).toMatch(/keine Raupe/);
    expect(rows(90, 2).find((r) => r.label === 'Pflege')?.value).toBe('2 Raupen präparieren nachts');
    expect(conditionRowLevel(70)).toBe('low');
  });
});
