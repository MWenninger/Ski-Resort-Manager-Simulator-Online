import { describe, expect, it } from 'vitest';
import { createParking } from '../core/parking';
import { createFixtureGame } from '../core/testing/fixture';
import { arrivalsLimits, LIFT_ARRIVALS_FACTOR, type ArrivalsLimits } from '../economy/demand';
import { arrivalsLine, arrivalsResult, arrivalsRows, formatFactor } from './arrivals-text';

function limitsOf(change: (s: ReturnType<typeof createFixtureGame>['state']) => void): ArrivalsLimits {
  const game = createFixtureGame();
  game.state.economy.ticketPrice = 60;
  game.state.satisfaction = 75;
  change(game.state);
  return arrivalsLimits(game.state);
}

describe('arrivalsLine: Sichtbarkeit', () => {
  it('ist ausgeblendet, wenn die Liste der Bremsen leer ist', () => {
    const limits: ArrivalsLimits = { ...limitsOf(() => {}), limiters: [] };
    const line = arrivalsLine(limits);
    expect(line.visible).toBe(false);
    expect(line.value).toBe('');
  });

  it('ist ausgeblendet, wenn Lift und Piste ausgeglichen sind und alle Faktoren hoch genug', () => {
    const limits = limitsOf((s) => {
      const piste = s.pistes[0]!;
      const lift = s.lifts[0]!;
      // drei Pisten (blau, rot, schwarz) mit zusammen etwa 5 % mehr Pistenseite als Liftseite
      const wanted = 1.05 * LIFT_ARRIVALS_FACTOR * lift.capacityPerMinute * 60;
      const per = arrivalsLimits(s).pisteLimit;
      const width = (piste.width * wanted) / per / 3;
      s.pistes.length = 0;
      for (const difficulty of ['blue', 'red', 'black'] as const) s.pistes.push({ ...piste, id: `p-${difficulty}`, difficulty, width });
    });
    expect(limits.limiters).toEqual([]);
    expect(arrivalsLine(limits).visible).toBe(false);
  });

  it('zeigt den Parkplatz mit Zielwert und Tooltip zur Abhilfe', () => {
    const limits = limitsOf((s) => {
      s.parking = createParking({ x: 0, z: 400 });
      s.parking.capacity = 5;
    });
    const line = arrivalsLine(limits);
    expect(line.visible).toBe(true);
    expect(line.value).toBe('Parkplatz');
    expect(line.label).toBe(`Andrang: ${Math.round(limits.target)} Gäste/Std. begrenzt durch`);
    expect(line.title).toContain('Parkplatz ausbauen');
  });

  it('zeigt höchstens zwei Gründe in der Zeile, alle im Tooltip', () => {
    const base = limitsOf(() => {});
    const line = arrivalsLine({ ...base, limiters: ['piste', 'price', 'satisfaction'] });
    expect(line.value).toBe('Pistenlänge, Ticketpreis');
    expect(line.title.split('\n')).toHaveLength(3);
  });

  it('zeigt „kein Zubringer-Lift“ bei Andrang 0', () => {
    const limits = limitsOf((s) => {
      s.lifts[0]!.feeder = false;
    });
    const line = arrivalsLine(limits);
    expect(line.visible).toBe(true);
    expect(line.value).toBe('kein Zubringer-Lift');
    expect(line.label).toBe('Andrang: 0 Gäste/Std. begrenzt durch');
  });

  it('zeigt eine klar engste Mengen-Bremse und einen schwachen Faktor, aber keinen Schwierigkeitsgrad', () => {
    const limits = limitsOf((s) => {
      s.economy.ticketPrice = 150;
      s.difficulty = 'hard';
    });
    const line = arrivalsLine(limits);
    expect(line.visible).toBe(true);
    expect(line.value).toContain('Ticketpreis');
    expect(line.value).not.toContain('Schwierigkeit');
  });
});

describe('arrivalsRows', () => {
  it('führt alle Bremsen und Faktoren in Rechenreihenfolge und markiert die Bremse', () => {
    const limits = limitsOf((s) => {
      s.parking = createParking({ x: 0, z: 400 });
      s.parking.capacity = 5;
    });
    const rows = arrivalsRows(limits);
    expect(rows.map((r) => r.label)).toEqual([
      'Liftkapazität',
      'Pistenlänge (angebunden)',
      'Zubringer-Lift',
      'Faktor Pistenvielfalt',
      'Faktor Ticketpreis',
      'Faktor Zufriedenheit',
      'Faktor Pistenpflege',
      'Faktor Schwierigkeitsgrad',
      'Parkplatz',
      'Höchstandrang',
    ]);
    expect(rows.filter((r) => r.limiting).map((r) => r.label)).toEqual(['Parkplatz']);
    expect(rows.find((r) => r.label === 'Höchstandrang')?.value).toBe(`${(2400).toLocaleString('de-DE')}/Std.`);
    expect(arrivalsResult(limits)).toBe(`${Math.round(limits.target)}/Std.`);
  });

  it('schreibt „kein Parkplatz“ ohne Parkplatz und Faktoren mit Komma', () => {
    const rows = arrivalsRows(limitsOf(() => {}));
    expect(rows.find((r) => r.label === 'Parkplatz')?.value).toBe('kein Parkplatz');
    expect(formatFactor(0.875)).toBe('×0,88');
  });
});
