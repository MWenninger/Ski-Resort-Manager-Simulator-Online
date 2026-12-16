import { describe, expect, it } from 'vitest';
import { Game } from '../core/game';
import { closestPointOnPolyline, slicePolyline } from '../core/polyline';
import { createFixtureGame, createFixtureTerrain } from '../core/testing/fixture';
import { createResortModule } from './index';
import { evaluatePiste, pisteCost, pisteSegments } from './rules';
import { recordEvents } from '../testing/helpers';

function resortGame(): Game {
  const game = createFixtureGame();
  game.register(createResortModule());
  return game;
}

/** Piste im Fixture: oben (100,-100), unten (100,150): ca. 250 m, 30 %. */
const DOWN = [
  { x: 100, z: -100 },
  { x: 100, z: 150 },
];

describe('Pistenbreite', () => {
  it('Kosten wachsen mit der Fläche (Breite / 30)', () => {
    const terrain = createFixtureTerrain();
    const at30 = pisteCost(terrain, DOWN, 30);
    expect(pisteCost(terrain, DOWN, 60)).toBe(at30 * 2);
    expect(pisteCost(terrain, DOWN, 45)).toBe(Math.round(at30 * 1.5));
    expect(pisteCost(terrain, DOWN, 20)).toBe(Math.round((at30 * 2) / 3));
  });

  it('buildPiste speichert die gewählte Breite und lehnt ungültige Breiten ab', () => {
    const game = resortGame();
    expect(game.quote({ type: 'buildPiste', points: DOWN, width: 25 }).ok).toBe(false);
    const result = game.execute({ type: 'buildPiste', points: DOWN, width: 45 });
    expect(result.ok).toBe(true);
    const piste = game.state.pistes[game.state.pistes.length - 1];
    expect(piste?.width).toBe(45);
  });

  it('ohne Breite gilt 30 m', () => {
    const game = resortGame();
    game.execute({ type: 'buildPiste', points: DOWN });
    expect(game.state.pistes[game.state.pistes.length - 1]?.width).toBe(30);
  });
});

describe('Live-Prüfung je Abschnitt', () => {
  it('markiert den nicht bebaubaren Abschnitt, die übrigen sind gültig', () => {
    const terrain = createFixtureTerrain();
    const quote = evaluatePiste(terrain, [], [{ x: 100, z: -100 }, { x: 100, z: 100 }, { x: 450, z: 100 }]);
    expect(quote.ok).toBe(false);
    expect(quote.segments).toHaveLength(2);
    expect(quote.segments?.[0]?.ok).toBe(true);
    expect(quote.segments?.[1]?.ok).toBe(false);
    expect(quote.segments?.[1]?.reason).toBeTruthy();
  });

  it('meldet bei gültiger Piste Schwierigkeit, Länge, Breite und Abschnitte', () => {
    const quote = evaluatePiste(createFixtureTerrain(), [], DOWN);
    expect(quote.ok).toBe(true);
    expect(quote.difficulty).toBe('red');
    expect(quote.length).toBeCloseTo(250, 0);
    expect(quote.width).toBe(30);
    expect(quote.segments).toHaveLength(1);
    expect(quote.segments?.[0]?.slope).toBeCloseTo(0.3, 1);
  });

  it('keine Steilheitsgrenze: 100 % Gefälle ist erlaubt und schwarz', () => {
    const steep = { ...createFixtureTerrain(), heightAt: (_x: number, z: number) => -z, slopeAt: () => 1 };
    const quote = evaluatePiste(steep, [], DOWN);
    expect(quote.ok).toBe(true);
    expect(quote.difficulty).toBe('black');
    expect(quote.segments?.[0]?.ok).toBe(true);
  });

  it('pisteSegments liefert für zu wenige Punkte nichts', () => {
    expect(pisteSegments(createFixtureTerrain(), [{ x: 0, z: 0 }])).toEqual([]);
  });
});

