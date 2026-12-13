// Hilfetexte: Tasten in {…} werden zu Marken, der übrige Inhalt bleibt unverändert.
import { describe, expect, it } from 'vitest';
import { HELP_SECTIONS, parseHelpText, plainHelpText } from './help-panel';

describe('Hilfetext', () => {
  it('zerlegt Text und Tasten in der Reihenfolge', () => {
    expect(parseHelpText('{Escape} bricht ab, {Q} und {E} drehen')).toEqual([
      { kind: 'key', text: 'Escape' },
      { kind: 'text', text: ' bricht ab, ' },
      { kind: 'key', text: 'Q' },
      { kind: 'text', text: ' und ' },
      { kind: 'key', text: 'E' },
      { kind: 'text', text: ' drehen' },
    ]);
  });

  it('Text ohne Klammern bleibt ein Stück', () => {
    expect(parseHelpText('Mausrad (zum Mauszeiger hin)')).toEqual([{ kind: 'text', text: 'Mausrad (zum Mauszeiger hin)' }]);
    expect(parseHelpText('')).toEqual([]);
  });

  it('plainHelpText entfernt nur die Klammern', () => {
    expect(plainHelpText('{L} Lift, {P} Piste')).toBe('L Lift, P Piste');
  });

  it('jeder Abschnitt hat einen Titel und Inhalt; Klammern sind in allen Texten paarig', () => {
    for (const section of HELP_SECTIONS) {
      expect(section.title.length).toBeGreaterThan(0);
      const texts = [...(section.items ?? []), ...(section.table ?? []).flatMap(([a, b]) => [a, b])];
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) {
        expect((text.match(/\{/g) ?? []).length).toBe((text.match(/\}/g) ?? []).length);
        expect(plainHelpText(text)).not.toMatch(/[{}]/);
      }
    }
  });

  it('die Steuerungstabelle markiert die Tastenkürzel (Werkzeuge, Escape, Leertaste)', () => {
    const control = HELP_SECTIONS.find((section) => section.title === 'Steuerung');
    const keys = (control?.table ?? []).flatMap(([, how]) => parseHelpText(how).filter((part) => part.kind === 'key').map((part) => part.text));
    for (const expected of ['WASD', 'Q', 'E', 'T', 'F', 'L', 'P', 'B', 'I', 'H', 'Escape', 'Enter', 'Rücktaste', 'Leertaste']) {
      expect(keys).toContain(expected);
    }
  });

  it('der Abschnitt „Fahren“ nennt die Fahrtasten und erwähnt die Taste G nicht mehr', () => {
    const drive = HELP_SECTIONS.find((section) => section.title === 'Fahren');
    expect(drive).toBeDefined();
    const texts = (drive?.table ?? []).flatMap(([a, b]) => [a, b]);
    const keys = texts.flatMap((text) => parseHelpText(text).filter((part) => part.kind === 'key').map((part) => part.text));
    for (const expected of ['A', 'D', 'S', 'W', 'E', 'R', 'M', 'Umschalt', 'Leertaste', 'Escape']) expect(keys).toContain(expected);
    expect(keys).not.toContain('G');
    expect(texts.join(' ')).toContain('Werkzeug „Fahren“');
  });

  it('keine Hilfe nennt die Taste G', () => {
    for (const section of HELP_SECTIONS) {
      const texts = [...(section.items ?? []), ...(section.table ?? []).flatMap(([a, b]) => [a, b])];
      for (const text of texts) {
        expect(plainHelpText(text)).not.toMatch(/Taste G(?![\p{L}])/u);
        expect(parseHelpText(text).filter((part) => part.kind === 'key').map((part) => part.text)).not.toContain('G');
      }
    }
  });
});
