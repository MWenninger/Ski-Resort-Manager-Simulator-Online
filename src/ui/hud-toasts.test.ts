// Tabelle Ereignis → HUD-Meldung (hud-toasts.ts): Texte, Art und Auffrischen, ohne DOM.
import { describe, expect, it } from 'vitest';
import type { EventOf } from '../core/events';
import type { GameState, Hut } from '../core/state';
import { DEMOLISHED_NAMES, HUD_TOAST_TEXTS } from './hud-toasts';
import { formatSignedMoney } from './stats';

// Die Texte lesen nur die Hütten; ein kleiner Ausschnitt des Zustands genügt.
const state = { huts: [{ id: 'h1', type: 'summit' } as Hut] } as unknown as GameState;

describe('HUD-Meldungen je Ereignis', () => {
  it('Ausgaben tragen das Vorzeichen minus und die Art „minus“', () => {
    const toast = HUD_TOAST_TEXTS.liftBuilt({ type: 'liftBuilt', liftId: 'l1', cost: 130_000 } as EventOf<'liftBuilt'>, state);
    expect(toast).toEqual({ text: `${formatSignedMoney(-130_000)} Lift gebaut`, kind: 'minus' });
  });

  it('ein Landkauf meldet den Betrag als Ausgabe', () => {
    const toast = HUD_TOAST_TEXTS.landBought({ type: 'landBought', blockId: '0,3', cost: 80_000 } as EventOf<'landBought'>, state);
    expect(toast).toEqual({ text: `${formatSignedMoney(-80_000)} Land gekauft`, kind: 'minus' });
  });

  it('die Hütte nennt den Typ aus dem Zustand, fehlt sie, steht „Hütte“', () => {
    const known = HUD_TOAST_TEXTS.hutBuilt({ type: 'hutBuilt', hutId: 'h1', cost: 1000 } as EventOf<'hutBuilt'>, state);
    expect(known?.text).toContain('Gipfelrestaurant');
    const unknown = HUD_TOAST_TEXTS.hutBuilt({ type: 'hutBuilt', hutId: 'x', cost: 1000 } as EventOf<'hutBuilt'>, state);
    expect(unknown?.text).toContain('Hütte gebaut');
  });

  it('eine kostenlose Pistenänderung ist nur ein Hinweis ohne Betrag', () => {
    const toast = HUD_TOAST_TEXTS.pisteEdited({ type: 'pisteEdited', pisteId: 'p1', cost: 0 } as EventOf<'pisteEdited'>, state);
    expect(toast).toEqual({ text: 'Piste geändert', kind: 'info' });
  });

  it('Verkauf und Abriss sind Einnahmen („plus“)', () => {
    const sold = HUD_TOAST_TEXTS.catSold({ type: 'catSold', garageId: 'g1', refund: 5000, cats: 1 } as EventOf<'catSold'>, state);
    expect(sold).toEqual({ text: `${formatSignedMoney(5000)} Raupe verkauft`, kind: 'plus' });
    const gone = HUD_TOAST_TEXTS.demolished({ type: 'demolished', targetId: 'h1', kind: 'hut', refund: 2500 } as EventOf<'demolished'>, state);
    expect(gone).toEqual({ text: `${formatSignedMoney(2500)} Hütte abgerissen`, kind: 'plus' });
  });

  it('Pistenpflege ohne Piste gibt keine Meldung, sonst einen Hinweis ohne Auffrischen', () => {
    expect(HUD_TOAST_TEXTS.pistesGroomed({ type: 'pistesGroomed', pistes: 0, meters: 0 } as EventOf<'pistesGroomed'>, state)).toBeNull();
    const toast = HUD_TOAST_TEXTS.pistesGroomed({ type: 'pistesGroomed', pistes: 2, meters: 1200 } as EventOf<'pistesGroomed'>, state);
    expect(toast?.kind).toBe('info');
    expect(toast?.refresh).toBe(false);
  });

  it('jede Anlagenart hat einen Namen für „abgerissen“', () => {
    expect(Object.keys(DEMOLISHED_NAMES).sort()).toEqual(['garage', 'hotel', 'hut', 'lift', 'parking', 'piste']);
  });
});
