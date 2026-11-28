import { describe, expect, it } from 'vitest';
import { EventBus, type GameEvent } from '../core/events';
import { createFixtureState } from '../core/testing/fixture';
import { liftName } from '../core/names';
import { BUILD_TOAST_EVENTS, BUILD_TOAST_TEXTS } from './toast-text';
import { bindBuildToasts, outcomeToast } from './tool-feedback';

describe('Bau-Meldungen aus den Ereignissen', () => {
  it('Lift: Name aus dem Zustand, Preis aus dem Ereignis', () => {
    const state = createFixtureState();
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    const text = BUILD_TOAST_TEXTS.liftBuilt(state, { type: 'liftBuilt', liftId: lift.id, cost: 130000 });
    expect(text).toBe(`Gebaut: ${liftName(lift)} (−130.000 €)`);
  });

  it('fehlt die Anlage im Zustand, steht die Art da', () => {
    const state = createFixtureState();
    expect(BUILD_TOAST_TEXTS.liftBuilt(state, { type: 'liftBuilt', liftId: 'weg', cost: 0 })).toBe('Gebaut: Lift');
    expect(BUILD_TOAST_TEXTS.pisteBuilt(state, { type: 'pisteBuilt', pisteId: 'weg', cost: 5000 })).toBe('Gebaut: Piste (−5.000 €)');
    expect(BUILD_TOAST_TEXTS.hutUpgraded(state, { type: 'hutUpgraded', hutId: 'weg', level: 2, seats: 80, cost: 100000 })).toBe(
      'Ausgebaut: Hütte auf 80 Plätze (−100.000 €)',
    );
    expect(BUILD_TOAST_TEXTS.hotelUpgraded(state, { type: 'hotelUpgraded', hotelId: 'weg', beds: 225, cost: 60000 })).toBe(
      'Ausgebaut: Hotel auf 225 Betten (−60.000 €)',
    );
  });

  it('Parkplatz, Gelände und Land haben feste Texte', () => {
    const state = createFixtureState();
    expect(BUILD_TOAST_TEXTS.parkingUpgraded(state, { type: 'parkingUpgraded', capacity: 200, cost: 40000 })).toBe('Ausgebaut: Parkplatz auf 200 Plätze (−40.000 €)');
    expect(BUILD_TOAST_TEXTS.terrainShaped(state, { type: 'terrainShaped', cost: 1200, volume: 10 })).toBe('Geformt: Gelände (−1.200 €)');
    expect(BUILD_TOAST_TEXTS.landBought(state, { type: 'landBought', blockId: 'kaputt', cost: 0 })).toBe('Gekauft: Land');
  });

  it('die Tabelle deckt alle zwölf Bau-Ereignisse ab', () => {
    expect([...BUILD_TOAST_EVENTS].sort()).toEqual(
      ['garageBuilt', 'hotelBuilt', 'hotelUpgraded', 'hutBuilt', 'hutUpgraded', 'landBought', 'liftBuilt', 'liftUpgraded', 'parkingUpgraded', 'pisteBuilt', 'pisteEdited', 'terrainShaped'],
    );
  });

  it('bindBuildToasts meldet bei Ereignissen der Tabelle, sonst nicht, und meldet sich ab', () => {
    const state = createFixtureState();
    const events = new EventBus();
    const shown: string[] = [];
    const off = bindBuildToasts({ events, state }, (text, kind) => shown.push(`${kind}:${text}`));
    events.emit({ type: 'terrainShaped', cost: 500, volume: 1 });
    events.emit({ type: 'moneyChanged', balance: 1, delta: 1, reason: 'x' } as unknown as GameEvent);
    expect(shown).toEqual(['ok:Geformt: Gelände (−500 €)']);
    off();
    events.emit({ type: 'terrainShaped', cost: 500, volume: 1 });
    expect(shown).toHaveLength(1);
  });
});

describe('Meldung zu einem Werkzeug-Ergebnis', () => {
  it('Abriss und Ablehnung melden, alles andere nicht', () => {
    expect(outcomeToast({ kind: 'rejected', reason: 'Nicht genug Geld' })).toEqual({ text: 'Nicht genug Geld', kind: 'error' });
    expect(outcomeToast({ kind: 'progress' })).toBeNull();
    expect(outcomeToast({ kind: 'none' })).toBeNull();
    expect(outcomeToast({ kind: 'selected', target: null })).toBeNull();
    expect(outcomeToast({ kind: 'demolished', command: { type: 'demolish', targetId: 'a' }, target: { kind: 'hut', id: 'a', name: 'Hütte 1', distance: 0, path: [] }, refund: 6250 })).toEqual({
      text: 'Abgerissen: Hütte 1 (+6.250 €)',
      kind: 'ok',
    });
  });
});