describe('Abzweig', () => {
  it('rastet den Anfang auf der Mittellinie einer vorhandenen Piste ein', () => {
    const game = resortGame();
    const existing = game.state.pistes[0];
    expect(existing).toBeDefined();
    const quote = game.quote({ type: 'buildPiste', points: [{ x: 52, z: -75 }, { x: 150, z: 150 }] });
    expect(quote.ok).toBe(true);
    const start = quote.points?.[0];
    expect(start).toBeDefined();
    if (!start || !existing) return;
    expect(start.x).not.toBe(52);
    expect(closestPointOnPolyline(existing.points, start)?.distance).toBeLessThan(0.01);
  });

  it('weit entfernte Anfänge bleiben, wo sie sind', () => {
    const quote = resortGame().quote({ type: 'buildPiste', points: [{ x: -200, z: -100 }, { x: -200, z: 150 }] });
    expect(quote.points?.[0]).toEqual({ x: -200, z: -100 });
  });
});


describe('Piste bearbeiten (editPiste)', () => {
  const existing = (game: Game) => game.state.pistes[0];

  it('breiter machen kostet nur den Mehrpreis und meldet pisteEdited', () => {
    const game = resortGame();
    const events = recordEvents(game);
    const piste = existing(game);
    if (!piste) throw new Error('Fixture ohne Piste');
    const terrain = createFixtureTerrain();
    const quote = game.quote({ type: 'editPiste', pisteId: piste.id, points: piste.points, width: 60 });
    expect(quote.ok).toBe(true);
    // Die Punkte rasten an der Bergstation ein; Vergleich mit dem Altpreis der gespeicherten Linie.
    const expected = pisteCost(terrain, quote.points ?? [], 60) - pisteCost(terrain, piste.points, 30);
    expect(quote.cost).toBe(expected);
    expect(game.execute({ type: 'editPiste', pisteId: piste.id, points: piste.points, width: 60 }).ok).toBe(true);
    expect(piste.width).toBe(60);
    expect(events).toContainEqual({ type: 'pisteEdited', pisteId: piste.id, cost: expected });
  });

  it('schmaler machen kostet nichts', () => {
    const game = resortGame();
    const piste = existing(game);
    if (!piste) throw new Error('Fixture ohne Piste');
    expect(game.quote({ type: 'editPiste', pisteId: piste.id, points: piste.points, width: 20 }).cost).toBe(0);
  });

  it('verschiebt Punkte und berechnet Schwierigkeit neu', () => {
    const game = resortGame();
    const piste = existing(game);
    if (!piste) throw new Error('Fixture ohne Piste');
    const points = [{ x: 200, z: -100 }, { x: 200, z: 150 }];
    expect(game.execute({ type: 'editPiste', pisteId: piste.id, points }).ok).toBe(true);
    expect(piste.points).toEqual(points);
    expect(piste.difficulty).toBe('red');
    expect(piste.width).toBe(30);
  });

  it('lehnt unbekannte Pisten und ungültige Linien ab', () => {
    const game = resortGame();
    expect(game.quote({ type: 'editPiste', pisteId: 'piste-99', points: DOWN }).ok).toBe(false);
    const piste = existing(game);
    if (!piste) throw new Error('Fixture ohne Piste');
    const bad = game.quote({ type: 'editPiste', pisteId: piste.id, points: [{ x: 100, z: -100 }, { x: 450, z: 100 }] });
    expect(bad.ok).toBe(false);
  });
});

describe('Linienzug-Hilfen', () => {
  const line = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }];

  it('findet den nächsten Punkt samt Strecke', () => {
    const hit = closestPointOnPolyline(line, { x: 50, z: 10 });
    expect(hit?.distance).toBeCloseTo(10);
    expect(hit?.along).toBeCloseTo(50);
    expect(closestPointOnPolyline(line, { x: 110, z: 60 })?.along).toBeCloseTo(160);
  });

  it('schneidet Teilstücke aus', () => {
    expect(slicePolyline(line, 50, 150)).toEqual([{ x: 50, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 50 }]);
    expect(slicePolyline(line, 0, 200)).toEqual(line);
  });
});
