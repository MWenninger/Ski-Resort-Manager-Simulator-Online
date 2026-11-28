import { describe, expect, it } from 'vitest';
import { focusStepForKey, nextFocusIndex } from './dialog-keys';

describe('Tastatur in Fenstern', () => {
  it('Pfeiltasten und Tab wechseln den Knopf mit Umlauf', () => {
    expect(nextFocusIndex(0, 1, 2)).toBe(1);
    expect(nextFocusIndex(1, 1, 2)).toBe(0);
    expect(nextFocusIndex(0, -1, 3)).toBe(2);
    // Nichts fokussiert: vorwärts auf den ersten, rückwärts auf den letzten Knopf.
    expect(nextFocusIndex(-1, 1, 3)).toBe(0);
    expect(nextFocusIndex(-1, -1, 3)).toBe(2);
    expect(nextFocusIndex(0, 1, 0)).toBe(-1);
  });

  it('ordnet Tasten einer Richtung zu', () => {
    expect(focusStepForKey('ArrowLeft', false)).toBe(-1);
    expect(focusStepForKey('ArrowUp', false)).toBe(-1);
    expect(focusStepForKey('ArrowRight', false)).toBe(1);
    expect(focusStepForKey('ArrowDown', false)).toBe(1);
    expect(focusStepForKey('Tab', false)).toBe(1);
    expect(focusStepForKey('Tab', true)).toBe(-1);
    expect(focusStepForKey('Enter', false)).toBeNull();
    expect(focusStepForKey('a', false)).toBeNull();
  });
});
