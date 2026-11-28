// Werkzeug-Kürzel, Tastenbedeutung und Escape/Rechtsklick (keys.ts) mit echter Werkzeug-Maschine und ToolState.
import { describe, expect, it } from 'vitest';
import { ProfileMode, TOOL_KEYS, ToolState, type ToolId } from '../app/view';
import type { Command, CommandResult, Quote } from '../core/commands';
import { createFixtureState } from '../core/testing/fixture';
import { HELD_KEYS } from './input';
import { cancelOrToolOff, doubleClickFinishes, keyAction, PROFILE_KEY } from './keys';
import { ToolController, type ToolHost } from './tool-machine';

const ALL_TOOLS: readonly ToolId[] = ['none', 'lift', 'piste', 'edit', 'hut', 'garage', 'terraform', 'info', 'demolish'];

function createHost(): ToolHost {
  return {
    state: createFixtureState(),
    quote: (): Quote => ({ ok: true, cost: 1000 }),
    execute: (_command: Command): CommandResult => ({ ok: true, id: 'neu-1' }),
  };
}

/** Werkzeugleiste und Werkzeug-Maschine so verbunden wie in index.ts. */
function createTools(): { state: ToolState; controller: ToolController; escape: () => 'cancelled' | 'toolOff' } {
  const state = new ToolState();
  const controller = new ToolController(createHost());
  state.onChange((tool) => controller.setTool(tool));
  return { state, controller, escape: () => cancelOrToolOff(controller, (tool) => state.set(tool)) };
}

describe('Höhenprofil-Taste H', () => {
  it('schaltet bei jedem Werkzeug den Höhenprofil-Modus um (kein Werkzeug-Kürzel)', () => {
    expect(PROFILE_KEY).toBe('KeyH');
    for (const tool of ALL_TOOLS) expect(keyAction('KeyH', tool)).toEqual({ kind: 'profile' });
    expect(Object.keys(TOOL_KEYS)).not.toContain('KeyH');
  });

  it('H ist keine Kamerataste (die gehen nie an keyAction)', () => {
    expect((HELD_KEYS as readonly string[]).includes('KeyH')).toBe(false);
  });

  it('ProfileMode: Umschalten meldet den Zuhörern jede echte Änderung', () => {
    const profile = new ProfileMode();
    const seen: boolean[] = [];
    const off = profile.onChange((on) => seen.push(on));
    expect(profile.active).toBe(false);
    profile.toggle();
    profile.set(true);
    profile.toggle();
    expect(seen).toEqual([true, false]);
    off();
    profile.toggle();
    expect(seen).toEqual([true, false]);
    expect(profile.active).toBe(true);
  });
});

describe('TOOL_KEYS', () => {
  it('nur L, P, B, I wählen Werkzeuge (der Rest liegt im Bau-Menü)', () => {
    expect(TOOL_KEYS).toEqual({
      KeyL: 'lift',
      KeyP: 'piste',
      KeyB: 'edit',
      KeyI: 'info',
    });
  });

  it('jedes Kürzel gehört zu genau einem Werkzeug; Hütte, Garage, Gelände und Abreißen haben keines', () => {
    const tools = Object.values(TOOL_KEYS);
    expect(new Set(tools).size).toBe(tools.length);
    expect([...tools].sort()).toEqual(['edit', 'info', 'lift', 'piste']);
    for (const tool of ALL_TOOLS.filter((t) => !['none', 'edit', 'info', 'lift', 'piste'].includes(t))) {
      expect(tools).not.toContain(tool);
    }
  });

  it('kein Kürzel ist zugleich eine Kamerataste (die gehen nie an keyAction)', () => {
    for (const code of Object.keys(TOOL_KEYS)) expect((HELD_KEYS as readonly string[]).includes(code)).toBe(false);
  });
});

