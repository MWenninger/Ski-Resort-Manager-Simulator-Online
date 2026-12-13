import { describe, expect, it } from 'vitest';
import { GARAGE_BAYS, GARAGE_PIER, GARAGE_WIDTH, LODGE_PORCH_DEPTH, LODGE_PORCH_EXTENT, LODGE_PORCH_OVERLAP, LODGE_WIDTHS, garageBayWidth, lodgeWidth } from './building-dims';

describe('Gebäudemaße', () => {
  it('Berghütte wird je Stufe breiter, ungültige Stufen werden begrenzt', () => {
    expect(LODGE_WIDTHS).toEqual([10, 14, 18]);
    expect(lodgeWidth(1)).toBe(10);
    expect(lodgeWidth(3)).toBe(18);
    expect(lodgeWidth(0)).toBe(10);
    expect(lodgeWidth(9)).toBe(18);
  });

  it('Veranda: Ausdehnung vor der Wand = Tiefe minus Überlappung', () => {
    expect(LODGE_PORCH_EXTENT).toBeCloseTo(LODGE_PORCH_DEPTH - LODGE_PORCH_OVERLAP, 12);
  });

  it('Garage: Tore und Pfeiler füllen die Breite genau', () => {
    expect(garageBayWidth() * GARAGE_BAYS + GARAGE_PIER * (GARAGE_BAYS + 1)).toBeCloseTo(GARAGE_WIDTH, 9);
  });
});
