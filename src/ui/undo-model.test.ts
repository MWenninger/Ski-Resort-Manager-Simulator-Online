import { describe, expect, it } from 'vitest';
import { isUndoKey, undoButtonModel, undoToastText } from './undo-model';

describe('Rückgängig-Knopf (rein)', () => {
  it('ist nur sichtbar, wenn die Prüfung ok ist, und nennt die Erstattung im Tooltip', () => {
    expect(undoButtonModel({ ok: false, cost: 0, reason: 'Nichts zum Rückgängigmachen' })).toEqual({ visible: false, title: '', refund: 0 });
    const model = undoButtonModel({ ok: true, cost: -130_000 });
    expect(model.visible).toBe(true);
    expect(model.refund).toBe(130_000);
    expect(model.title).toContain('130.000');
    expect(model.title).toContain('Strg+Z');
  });

  it('Meldung mit Betrag', () => {
    expect(undoToastText(130_000)).toBe('Rückgängig: +130.000 € zurück');
    expect(undoToastText(0)).toBe('Rückgängig');
  });

  it('Strg/Cmd+Z, aber nicht mit Umschalt oder Alt und nicht ohne Strg', () => {
    const base = { code: 'KeyZ', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
    expect(isUndoKey({ ...base, ctrlKey: true })).toBe(true);
    expect(isUndoKey({ ...base, metaKey: true })).toBe(true);
    expect(isUndoKey(base)).toBe(false);
    expect(isUndoKey({ ...base, ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isUndoKey({ ...base, ctrlKey: true, code: 'KeyY' })).toBe(false);
  });
});
