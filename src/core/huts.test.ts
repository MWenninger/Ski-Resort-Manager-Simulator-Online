import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HUT_TYPE,
  HUT_DAY_HOURS,
  HUT_TYPES,
  hutClearingRadius,
  hutCost,
  hutDailyProfit,
  hutIsFull,
  hutMaxLevel,
  hutOperatingCostPerHour,
  hutSeats,
  hutSpend,
  hutStayRange,
  hutTypeById,
  hutTypeRule,
  hutUpgradeCost,
  hutUpgradeSeats,
  hutValue,
  totalHutOperatingCostPerHour,
} from './huts';
import { hutName } from './names';

describe('Hüttentypen: Werte', () => {
  it('nur Berghütte und Gipfelrestaurant mit den bestätigten Werten', () => {
    expect([...HUT_TYPES]).toEqual(['lodge', 'summit']);
    expect(DEFAULT_HUT_TYPE).toBe('lodge');
    expect(hutCost('lodge')).toBe(150_000);
    expect(hutOperatingCostPerHour('lodge')).toBe(300);
    expect(hutSpend('lodge')).toBe(15);
    expect(hutStayRange('lodge')).toEqual([15 * 60, 30 * 60]);
    expect(hutCost('summit')).toBe(600_000);
    expect(hutOperatingCostPerHour('summit')).toBe(900);
    expect(hutSpend('summit')).toBe(30);
    expect(hutStayRange('summit')).toEqual([30 * 60, 45 * 60]);
  });

  it('Sitzplätze: Berghütte 40 / 80 / 120, Gipfelrestaurant fest 120', () => {
    expect([1, 2, 3].map((level) => hutSeats('lodge', level))).toEqual([40, 80, 120]);
    expect(hutSeats('lodge')).toBe(40);
    expect(hutSeats('summit', 1)).toBe(120);
    expect(hutMaxLevel('lodge')).toBe(3);
    expect(hutMaxLevel('summit')).toBe(1);
    // Ungültige Stufen werden auf den gültigen Bereich begrenzt.
    expect(hutSeats('lodge', 0)).toBe(40);
    expect(hutSeats('lodge', 9)).toBe(120);
    expect(hutSeats('summit', 3)).toBe(120);
  });

  it('Ausbau: 100.000 € je Stufe, +40 Plätze, Betrieb steigt je Stufe; das Gipfelrestaurant ist nicht ausbaubar', () => {
    expect(hutUpgradeCost('lodge')).toBe(100_000);
    expect(hutUpgradeSeats('lodge', 1)).toBe(40);
    expect(hutUpgradeSeats('lodge', 2)).toBe(40);
    expect(hutUpgradeSeats('lodge', 3)).toBe(0);
    expect([1, 2, 3].map((level) => hutOperatingCostPerHour('lodge', level))).toEqual([300, 450, 600]);
    expect(hutUpgradeCost('summit')).toBe(0);
    expect(hutUpgradeSeats('summit', 1)).toBe(0);
  });

  it('investierte Summe: Bau plus Ausbauten (Grundlage der Abriss-Erstattung)', () => {
    expect(hutValue({ type: 'lodge', level: 1 })).toBe(150_000);
    expect(hutValue({ type: 'lodge', level: 2 })).toBe(250_000);
    expect(hutValue({ type: 'lodge', level: 3 })).toBe(350_000);
    expect(hutValue({ type: 'summit', level: 1 })).toBe(600_000);
  });

  it('baumfreie Fläche wächst mit der Stufe', () => {
    expect(hutClearingRadius('lodge', 1)).toBeLessThan(hutClearingRadius('lodge', 2));
    expect(hutClearingRadius('lodge', 2)).toBeLessThan(hutClearingRadius('lodge', 3));
    expect(hutClearingRadius('lodge')).toBe(hutClearingRadius('lodge', 1));
  });

  it('Betriebskosten aller Hütten addieren sich je Typ und Stufe', () => {
    expect(totalHutOperatingCostPerHour([])).toBe(0);
    expect(totalHutOperatingCostPerHour([{ type: 'lodge', level: 1 }, { type: 'lodge', level: 3 }, { type: 'summit', level: 1 }])).toBe(300 + 600 + 900);
  });

  it('Typ nach Id, unbekannt = Berghütte', () => {
    const huts = [{ id: 'hut-1', type: 'summit' as const }];
    expect(hutTypeById(huts, 'hut-1')).toBe('summit');
    expect(hutTypeById(huts, 'hut-9')).toBe('lodge');
  });

  it('Namen nach Typ, auch ohne gespeicherten Namen', () => {
    expect(hutName({ id: 'hut-3', type: 'lodge' })).toBe('Berghütte 3');
    expect(hutName({ id: 'hut-4', type: 'summit', name: 'Adlerhorst' })).toBe('Adlerhorst');
  });
});

