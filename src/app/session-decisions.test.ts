// Reine Entscheidungen der Sitzung: Bildrate, Rechenbudget, Zwischenspeichern, Saisonende, Speichern und beenden.
import { describe, expect, it } from 'vitest';
import {
  AUTOSAVE_INTERVAL,
  MIN_FRAME_MS,
  SIM_BUDGET_MS,
  autosaveDue,
  autosaveOnLeave,
  autosaveOnVisibility,
  budgetExceeded,
  frameSecondsSince,
  saveBeforeExit,
  shouldShowSeasonEnd,
  skipFrame,
} from './session-decisions';

describe('Bildrate', () => {
  it('überspringt kein erstes Bild und Bilder nach dem Mindestabstand', () => {
    expect(skipFrame(5, null)).toBe(false);
    expect(skipFrame(1000 + MIN_FRAME_MS, 1000)).toBe(false);
  });
  it('überspringt Bilder, die zu früh kommen', () => {
    expect(skipFrame(1000 + MIN_FRAME_MS - 1, 1000)).toBe(true);
  });
  it('rechnet echte Sekunden seit dem letzten Bild, im ersten Bild 0', () => {
    expect(frameSecondsSince(500, null)).toBe(0);
    expect(frameSecondsSince(1500, 1000)).toBeCloseTo(0.5, 10);
  });
});

describe('Rechenbudget', () => {
  it('bricht nur bei überschrittener Zeit ab', () => {
    expect(budgetExceeded(0, 10, SIM_BUDGET_MS)).toBe(false);
    expect(budgetExceeded(0, 10, SIM_BUDGET_MS + 0.1)).toBe(true);
  });
  it('bricht nach dem letzten Schritt nie ab', () => {
    expect(budgetExceeded(9, 10, 1000)).toBe(false);
    expect(budgetExceeded(0, 1, 1000)).toBe(false);
  });
});

describe('Zwischenspeichern', () => {
  it('ist nach dem Intervall fällig, nicht davor', () => {
    expect(autosaveDue(AUTOSAVE_INTERVAL - 1, 0)).toBe(false);
    expect(autosaveDue(AUTOSAVE_INTERVAL, 0)).toBe(true);
    expect(autosaveDue(10_000 + AUTOSAVE_INTERVAL, 10_000)).toBe(true);
  });
  it('sichert beim Verlassen nur bei Änderungen', () => {
    expect(autosaveOnLeave(true)).toBe(true);
    expect(autosaveOnLeave(false)).toBe(false);
  });
  it('sichert beim Unsichtbarwerden nur bei Änderungen', () => {
    expect(autosaveOnVisibility('hidden', true)).toBe(true);
    expect(autosaveOnVisibility('hidden', false)).toBe(false);
    expect(autosaveOnVisibility('visible', true)).toBe(false);
  });
});

describe('Saisonende und Beenden', () => {
  it('löst das Saisonende nur einmal je offenem Fenster aus', () => {
    expect(shouldShowSeasonEnd(true, false)).toBe(true);
    expect(shouldShowSeasonEnd(true, true)).toBe(false);
    expect(shouldShowSeasonEnd(false, false)).toBe(false);
  });
  it('speichert vor „Speichern und beenden“ bei Änderungen oder fehlendem eigenem Spielstand', () => {
    expect(saveBeforeExit(true, true)).toBe(true);
    expect(saveBeforeExit(false, false)).toBe(true);
    expect(saveBeforeExit(false, true)).toBe(false);
  });
});
