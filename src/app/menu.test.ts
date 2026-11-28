// Hauptmenü (menu.ts) ohne Browser: Inhalt aus buildMenuModel mit einem Speicher im Arbeitsspeicher.
// Die DOM-Verdrahtung (Knöpfe, Rückfrage-Dialog) baut nur aus diesem Modell; hier geprüft wird, was
// angezeigt wird und was Laden bzw. Löschen mit dem Speicher macht.
import { describe, expect, it } from 'vitest';
import { AUTOSAVE_SLOT, deleteSave, loadGame, purgeIncompatibleSaves, saveGame, type KeyValueStore } from '../core/save';
import { STATE_VERSION, type GameState } from '../core/state';
import { createFixtureState } from '../core/testing/fixture';
import { formatMoney } from './format';
import { AUTO_SAVED_TEXT, buildMenuModel, deleteLabel, deleteSaveQuestion, removedSavesNotice } from './menu';
import { createFullableStore } from '../testing/helpers';

function stateWith(balance: number, seed = 7): GameState {
  const state = createFixtureState();
  state.seed = seed;
  state.economy.balance = balance;
  return state;
}

function save(store: KeyValueStore, slot: string, name: string, savedAt: number, balance = 1000, gameSlot = slot): void {
  const result = saveGame(store, slot, gameSlot, name, stateWith(balance), savedAt);
  expect(result.ok).toBe(true);
}

/** Spielstand einer älteren Version, so wie ihn ein früherer Build geschrieben hat (Hülle und Meta passen). */
function writeOldSave(store: KeyValueStore, slot: string, version: number, savedAt: number): void {
  const meta = { slot, gameSlot: slot, name: `Alt v${version}`, savedAt, seed: 3, time: 0, balance: 500 };
  const { version: _current, ...state } = createFixtureState();
  store.setItem(`ski-sim:save:${slot}`, JSON.stringify({ format: 'ski-sim-save', version, meta, state }));
}

describe('Hauptmenü – leerer Speicher', () => {
  it('ohne Spielstände: kein „Weiterspielen“, leere Listen', () => {
    const model = buildMenuModel(createFullableStore());
    expect(model).toEqual({ continueSlot: null, saves: [], notice: null });
  });
});

describe('Hauptmenü – Spielstände', () => {
  it('„Weiterspielen“ lädt den neuesten Spielstand; Liste neueste zuerst', () => {
    const store = createFullableStore();
    save(store, 'game-a', 'Berg A', 1000);
    save(store, 'game-c', 'Berg C', 3000);
    save(store, 'game-b', 'Berg B', 2000);
    const model = buildMenuModel(store);
    expect(model.continueSlot).toBe('game-c');
    expect(model.saves.map((row) => row.slot)).toEqual(['game-c', 'game-b', 'game-a']);
    expect(model.saves.map((row) => row.title)).toEqual(['Berg C', 'Berg B', 'Berg A']);
  });

  it('Eintrag in drei Zeilen: Name, „Saison und Tag · Kontostand“ und Zeitpunkt getrennt', () => {
    const store = createFullableStore();
    save(store, 'game-a', 'Berg A', Date.UTC(2026, 10, 10, 15, 20), 1_250_000);
    const [row] = buildMenuModel(store).saves;
    expect(row?.title).toBe('Berg A');
    expect(row?.autoSaved).toBe(false);
    expect(row?.meta).toMatch(/^Saison 1 · \S+ \d+\. \S+ · /);
    expect(row?.meta.endsWith(` · ${formatMoney(1_250_000)}`)).toBe(true);
    // Der Zeitpunkt steht nicht mehr in der Fortschrittszeile.
    expect(row?.meta).not.toContain(row?.savedAt ?? '?');
    expect(row?.savedAt).toMatch(/2026/);
  });

  it('die Zwischenspeicherung ist als Marke gekennzeichnet, nicht als Klammertext im Namen', () => {
    const store = createFullableStore();
    save(store, AUTOSAVE_SLOT, 'Berg A', 5000, 1_250_000, 'game-a');
    save(store, 'game-a', 'Berg A', 4000);
    const rows = buildMenuModel(store).saves;
    const auto = rows.find((row) => row.slot === AUTOSAVE_SLOT);
    const manual = rows.find((row) => row.slot === 'game-a');
    expect(auto?.autoSaved).toBe(true);
    expect(auto?.title).toBe('Berg A');
    expect(auto?.title).not.toContain('automatisch');
    expect(manual?.autoSaved).toBe(false);
  });

  it('Rückfragetext beim Löschen nennt die Zwischenspeicherung ausdrücklich', () => {
    expect(deleteLabel({ title: 'Berg A', autoSaved: false })).toBe('Berg A');
    expect(deleteLabel({ title: 'Berg A', autoSaved: true })).toBe(`Berg A (${AUTO_SAVED_TEXT})`);
    expect(deleteSaveQuestion('Berg A')).toBe('„Berg A“ wird endgültig gelöscht.');
  });

  it('„Laden“ eines aktuellen Spielstands liefert den Zustand (Ablauf wie in main.ts)', () => {
    const store = createFullableStore();
    save(store, 'game-a', 'Berg A', 1000, 4242);
    const slot = buildMenuModel(store).continueSlot;
    expect(slot).toBe('game-a');
    const loaded = loadGame(store, slot ?? '');
    expect(loaded.ok && loaded.state.economy.balance).toBe(4242);
  });

  it('Löschen entfernt den Eintrag; danach rückt der nächste an „Weiterspielen“', () => {
    const store = createFullableStore();
    save(store, 'game-a', 'Berg A', 1000);
    save(store, 'game-b', 'Berg B', 2000);
    deleteSave(store, 'game-b');
    const model = buildMenuModel(store);
    expect(model.continueSlot).toBe('game-a');
    expect(model.saves.map((row) => row.slot)).toEqual(['game-a']);
    deleteSave(store, 'game-a');
    expect(buildMenuModel(store).continueSlot).toBeNull();
  });

  it('Löschen der Zwischenspeicherung lässt den Spielstand desselben Spiels stehen', () => {
    const store = createFullableStore();
    save(store, 'game-a', 'Berg A', 1000);
    save(store, AUTOSAVE_SLOT, 'Berg A', 2000, 1000, 'game-a');
    deleteSave(store, AUTOSAVE_SLOT);
    expect(buildMenuModel(store).saves.map((row) => row.slot)).toEqual(['game-a']);
  });

  it('beschädigte Einträge und fremde Schlüssel erscheinen nicht', () => {
    const store = createFullableStore();
    save(store, 'game-a', 'Berg A', 1000);
    store.setItem('ski-sim:save:kaputt', '{nicht json');
    store.setItem('ski-sim:save:ohne-meta', JSON.stringify({ format: 'ski-sim-save', version: STATE_VERSION }));
    store.setItem('anderes-spiel', JSON.stringify({ meta: { slot: 'x' } }));
    const model = buildMenuModel(store);
    expect(model.saves.map((row) => row.slot)).toEqual(['game-a']);
    expect(model.continueSlot).toBe('game-a');
  });

  it('ein Eintrag mit gültiger Meta, aber kaputtem Zustand scheitert beim Laden und wird beim Menüstart entfernt', () => {
    const store = createFullableStore();
    const meta = { slot: 'game-x', gameSlot: 'game-x', name: 'Kaputt', savedAt: 9000, seed: 1, time: 0, balance: 0 };
    store.setItem('ski-sim:save:game-x', JSON.stringify({ format: 'ski-sim-save', version: STATE_VERSION, meta, state: { seed: 1 } }));
    expect(loadGame(store, 'game-x')).toEqual({ ok: false, reason: 'Spielstand ist unvollständig' });
    expect(purgeIncompatibleSaves(store)).toBe(1);
    expect(buildMenuModel(store).continueSlot).toBeNull();
  });

  it('voller Speicher: Speichern meldet den Fehler, das Menü bleibt beim alten Stand', () => {
    const store = createFullableStore();
    save(store, 'game-a', 'Berg A', 1000);
    store.full = true;
    const result = saveGame(store, 'game-b', 'game-b', 'Berg B', stateWith(1), 2000);
    expect(result).toEqual({ ok: false, reason: 'Speichern fehlgeschlagen (Browser-Speicher voll oder gesperrt)' });
    const model = buildMenuModel(store);
    expect(model.saves.map((row) => row.slot)).toEqual(['game-a']);
    // Löschen geht auch bei vollem Speicher.
    deleteSave(store, 'game-a');
    expect(buildMenuModel(store).saves).toEqual([]);
  });
});

