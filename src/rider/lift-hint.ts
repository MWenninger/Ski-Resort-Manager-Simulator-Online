// Hinweise an den Stationen (rein): die feste Einblendung „E einsteigen“ (inzwischen: nur auf der Rampe, solange
// man dort steht) und die Meldung „Lift schließt gleich“ (einmal je Annäherung, danach frühestens nach `HINT_COOLDOWN` Sekunden).

/** Frühester Abstand (echte Sekunden) zwischen zwei Meldungen „Lift schließt gleich“. */
export const HINT_COOLDOWN = 4;

/** Taste und Text der festen Einblendung. */
export const PROMPT_KEY = 'E';
export const PROMPT_BOARD_TEXT = 'einsteigen';
export const HINT_CLOSING_TEXT = 'Lift schließt gleich';

/** Merker der Meldungen (ändert sich je Aufruf von `nextHints`). */
export interface HintState {
  /** Für das aktuelle Angebot wurde schon gemeldet. */
  shown: boolean;
  /** Verbleibende Sperrzeit (echte Sekunden). */
  cooldown: number;
}

export function createHintState(): HintState {
  return { shown: false, cooldown: 0 };
}

/** Das Angebot, soweit Hinweis und Einblendung es brauchen (Teil von `BoardingOffer`). */
export interface HintOffer {
  readonly open: boolean;
  readonly closingSoon: boolean;
}

/**
 * Ein Aufruf im Takt der Ansicht: `offer` ist das Angebot an der Stelle des Fahrers (null = kein Einstiegsbereich), `dt` die
 * vergangene echte Zeit. Gibt die Meldungen zurück, die jetzt erscheinen sollen (meist keine): nur „Lift schließt gleich“, das
 * Einsteigen selbst zeigt die feste Einblendung (`boardPrompt`).
 */
export function nextHints(hint: HintState, offer: HintOffer | null, dt: number): string[] {
  hint.cooldown = Math.max(0, hint.cooldown - Math.max(0, dt));
  if (!offer) {
    hint.shown = false;
    return [];
  }
  if (hint.shown || hint.cooldown > 0 || !offer.open || !offer.closingSoon) return [];
  hint.shown = true;
  hint.cooldown = HINT_COOLDOWN;
  return [HINT_CLOSING_TEXT];
}

/**
 * Feste Einblendung für das Angebot `offer` am Lift `liftName`: Taste und Text, solange eingestiegen werden kann; null ohne Angebot,
 * bei geschlossenem Lift, während der Fahrt, nach einem Sturz und in der Pause.
 */
export function boardPrompt(
  offer: HintOffer | null,
  liftName: string,
  blocked: boolean,
): { readonly key: string; readonly text: string } | null {
  if (!offer || !offer.open || blocked) return null;
  return { key: PROMPT_KEY, text: liftName === '' ? PROMPT_BOARD_TEXT : `${PROMPT_BOARD_TEXT}: ${liftName}` };
}
