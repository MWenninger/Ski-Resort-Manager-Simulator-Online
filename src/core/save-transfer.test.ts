// Spielstand als Datei: Export und Import über den Speicher, ohne Browser.
import { describe, expect, it } from 'vitest';
import { exportFileName, exportSave, importSave, listSaves, loadGame, saveGame, AUTOSAVE_SLOT } from './save';
import { createInitialState } from './initial-state';
import { createMemoryStore } from '../testing/helpers';

const state = () => createInitialState(0x6250dfb, { balance: 1_234_567, ticketPrice: 60 });

describe('Spielstand als Datei', () => {
  it('Export und Import auf einem anderen „Rechner“ ergeben denselben Stand', () => {
    const a = createMemoryStore();
    saveGame(a, 'game-6250dfb', 'game-6250dfb', 'Berg 6250DFB', state(), 1000);
    const out = exportSave(a, 'game-6250dfb');
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.fileName).toBe('ski-sim-Berg-6250DFB.json');

    const b = createMemoryStore();
    const imported = importSave(b, out.text);
    expect(imported.ok).toBe(true);
    const loaded = loadGame(b, 'game-6250dfb');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.state.economy.balance).toBe(1_234_567);
      expect(loaded.state.seed).toBe(0x6250dfb);
    }
  });

  it('ein belegter Platz wird erst nach Bestätigung überschrieben', () => {
    const a = createMemoryStore();
    saveGame(a, 'game-6250dfb', 'game-6250dfb', 'Berg 6250DFB', state(), 1000);
    const out = exportSave(a, 'game-6250dfb');
    if (!out.ok) throw new Error('Export');
    const first = importSave(a, out.text);
    expect(first.ok).toBe(false);
    expect('conflict' in first && first.conflict).toBe(true);
    expect(importSave(a, out.text, true).ok).toBe(true);
  });

  it('eine Zwischenspeicherung wird auf den Platz ihres Spiels importiert', () => {
    const a = createMemoryStore();
    saveGame(a, AUTOSAVE_SLOT, 'game-6250dfb', 'Berg 6250DFB', state(), 2000);
    const out = exportSave(a, AUTOSAVE_SLOT);
    if (!out.ok) throw new Error('Export');
    const b = createMemoryStore();
    const imported = importSave(b, out.text);
    expect(imported.ok).toBe(true);
    expect(listSaves(b).map((m) => m.slot)).toEqual(['game-6250dfb']);
  });

  it('Müll, fremde Dateien und unsichere Speicherplätze werden abgelehnt', () => {
    const b = createMemoryStore();
    expect(importSave(b, 'kein json').ok).toBe(false);
    expect(importSave(b, '{"format":"anderes"}').ok).toBe(false);
    const a = createMemoryStore();
    saveGame(a, 'x', '../evil', 'Böse', state(), 1);
    const out = exportSave(a, 'x');
    if (!out.ok) throw new Error('Export');
    const result = importSave(b, out.text);
    expect(result.ok).toBe(false);
    expect(listSaves(b)).toHaveLength(0);
  });

  it('der Dateiname enthält nur einfache Zeichen', () => {
    expect(exportFileName({ name: 'Größe/Übung: 1', slot: 's', gameSlot: 'g', savedAt: 0, seed: 0, time: 0, balance: 0 })).toBe('ski-sim-Grosse-Ubung-1.json');
    expect(exportFileName({ name: '???', slot: 's', gameSlot: 'g', savedAt: 0, seed: 0, time: 0, balance: 0 })).toBe('ski-sim-spielstand.json');
  });
});
