// Ablauf von Speichern, Zwischenspeichern und Dirty-Merker einer Sitzung, ohne DOM.
import { describe, expect, it } from 'vitest';
import { AUTOSAVE_SLOT, hasSave } from '../core/save';
import { createFixtureState } from '../core/testing/fixture';
import { createFullableStore } from '../testing/helpers';
import { AUTOSAVE_INTERVAL } from './session-decisions';
import { createSaver } from './session-saving';

function setup() {
  const state = createFixtureState();
  const store = createFullableStore();
  const messages: string[] = [];
  let revision = 0;
  let finished = false;
  const saver = createSaver({
    store,
    gameSlot: 'game-1',
    name: 'Test',
    state,
    revision: () => revision,
    now: () => 1000,
    notify: (title) => messages.push(title),
    isFinished: () => finished,
  });
  return { state, store, messages, saver, bump: () => revision++, finish: () => (finished = true) };
}

describe('createSaver', () => {
  it('ist zu Beginn sauber, nach einem Kommando ungespeichert, nach dem Speichern wieder sauber', () => {
    const { saver, bump, store } = setup();
    expect(saver.isDirty()).toBe(false);
    bump();
    expect(saver.isDirty()).toBe(true);
    expect(saver.save()).toBe(true);
    expect(saver.isDirty()).toBe(false);
    expect(hasSave(store, 'game-1')).toBe(true);
    expect(saver.hasOwnSave()).toBe(true);
  });

  it('Speichern löscht die eigene Zwischenspeicherung', () => {
    const { saver, store } = setup();
    saver.autosave();
    expect(hasSave(store, AUTOSAVE_SLOT)).toBe(true);
    saver.save();
    expect(hasSave(store, AUTOSAVE_SLOT)).toBe(false);
  });

  it('Zwischenspeichern ist nach dem Intervall fällig und setzt die Uhr zurück', () => {
    const { saver, state } = setup();
    expect(saver.autosaveIsDue()).toBe(false);
    state.time += AUTOSAVE_INTERVAL;
    expect(saver.autosaveIsDue()).toBe(true);
    saver.autosave();
    expect(saver.autosaveIsDue()).toBe(false);
  });

  it('nach dem Ende der Sitzung wird nicht mehr zwischengespeichert', () => {
    const { saver, store, finish } = setup();
    finish();
    saver.autosave();
    expect(hasSave(store, AUTOSAVE_SLOT)).toBe(false);
  });

  it('ein voller Speicher meldet beim Speichern jedes Mal, beim Zwischenspeichern nur einmal', () => {
    const { saver, store, messages, bump } = setup();
    store.full = true;
    bump();
    expect(saver.save()).toBe(false);
    expect(saver.isDirty()).toBe(true);
    expect(messages).toEqual(['Speichern fehlgeschlagen']);
    saver.autosave();
    saver.autosave();
    expect(messages).toEqual(['Speichern fehlgeschlagen', 'Zwischenspeichern fehlgeschlagen']);
    // Nach einem Erfolg meldet ein späterer Fehlschlag wieder.
    store.full = false;
    saver.autosave();
    store.full = true;
    saver.autosave();
    expect(messages.length).toBe(3);
  });
});
