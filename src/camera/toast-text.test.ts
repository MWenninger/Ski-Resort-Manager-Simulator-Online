import { describe, expect, it } from 'vitest';
import { builtToastText, costToastText, demolishedToastText } from './toast-text';

describe('Texte der Bau-Meldung', () => {
  it('Gebaut: Name mit Preis und Minuszeichen', () => {
    expect(builtToastText('Sessellift 2', 130000)).toBe('Gebaut: Sessellift 2 (−130.000 €)');
  });

  it('ohne Kosten steht nur der Name da', () => {
    expect(builtToastText('Rot 3', 0)).toBe('Gebaut: Rot 3');
    expect(costToastText('Geändert', 'Rot 3', 0)).toBe('Geändert: Rot 3');
  });

  it('Abriss nennt die Erstattung mit Pluszeichen', () => {
    expect(demolishedToastText('Hütte 1', 6250)).toBe('Abgerissen: Hütte 1 (+6.250 €)');
    expect(demolishedToastText('Garage 1', 0)).toBe('Abgerissen: Garage 1');
  });
});
