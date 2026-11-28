import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../core/events';
import { Game } from '../core/game';
import { createFixtureGame } from '../core/testing/fixture';
import { createResortModule } from './index';
import { HOTEL_BUILDING_CLEARANCE } from '../core/hotel';
import { distance } from '../core/geometry';
import { closestPointOnPolyline } from '../core/polyline';
import { HUT_COST, HUT_MAX_DISTANCE, evaluateHut, hutDistanceReason } from './huts';
import { hutReachOutlines, offsetOutline } from './reach-outline';
import { recordEvents } from '../testing/helpers';

function resortGame(): { game: Game; events: GameEvent[] } {
  const game = createFixtureGame();
  game.register(createResortModule());
  const events = recordEvents(game);
  return { game, events };
}

describe('Hütten bauen', () => {
  it('kostet 150.000 € neben einer Piste und legt die Hütte im Zustand an', () => {
    const { game, events } = resortGame();
    // Piste-2 verläuft bei x = 60 (z = 0); 40 m daneben ist frei
    const result = game.execute({ type: 'buildHut', position: { x: 100, z: 0 } });
    expect(result.ok).toBe(true);
    expect(game.state.huts).toHaveLength(1);
    expect(events).toContainEqual({ type: 'hutBuilt', hutId: result.ok ? result.id : '', cost: HUT_COST });
    expect(HUT_COST).toBe(150_000);
  });

  it('Berghütten heißen „Berghütte 1“, „Berghütte 2“ (nicht nach der Id) und lassen sich umbenennen', () => {
    const { game } = resortGame();
    game.execute({ type: 'buildHut', position: { x: 100, z: 0 } });
    game.execute({ type: 'buildHut', position: { x: 100, z: 120 } });
    expect(game.state.huts.map((h) => h.name)).toEqual(['Berghütte 1', 'Berghütte 2']);
    const id = game.state.huts[0]?.id ?? '';
    expect(game.execute({ type: 'renameObject', id, name: 'Sonnenhütte' }).ok).toBe(true);
    expect(game.state.huts[0]?.name).toBe('Sonnenhütte');
  });

  it('lehnt ab: auf der Piste, zu weit weg, an der Station, zu dicht an einer Hütte', () => {
    const { game } = resortGame();
    expect(game.quote({ type: 'buildHut', position: { x: 60, z: 0 } }).ok).toBe(false);
    expect(game.quote({ type: 'buildHut', position: { x: 60 + HUT_MAX_DISTANCE + 80, z: 0 } }).reason).toMatch(/neben Pisten/);
    expect(game.quote({ type: 'buildHut', position: { x: 5, z: 250 + 28 } }).reason).toMatch(/Station/);
    game.execute({ type: 'buildHut', position: { x: 100, z: 0 } });
    expect(game.quote({ type: 'buildHut', position: { x: 110, z: 0 } }).reason).toMatch(/Hütte/);
    expect(evaluateHut(game.terrain, game.state, { x: 450, z: 0 }).ok).toBe(false);
  });

  it('lehnt ab: zu nah an einem Hotel (Abstand wie bei der Garage), weiter weg ist es erlaubt', () => {
    const { game } = resortGame();
    expect(game.quote({ type: 'buildHut', position: { x: 100, z: 0 } }).ok).toBe(true);
    game.state.hotels.push({ id: 'hotel-t', name: 'Hotel T', position: { x: 100 + HOTEL_BUILDING_CLEARANCE - 5, z: 0 }, beds: 100, builtAt: 0 });
    expect(game.quote({ type: 'buildHut', position: { x: 100, z: 0 } }).reason).toBe('Zu nah an einem Hotel');
    expect(evaluateHut(game.terrain, game.state, { x: 100, z: 0 }).reason).toBe('Zu nah an einem Hotel');
    // Ohne Hotels in der Welt gilt die Regel nicht (das Feld ist Pflicht, eine leere Liste ist erlaubt).
    expect(evaluateHut(game.terrain, { ...game.state, hotels: [] }, { x: 100, z: 0 }).ok).toBe(true);
    game.state.hotels[0]!.position = { x: 100 + HOTEL_BUILDING_CLEARANCE + 5, z: 0 };
    expect(game.quote({ type: 'buildHut', position: { x: 100, z: 0 } }).ok).toBe(true);
  });

  it('wird mit einem Viertel erstattet, wenn man sie abreißt', () => {
    const { game, events } = resortGame();
    const built = game.execute({ type: 'buildHut', position: { x: 100, z: 0 } });
    if (!built.ok || !built.id) throw new Error('Bau fehlgeschlagen');
    const quote = game.quote({ type: 'demolish', targetId: built.id });
    expect(quote.cost).toBe(-HUT_COST / 4);
    expect(game.execute({ type: 'demolish', targetId: built.id }).ok).toBe(true);
    expect(game.state.huts).toHaveLength(0);
    expect(events).toContainEqual({ type: 'demolished', targetId: built.id, kind: 'hut', refund: HUT_COST / 4 });
  });
});

describe('Hütten: Meldung und Reichweite', () => {
  it('nennt Mittellinie, Station und den Abstand jetzt', () => {
    const { game } = resortGame();
    // Piste-2 verläuft bei x = 60 (z = 0); 83 m weiter rechts liegt der Punkt 83 m neben der Mittellinie.
    const reason = game.quote({ type: 'buildHut', position: { x: 143, z: 0 } }).reason;
    expect(reason).toBe('Hütten stehen neben Pisten oder Stationen: höchstens 60 m von der Mittellinie einer Piste oder von einer Station entfernt; Abstand jetzt: 83 m');
    expect(HUT_MAX_DISTANCE).toBe(60);
    expect(hutDistanceReason(Infinity)).toMatch(/baue zuerst eine Piste oder einen Lift$/);
  });

  it('zeigt die erlaubte Reichweite: Umriss im Abstand 60 m um die Mittellinie, Kreise um Stationen', () => {
    const { game } = resortGame();
    const piste = game.state.pistes[0];
    if (!piste) throw new Error('Piste fehlt');
    const outline = offsetOutline(piste.points, HUT_MAX_DISTANCE);
    expect(outline.length).toBeGreaterThan(piste.points.length * 2);
    expect(outline[0]).toEqual(outline[outline.length - 1]);
    // Jeder Umrisspunkt liegt etwa 60 m von der Mittellinie entfernt (gemittelte Normalen: kleine Abweichung am Knick).
    for (const p of outline) expect(Math.abs((closestPointOnPolyline(piste.points, p)?.distance ?? 0) - HUT_MAX_DISTANCE)).toBeLessThan(6);
    const outlines = hutReachOutlines(game.state, { x: 100, z: 0 });
    // Piste plus zwei Stationen des Lifts
    expect(outlines).toHaveLength(3);
    const lift = game.state.lifts[0];
    if (!lift) throw new Error('Lift fehlt');
    const circle = outlines.find((o) => o.every((p) => Math.abs(distance(p, lift.top) - HUT_MAX_DISTANCE) < 1e-6));
    expect(circle).toBeDefined();
    // Weit weg: nichts zu zeigen.
    expect(hutReachOutlines(game.state, { x: 5000, z: 5000 })).toEqual([]);
  });
});

describe('Hüttentyp im Kommando', () => {
  it('ein unbekannter Typ wird abgelehnt statt zu werfen', () => {
    const { game } = resortGame();
    const quote = evaluateHut(game.terrain, game.state, { x: 100, z: 0 }, 'igloo' as never);
    expect(quote.ok).toBe(false);
    expect(quote.reason).toBe('Unbekannter Hüttentyp');
  });
});
