import { describe, expect, it } from 'vitest';
import { formatSignedMoney, summarizeLastHour } from './stats';

describe('summarizeLastHour', () => {
  it('rechnet Tickets und Betrieb auf eine Spielstunde, Bau und Abriss zählen nicht', () => {
    const history = [
      { time: 100, amount: -5000, reason: 'construction' as const },
      { time: 2400, amount: 450, reason: 'tickets' as const },
      { time: 2400, amount: -20, reason: 'operation' as const },
      { time: 6000, amount: 900, reason: 'tickets' as const },
      { time: 6000, amount: 700, reason: 'demolition' as const },
    ];
    // Fenster 3600 s: nur Einträge ab 2400
    expect(summarizeLastHour(history, 6000)).toEqual({ income: 1350, expenses: 20 });
  });

  it('rechnet kurze Zeiträume auf eine Stunde hoch', () => {
    const history = [{ time: 1000, amount: 100, reason: 'tickets' as const }];
    // 1200 s seit der ersten Buchung: Faktor 3
    expect(summarizeLastHour(history, 2200).income).toBe(300);
  });

  it('liefert 0 bei leerer Historie', () => {
    expect(summarizeLastHour([], 10)).toEqual({ income: 0, expenses: 0 });
  });
});

describe('formatSignedMoney', () => {
  it('setzt Vorzeichen', () => {
    expect(formatSignedMoney(-612000)).toBe(`−${(612000).toLocaleString('de-DE')} €`);
    expect(formatSignedMoney(1200)).toBe(`+${(1200).toLocaleString('de-DE')} €`);
    expect(formatSignedMoney(0)).toBe('0 €');
    expect(formatSignedMoney(0.2)).toBe('0 €');
  });
});
