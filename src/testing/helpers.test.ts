import { describe, expect, it } from 'vitest';
import { createFixtureGame } from '../core/testing/fixture';
import { countEvents, createFullableStore, createMemoryStore, recordEvents, registerModules, roundTripState, runSeconds, runUntil, stepUntil } from './helpers';
import { appendLine, env, listFiles, nodeFs } from './node';

describe('Test-Hilfen', () => {
  it('Speicher: Lesen, Schreiben, Entfernen, Schlüsselliste', () => {
    const store = createMemoryStore();
    store.setItem('a', '1');
    store.setItem('b', '2');
    expect(store.getItem('a')).toBe('1');
    expect(store.length).toBe(2);
    store.removeItem('a');
    expect(store.getItem('a')).toBeNull();
    expect(store.key(0)).toBe('b');
  });

  it('voller Speicher wirft erst nach full = true, Lesen geht weiter', () => {
    const store = createFullableStore();
    store.setItem('a', '1');
    store.full = true;
    expect(() => store.setItem('b', '2')).toThrow('QuotaExceededError');
    expect(store.getItem('a')).toBe('1');
  });

  it('Vorspulen: Sekunden, Zielzeit und Bedingung', () => {
    const game = createFixtureGame();
    const start = game.state.time;
    runSeconds(game, 10);
    expect(game.state.time).toBe(start + 10);
    runUntil(game, start + 25);
    expect(game.state.time).toBe(start + 25);
    runUntil(game, start + 5);
    expect(game.state.time).toBe(start + 25);
    stepUntil(game, () => game.state.time >= start + 30);
    expect(game.state.time).toBe(start + 30);
    stepUntil(game, () => false, 3);
    expect(game.state.time).toBe(start + 33);
  });

  it('Module: Anmeldung in Tick-Reihenfolge, auch bei vertauschten Namen; doppelte Anmeldung wird abgelehnt', () => {
    const game = createFixtureGame();
    registerModules(game, 'economy', 'resort');
    expect(game.execute({ type: 'setTicketPrice', price: 30 }).ok).toBe(true);
    expect(() => registerModules(game, 'resort')).toThrow();
  });

  it('Ereignisse aufzeichnen und zählen', () => {
    const game = createFixtureGame();
    const events = recordEvents(game);
    game.execute({ type: 'setSpeed', speed: 3 });
    expect(countEvents(events, 'speedChanged')).toBe(1);
  });

  it('Speichern und Laden gibt einen gleichen Zustand zurück', () => {
    const game = createFixtureGame();
    runSeconds(game, 5);
    expect(JSON.stringify(roundTripState(game.state))).toBe(JSON.stringify(game.state));
  });
});

describe('Node-Hilfen', () => {
  it('env, Dateien und Anhängen (außerhalb von Node ohne Wirkung)', () => {
    expect(env('SKI_SIM_DIESE_VARIABLE_GIBT_ES_NICHT')).toBeUndefined();
    if (!nodeFs()) return;
    expect(listFiles('src/testing', (name) => name.endsWith('.ts')).some((p) => p.endsWith('/helpers.ts'))).toBe(true);
    const path = 'tmp/qa/helpers-probe.txt';
    nodeFs()?.mkdirSync('tmp/qa', { recursive: true });
    nodeFs()?.writeFileSync(path, '');
    appendLine(path, 'eins');
    appendLine(path, 'zwei');
    expect(nodeFs()?.readFileSync(path, 'utf8')).toBe('eins\nzwei\n');
  });
});
