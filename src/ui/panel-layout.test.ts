import { describe, expect, it } from 'vitest';
import { PANEL_IDS, PANEL_SIDE, panelsOnSide, panelsToClose, pickerVisible } from './panel-layout';

describe('Fenster-Aufteilung', () => {
  it('Bilanz, Bank und Pisten docken links an, das Info-Fenster rechts', () => {
    expect(PANEL_SIDE.day).toBe('left');
    expect(PANEL_SIDE.loan).toBe('left');
    expect(PANEL_SIDE.pisteTypes).toBe('left');
    expect(PANEL_SIDE.info).toBe('right');
  });

  it('jedes Fenster hat genau eine Seite', () => {
    expect(panelsOnSide('left').length + panelsOnSide('right').length).toBe(PANEL_IDS.length);
    expect(panelsOnSide('left')).toEqual(['day', 'loan', 'pisteTypes']);
    expect(panelsOnSide('right')).toEqual(['info']);
  });

  it('öffnet sich ein Fenster, schließen alle anderen (auch auf der anderen Seite), nie das eigene', () => {
    expect(panelsToClose('day', PANEL_IDS)).toEqual(['loan', 'pisteTypes', 'info']);
    expect(panelsToClose('info', PANEL_IDS)).toEqual(['day', 'loan', 'pisteTypes']);
  });

  it('panelsToClose ignoriert Doppelte und liefert bei nur dem eigenen Fenster nichts', () => {
    expect(panelsToClose('loan', ['loan', 'day', 'day'])).toEqual(['day']);
    expect(panelsToClose('loan', ['loan'])).toEqual([]);
    expect(panelsToClose('loan', [])).toEqual([]);
  });
});

describe('Auswahlfenster und Info-Fenster', () => {
  it('das Auswahlfenster erscheint nur beim eigenen Werkzeug', () => {
    expect(pickerVisible('lift', ['lift'], false)).toBe(true);
    expect(pickerVisible('piste', ['piste', 'edit'], false)).toBe(true);
    expect(pickerVisible('edit', ['piste', 'edit'], false)).toBe(true);
    expect(pickerVisible('hut', ['lift'], false)).toBe(false);
    expect(pickerVisible('none', ['terraform'], false)).toBe(false);
  });

  it('solange das Info-Fenster offen ist, ist kein Auswahlfenster sichtbar', () => {
    expect(pickerVisible('lift', ['lift'], true)).toBe(false);
    expect(pickerVisible('terraform', ['terraform'], true)).toBe(false);
  });
});
