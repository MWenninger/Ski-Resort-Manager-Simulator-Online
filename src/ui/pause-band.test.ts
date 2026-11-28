import { describe, expect, it } from 'vitest';
import { GAME_SPEEDS } from '../core/state';
import { OPEN_SECONDS } from '../core/day';
import { PAUSE_BAND_START_TEXT, PAUSE_BAND_TEXT, pauseBandText, pauseBandVisible } from './pause-band';
import { isSectionCollapsed, setSectionCollapsed } from './picker-collapse';

describe('Pause-Band', () => {
  it('erscheint genau bei Tempo 0', () => {
    expect(pauseBandVisible(0)).toBe(true);
    for (const speed of GAME_SPEEDS.filter((s) => s !== 0)) expect(pauseBandVisible(speed)).toBe(false);
  });
});

describe('Pause-Band-Text', () => {
  it('ein frisches Spiel sagt, wie man startet; später steht „Fortsetzen“', () => {
    expect(pauseBandText(OPEN_SECONDS)).toBe(PAUSE_BAND_START_TEXT);
    expect(PAUSE_BAND_START_TEXT).toContain('zum Start');
    expect(pauseBandText(OPEN_SECONDS + 600)).toBe(PAUSE_BAND_TEXT);
  });
});

describe('Einklappen der Bereiche', () => {
  it('ist standardmäßig aufgeklappt und merkt sich den Zustand', () => {
    expect(isSectionCollapsed('test-bereich')).toBe(false);
    setSectionCollapsed('test-bereich', true);
    expect(isSectionCollapsed('test-bereich')).toBe(true);
    setSectionCollapsed('test-bereich', false);
    expect(isSectionCollapsed('test-bereich')).toBe(false);
  });
});
