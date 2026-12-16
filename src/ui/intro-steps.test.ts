// Einführung: welcher Schritt dran ist, ergibt sich aus dem Zustand.
import { describe, expect, it } from 'vitest';
import type { ToolId } from '../app/view';
import { INTRO_STEPS, introStepIndex, introStorageKey, TOOL_HINTS } from './intro-steps';

const lift = { id: 'l', top: { x: 0, z: 0 }, bottom: { x: 0, z: 300 } };
const attached = { points: [{ x: 10, z: 5 }, { x: 0, z: 300 }] };
const loose = { points: [{ x: 500, z: 500 }, { x: 0, z: 300 }] };
const make = (lifts: number, pistes: readonly { points: { x: number; z: number }[] }[]) => ({
  lifts: new Array(lifts).fill(lift) as never[],
  pistes: pistes as never[],
});

const at = (lifts: number, pistes: readonly { points: { x: number; z: number }[] }[], tool: ToolId = 'none', started = false) =>
  introStepIndex({ state: make(lifts, pistes), tool, started });

describe('Schnell-Einführung', () => {
  it('führt in fünf Schritten über Lift wählen, Lift setzen, Piste, Start zum Fahren', () => {
    expect(at(0, [])).toBe(0);
    expect(at(0, [], 'lift')).toBe(1);
    expect(at(1, [], 'lift')).toBe(2);
    expect(at(1, [attached])).toBe(3);
    expect(at(1, [attached], 'none', true)).toBe(4);
    expect(INTRO_STEPS).toHaveLength(5);
  });

  it('läuft das Spiel schon vorher, überspringt sie den Start', () => {
    expect(at(1, [attached], 'piste', true)).toBe(4);
    expect(at(0, [], 'none', true)).toBe(0);
  });

  it('ein Lift fehlt wieder: es geht zurück zu Schritt 1 (Zustand entscheidet)', () => {
    expect(at(0, [attached, attached])).toBe(0);
  });

  it('eine Piste ohne Anschluss an die Bergstation beendet den Pistenschritt nicht', () => {
    expect(at(1, [loose])).toBe(2);
    expect(at(1, [loose, attached])).toBe(3);
  });

  it('kurz: je Schritt höchstens zwei Sätze; der Speicherschlüssel hängt am Seed', () => {
    for (const step of INTRO_STEPS) expect(step.text.split('. ').length).toBeLessThanOrEqual(2);
    expect(introStorageKey(0xa11f201a)).toBe('ski-sim:intro-done:a11f201a');
    expect(introStorageKey(1)).not.toBe(introStorageKey(2));
  });

  it('jedes Bau-Werkzeug hat einen Hinweis, „none“ keinen', () => {
    const tools: ToolId[] = ['lift', 'piste', 'edit', 'hut', 'garage', 'terraform', 'land', 'info', 'demolish', 'drive'];
    for (const tool of tools) expect(TOOL_HINTS[tool]).toBeTruthy();
    expect(TOOL_HINTS.none).toBeNull();
  });

  it('ein Satz je Hinweis, ohne Tastatur-Aufzählung des Bau-Labels; Info nennt auch die Garage', () => {
    for (const text of Object.values(TOOL_HINTS)) {
      if (text === null) continue;
      // genau ein Schlusspunkt am Ende, keine zweiten Sätze
      expect(text.endsWith('.')).toBe(true);
      expect(text.slice(0, -1)).not.toMatch(/\. /);
      expect(text).not.toMatch(/^Klick:/);
    }
    expect(TOOL_HINTS.info).toContain('Garage');
  });
});