describe('Hauptmenü – Spielstände älterer Versionen (abgelehnt, werden beim Menüstart entfernt)', () => {
  it('Laden scheitert mit Meldung, die gespeicherte und aktuelle Version nennt', () => {
    const store = createFullableStore();
    writeOldSave(store, 'game-old', STATE_VERSION - 1, 5000);
    writeOldSave(store, 'game-v3', 3, 5000);
    const reason = (version: number): string =>
      `Spielstand der Version ${version} kann nicht geladen werden (aktuell: Version ${STATE_VERSION})`;
    expect(loadGame(store, 'game-old')).toEqual({ ok: false, reason: reason(STATE_VERSION - 1) });
    expect(loadGame(store, 'game-v3')).toEqual({ ok: false, reason: reason(3) });
  });

  it('purgeIncompatibleSaves entfernt alte Stände samt alter Zwischenspeicherung; „Weiterspielen“ zeigt nie darauf', () => {
    const store = createFullableStore();
    save(store, 'game-a', 'Berg A', 1000);
    writeOldSave(store, 'game-old', STATE_VERSION - 1, 5000);
    writeOldSave(store, AUTOSAVE_SLOT, 3, 6000);
    const removed = purgeIncompatibleSaves(store);
    expect(removed).toBe(2);
    const model = buildMenuModel(store, removed);
    expect(model.continueSlot).toBe('game-a');
    expect(model.saves.map((row) => row.slot)).toEqual(['game-a']);
    expect(model.notice).toBe('2 Spielstände (ältere Version oder nicht lesbar) wurden entfernt.');
    expect(purgeIncompatibleSaves(store)).toBe(0);
  });

  it('Hinweistext: keiner bei 0, Einzahl bei 1', () => {
    expect(removedSavesNotice(0)).toBeNull();
    expect(removedSavesNotice(1)).toBe('1 Spielstand (ältere Version oder nicht lesbar) wurde entfernt.');
  });

  it('fremde Schlüssel (auch die alte Bestenliste) bleiben beim Entfernen unberührt', () => {
    const store = createFullableStore();
    store.setItem('ski-sim:scores', '[]');
    store.setItem('anderes-spiel', 'x');
    writeOldSave(store, 'game-old', 3, 5000);
    expect(purgeIncompatibleSaves(store)).toBe(1);
    expect(store.getItem('ski-sim:scores')).toBe('[]');
    expect(store.getItem('anderes-spiel')).toBe('x');
  });

  it('Spielstände einer neueren Version bleiben stehen und werden beim Laden abgelehnt', () => {
    const store = createFullableStore();
    writeOldSave(store, 'game-new', STATE_VERSION + 1, 5000);
    expect(purgeIncompatibleSaves(store)).toBe(0);
    expect(loadGame(store, 'game-new')).toEqual({ ok: false, reason: 'Spielstand stammt aus einer neueren Spielversion' });
  });
});
