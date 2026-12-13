// Einführung: welcher Schritt dran ist, ergibt sich aus dem Zustand.
import { describe, expect, it } from 'vitest';
import type { ToolId } from '../app/view';
import { INTRO_STEPS, introStepIndex, TOOL_HINTS } from './intro-steps';

const lift = { id: 'l', top: { x: 0, z: 0 }, bottom: { x: 0, z: 300 } };
const attached = { points: [{ x: 10, z: 5 }, { x: 0, z: 300 }] };
const loose = { points: [{ x: 500, z: 500 }, { x: 0, z: 300 }] };
const make = (lifts: number, pistes: readonly { points: { x: number; z: number }[] }[]) => ({
  lifts: new Array(lifts).fill(lift) as never[],
  pistes: pistes as never[],
});

describe('Einführung', () => {
  it('führt vom Lift über die Piste zum Abschluss', () => {
    expect(introStepIndex(make(0, []))).toBe(0);
    expect(introStepIndex(make(1, []))).toBe(1);
    expect(introStepIndex(make(1, [attached]))).toBe(2);
    expect(INTRO_STEPS).toHaveLength(3);
  });

  it('ein Lift fehlt wieder: es geht zurück zu Schritt 1 (Zustand entscheidet)', () => {
    expect(introStepIndex(make(0, [attached, attached]))).toBe(0);
  });

  it('eine Piste ohne Anschluss an die Bergstation beendet Schritt 2 nicht', () => {
    expect(introStepIndex(make(1, [loose]))).toBe(1);
    expect(introStepIndex(make(1, [loose, attached]))).toBe(2);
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
