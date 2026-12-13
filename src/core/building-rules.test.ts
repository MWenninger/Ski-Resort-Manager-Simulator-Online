// Tabelle der Gebäudeabstände – Werte, Symmetrie, Vollständigkeit und die alten Konstantennamen.
import { describe, expect, it } from 'vitest';
import { BUILDING_CLEARANCE, PARKING_CLEARANCE, PISTE_MARGIN, buildingClearance, type BuildingKind } from './building-rules';
import { HOTEL_BUILDING_CLEARANCE, HOTEL_PARKING_CLEARANCE, HOTEL_PISTE_MARGIN, HOTEL_STATION_CLEARANCE } from './hotel';

const KINDS: readonly BuildingKind[] = ['station', 'hut', 'garage', 'hotel'];

describe('Gebäudeabstände: Tabelle', () => {
  it('hat die Werte auf echten Gebäudemaßen (Mittelpunktabstände in Metern, Maßstab Welle C1)', () => {
    expect(BUILDING_CLEARANCE).toEqual({
      'garage|hotel': 35,
      'garage|hut': 30,
      'garage|station': 30,
      'garage|garage': 36,
      'hotel|hut': 30,
      'hotel|station': 32,
      'hut|hut': 28,
      'hut|station': 28,
    });
    expect(PARKING_CLEARANCE).toEqual({ hut: 11, garage: 20, hotel: 16 });
    expect(PISTE_MARGIN).toEqual({ hut: 10, garage: 15, hotel: 19 });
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
    expect(buildingClearance('hotel', 'garage')).toBeGreaterThanOrEqual(HOTEL_BUILDING_CLEARANCE);
    expect(HOTEL_PARKING_CLEARANCE).toBe(PARKING_CLEARANCE.hotel);
    expect(HOTEL_PISTE_MARGIN).toBe(PISTE_MARGIN.hotel);
  });
});
