// Tabelle der Gebäudeabstände – Werte, Symmetrie, Vollständigkeit und die alten Konstantennamen.
import { describe, expect, it } from 'vitest';
import { BUILDING_CLEARANCE, PARKING_CLEARANCE, PISTE_MARGIN, buildingClearance, type BuildingKind } from './building-rules';
import { HOTEL_BUILDING_CLEARANCE, HOTEL_PARKING_CLEARANCE, HOTEL_PISTE_MARGIN, HOTEL_STATION_CLEARANCE } from './hotel';

const KINDS: readonly BuildingKind[] = ['station', 'hut', 'garage', 'hotel'];

describe('Gebäudeabstände: Tabelle', () => {
  it('hat die bisherigen Werte (Mittelpunktabstände in Metern)', () => {
    expect(BUILDING_CLEARANCE).toEqual({
      'garage|hotel': 50,
      'garage|hut': 45,
      'garage|station': 45,
      'garage|garage': 70,
      'hotel|hut': 50,
      'hotel|station': 45,
      'hut|hut': 50,
      'hut|station': 32,
    });
    expect(PARKING_CLEARANCE).toEqual({ hut: 20, garage: 45, hotel: 30 });
    expect(PISTE_MARGIN).toEqual({ hut: 14, garage: 24, hotel: 30 });
  });

  it('gilt von beiden Seiten gleich und deckt alle Paare ab (außer Hotel/Hotel und Station/Station)', () => {
    for (const a of KINDS) {
      for (const b of KINDS) {
        expect(buildingClearance(a, b)).toBe(buildingClearance(b, a));
        const excluded = a === b && (a === 'hotel' || a === 'station');
        if (excluded) expect(buildingClearance(a, b)).toBeUndefined();
        else expect(buildingClearance(a, b)).toBeGreaterThan(0);
      }
    }
  });

  it('die Hotel-Konstanten lesen dieselben Tabellenwerte', () => {
    expect(HOTEL_STATION_CLEARANCE).toBe(buildingClearance('hotel', 'station'));
    expect(HOTEL_BUILDING_CLEARANCE).toBe(buildingClearance('hotel', 'hut'));
    expect(HOTEL_BUILDING_CLEARANCE).toBe(buildingClearance('hotel', 'garage'));
    expect(HOTEL_PARKING_CLEARANCE).toBe(PARKING_CLEARANCE.hotel);
    expect(HOTEL_PISTE_MARGIN).toBe(PISTE_MARGIN.hotel);
  });
});