describe('Hüttentypen: Gewinn-Richtwert', () => {
  it('Skitag hat 8 Stunden', () => {
    expect(HUT_DAY_HOURS).toBe(8);
  });

  it('Plätze × (Skitag ÷ mittlerer Aufenthalt) × Ausgabe − Betrieb × 8 Std.', () => {
    // Berghütte Stufe 1: mittlerer Aufenthalt 22,5 Min. → 21,33 Besetzungen × 40 Plätze × 15 € − 300 € × 8
    expect(hutDailyProfit('lodge')).toBe(Math.round(40 * ((8 * 60) / 22.5) * 15 - 300 * 8));
    expect(hutDailyProfit('lodge', 1)).toBe(10_400);
    expect(hutDailyProfit('lodge', 2)).toBe(22_000);
    expect(hutDailyProfit('lodge', 3)).toBe(33_600);
    // Gipfelrestaurant: mittlerer Aufenthalt 37,5 Min. → 12,8 Besetzungen × 120 Plätze × 30 € − 900 € × 8
    expect(hutDailyProfit('summit')).toBe(38_880);
  });

  it('wächst mit der Stufe und ist für beide Typen positiv', () => {
    expect(hutDailyProfit('lodge', 2)).toBeGreaterThan(hutDailyProfit('lodge', 1));
    expect(hutDailyProfit('lodge', 3)).toBeGreaterThan(hutDailyProfit('lodge', 2));
    for (const type of HUT_TYPES) expect(hutDailyProfit(type)).toBeGreaterThan(0);
  });
});

describe('Hüttentypen: Sitzplätze', () => {
  it('voll, sobald die Zahl der Einkehrenden die Plätze erreicht', () => {
    const lodge = { type: 'lodge' as const, level: 1 };
    expect(hutIsFull(lodge, 0)).toBe(false);
    expect(hutIsFull(lodge, 39)).toBe(false);
    expect(hutIsFull(lodge, 40)).toBe(true);
    expect(hutIsFull({ ...lodge, level: 2 }, 40)).toBe(false);
    expect(hutIsFull({ ...lodge, level: 3 }, 119)).toBe(false);
    expect(hutIsFull({ ...lodge, level: 3 }, 120)).toBe(true);
    expect(hutIsFull({ type: 'summit', level: 1 }, 120)).toBe(true);
  });
});

describe('Hüttentypen: Ortsregeln', () => {
  const below = { height: 1500, treeLine: 1700 };
  const above = { height: 1800, treeLine: 1700 };

  it('Gipfelrestaurant nur über der Baumgrenze', () => {
    expect(hutTypeRule('summit', below)).toBe('Gipfelrestaurant nur über der Baumgrenze');
    expect(hutTypeRule('summit', above)).toBeNull();
    expect(hutTypeRule('summit', { ...above, height: 1700 })).toBeNull();
  });

  it('Berghütte steht überall', () => {
    for (const site of [below, above]) expect(hutTypeRule('lodge', site)).toBeNull();
  });
});
