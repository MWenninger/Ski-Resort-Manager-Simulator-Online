// Auslastung der Garage im Info-Fenster: Texte, Stufen und die Anbindung an die echte Nachtpflege.
import { describe, expect, it } from 'vitest';
import { CAT_METERS_PER_NIGHT } from '../core/garage';
import { garageLoads, pistesWithoutGarage } from '../core/grooming';
import { buildTestGarage, buildTestResort } from '../testing/test-resort';
import { garageLoadRows, garageVerdict, LOAD_BUSY_FROM, MAX_LISTED_PISTES, pisteNameList } from './garage-load';
import { garageInfoRows } from './info-panel';

const load = (cats: number, share: number, fullShare = share) => ({ cats, load: share, fullLoad: fullShare });

describe('garageVerdict', () => {
  it('ohne Raupe: Hinweis, gelb', () => {
    expect(garageVerdict(load(0, 0)).level).toBe('mid');
    expect(garageVerdict(load(0, 0)).text).toMatch(/keine Raupe/);
  });
  it('unter 80 % reicht (grün), ab 80 % ausgelastet (gelb), über 100 % zu knapp (rot)', () => {
    expect(garageVerdict(load(2, 0.5))).toEqual({ text: 'reicht', level: 'low' });
    expect(garageVerdict(load(2, LOAD_BUSY_FROM)).level).toBe('mid');
    expect(garageVerdict(load(2, 1)).level).toBe('mid');
    const tight = garageVerdict(load(2, 1.2));
    expect(tight.level).toBe('high');
    expect(tight.text).toMatch(/weitere Raupe oder Garage/);
  });
});

describe('pisteNameList', () => {
  it('kürzt lange Listen mit Auslassungspunkten', () => {
    const many = Array.from({ length: MAX_LISTED_PISTES + 2 }, (_, i) => ({ id: `piste-${i + 1}`, difficulty: 'blue' as const, name: `Blau ${i + 1}` }));
    expect(pisteNameList(many.slice(0, 2))).toBe('Blau 1, Blau 2');
    expect(pisteNameList(many).endsWith(' …')).toBe(true);
  });
});

describe('Garage im Test-Resort: Zeilen aus dem echten Zustand', () => {
  it('Auslastung in Prozent, Pistenliste und Pisten ohne Garage', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxLifts: 2 });
    const garageId = buildTestGarage(game, 1);
    const garage = game.state.garages[0];
    if (!garage) throw new Error('Garage fehlt');
    // alle Pisten stark abgenutzt: voller Bedarf
    for (const piste of game.state.pistes) piste.condition = 10;
    const [info] = garageLoads(game.state.pistes, game.state.garages);
    expect(info?.garageId).toBe(garageId);
    expect(info?.capacity).toBe(CAT_METERS_PER_NIGHT);
    const covered = game.state.pistes.filter((p) => info?.covered.includes(p.id));
    const uncovered = pistesWithoutGarage(game.state.pistes, game.state.garages);
    expect(covered.length + uncovered.length).toBe(game.state.pistes.length);
    const rows = garageLoadRows(info!, covered, uncovered);
    expect(rows.map((r) => r.label)).toEqual(['Auslastung', 'Pflegefläche', 'Pisten im Bereich', 'Ohne Garage']);
    expect(rows[0]?.value).toMatch(/^\d+ % \(/);
    // gleiche Prozentzahl wie der Quotient aus Bedarf und Kapazität
    expect(rows[0]?.value.startsWith(`${Math.round(((info?.nightWork ?? 0) / CAT_METERS_PER_NIGHT) * 100)} %`)).toBe(true);
    const full = garageInfoRows(garage, rows);
    expect(full[0]?.label).toBe('Raupen');
    expect(full[1]?.label).toBe('Auslastung');
    expect(full.map((r) => r.label)).toEqual(['Raupen', 'Auslastung', 'Pflegefläche', 'Pisten im Bereich', 'Ohne Garage', 'Radius', 'Leistung', 'Betrieb']);
  });

  it('frische Pisten: 0 % Auslastung, reicht', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxLifts: 1 });
    buildTestGarage(game, 1);
    for (const piste of game.state.pistes) piste.condition = 100;
    const [info] = garageLoads(game.state.pistes, game.state.garages);
    const rows = garageLoadRows(info!, [], []);
    expect(rows[0]).toEqual({ label: 'Auslastung', value: '0 % (reicht)', level: 'low' });
    expect(rows[3]?.value).toBe('keine Piste');
  });

  it('Garage ohne Raupe: Platzhalter statt Prozent', () => {
    const { game } = buildTestResort({ sharedMountain: true, maxLifts: 1 });
    buildTestGarage(game, 0);
    const [info] = garageLoads(game.state.pistes, game.state.garages);
    const rows = garageLoadRows(info!, [], game.state.pistes);
    expect(rows[0]?.value).toMatch(/^– \(keine Raupe/);
    expect(rows[3]?.value).toMatch(/ohne Garage in Reichweite/);
  });
});