describe('keyAction', () => {
  it('Kürzel wählen das Werkzeug bei jedem aktiven Werkzeug', () => {
    for (const tool of ALL_TOOLS) expect(keyAction('KeyP', tool)).toEqual({ kind: 'tool', tool: 'piste' });
  });

  it('Escape bricht immer ab (auch ohne Werkzeug)', () => {
    for (const tool of ALL_TOOLS) expect(keyAction('Escape', tool)).toEqual({ kind: 'cancel' });
  });

  it('Enter schließt nur Piste und Pistenänderung ab', () => {
    for (const tool of ALL_TOOLS) {
      const expected = tool === 'piste' || tool === 'edit' ? { kind: 'finish' } : null;
      expect(keyAction('Enter', tool)).toEqual(expected);
      expect(keyAction('NumpadEnter', tool)).toEqual(expected);
    }
  });

  it('Rücktaste entfernt nur bei Piste, Lift und Pistenänderung einen Punkt', () => {
    for (const tool of ALL_TOOLS) {
      const expected = ['piste', 'lift', 'edit'].includes(tool) ? { kind: 'undo' } : null;
      expect(keyAction('Backspace', tool)).toEqual(expected);
    }
  });

  it('unbekannte Tasten bleiben unverarbeitet', () => {
    expect(keyAction('KeyZ', 'lift')).toBeNull();
    expect(keyAction('Space', 'none')).toBeNull();
  });
});

describe('doubleClickFinishes', () => {
  it('nur die Piste wird per Doppelklick abgeschlossen', () => {
    expect(ALL_TOOLS.filter(doubleClickFinishes)).toEqual(['piste']);
  });
});

describe('Escape und Rechtsklick (cancelOrToolOff)', () => {
  it('erster Druck verwirft die angefangene Liftstation, zweiter schaltet das Werkzeug aus', () => {
    const { state, controller, escape } = createTools();
    state.set('lift');
    controller.click({ x: 0, z: 100 });
    expect(controller.points).toHaveLength(1);

    expect(escape()).toBe('cancelled');
    expect(controller.points).toEqual([]);
    expect(state.active).toBe('lift');

    expect(escape()).toBe('toolOff');
    expect(state.active).toBe('none');
    expect(controller.tool).toBe('none');
  });

  it('angefangene Piste: erst Punkte weg, dann Werkzeug aus', () => {
    const { state, controller, escape } = createTools();
    state.set('piste');
    controller.click({ x: 0, z: -400 });
    controller.click({ x: 0, z: 0 });
    expect(escape()).toBe('cancelled');
    expect(state.active).toBe('piste');
    expect(escape()).toBe('toolOff');
    expect(state.active).toBe('none');
  });

  it('gewählte Piste beim Bearbeiten: erst Auswahl weg, dann Werkzeug aus', () => {
    const { state, controller, escape } = createTools();
    state.set('edit');
    const piste = createFixtureState().pistes[0];
    expect(piste).toBeDefined();
    const point = piste?.points[1] ?? { x: 0, z: 0 };
    expect(controller.click(point).kind).toBe('progress');
    expect(controller.editing).not.toBeNull();
    expect(escape()).toBe('cancelled');
    expect(controller.editing).toBeNull();
    expect(state.active).toBe('edit');
    expect(escape()).toBe('toolOff');
  });

  it('ohne angefangene Eingabe schaltet schon der erste Druck das Werkzeug aus', () => {
    const { state, escape } = createTools();
    state.set('hut');
    expect(escape()).toBe('toolOff');
    expect(state.active).toBe('none');
  });

  it('ohne Werkzeug bleibt es bei „none“', () => {
    const { state, escape } = createTools();
    expect(escape()).toBe('toolOff');
    expect(state.active).toBe('none');
  });

  it('Werkzeugwechsel per Kürzel verwirft die angefangene Eingabe', () => {
    const { state, controller } = createTools();
    state.set('lift');
    controller.click({ x: 0, z: 100 });
    const action = keyAction('KeyP', state.active);
    if (action?.kind === 'tool') state.set(action.tool);
    expect(state.active).toBe('piste');
    expect(controller.points).toEqual([]);
  });
});
