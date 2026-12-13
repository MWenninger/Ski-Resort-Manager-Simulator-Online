import { describe, expect, it } from 'vitest';
import { boardPrompt, createHintState, HINT_CLOSING_TEXT, HINT_COOLDOWN, nextHints, PROMPT_BOARD_TEXT, PROMPT_KEY } from './lift-hint';

const OPEN = { open: true, closingSoon: false };
const CLOSING = { open: true, closingSoon: true };

describe('Feste Einblendung „E einsteigen“', () => {
  it('zeigt Taste und Liftnamen, solange ein offenes Angebot besteht', () => {
    expect(boardPrompt(OPEN, 'Sessellift 3', false)).toEqual({ key: PROMPT_KEY, text: `${PROMPT_BOARD_TEXT}: Sessellift 3` });
    expect(boardPrompt(OPEN, '', false)).toEqual({ key: PROMPT_KEY, text: PROMPT_BOARD_TEXT });
  });

  it('ohne Angebot, bei geschlossenem Lift und gestürzt keine Einblendung', () => {
    expect(boardPrompt(null, 'Sessellift 3', false)).toBeNull();
    expect(boardPrompt({ open: false, closingSoon: false }, 'Sessellift 3', false)).toBeNull();
    expect(boardPrompt(OPEN, 'Sessellift 3', true)).toBeNull();
  });
});

describe('Meldung „Lift schließt gleich“', () => {
  it('kommt kurz vor Schluss einmal je Annäherung, sonst nie', () => {
    const hint = createHintState();
    expect(nextHints(hint, OPEN, 0.1)).toEqual([]);
    expect(nextHints(hint, CLOSING, 0.1)).toEqual([HINT_CLOSING_TEXT]);
    for (let i = 0; i < 100; i++) expect(nextHints(hint, CLOSING, 0.1)).toEqual([]);
  });

  it('nach dem Verlassen des Bereichs erst nach der Sperrzeit wieder; geschlossen schweigt sie', () => {
    const hint = createHintState();
    expect(nextHints(hint, CLOSING, 0.1)).toEqual([HINT_CLOSING_TEXT]);
    expect(nextHints(hint, null, 0.1)).toEqual([]);
    expect(nextHints(hint, CLOSING, 0.1)).toEqual([]);
    expect(nextHints(hint, CLOSING, HINT_COOLDOWN)).toEqual([HINT_CLOSING_TEXT]);
    expect(nextHints(createHintState(), { open: false, closingSoon: true }, 0.1)).toEqual([]);
  });
});
