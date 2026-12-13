// Ankerhöhen der Labels (Maßstab): sie schweben nicht hoch über realen Objekten.
import { describe, expect, it } from 'vitest';
import { HOTEL_FLOOR_HEIGHT, HOTEL_MAX_BEDS, HOTEL_ROOF_RISE, hotelFloors } from '../core/hotel';
import { STATION_SPECS } from '../core/station-specs';
import { HOTEL_LABEL_HEIGHT } from './hotel-label';
import { PARKING_LABEL_HEIGHT } from './parking-label';
import { PISTE_LABEL_HEIGHT } from './piste-labels';
import { USAGE_LABEL_HEIGHT, usageLabelHeight } from './usage-labels';

describe('Label-Ankerhöhen', () => {
  it('Piste und Parkplatz nur knapp über Band bzw. Laternen (8 m), Station über der Piste, Hotel am höchsten, alle unter 60 m', () => {
    expect(PISTE_LABEL_HEIGHT).toBeLessThanOrEqual(10);
    expect(PARKING_LABEL_HEIGHT).toBeGreaterThan(8);
    expect(PARKING_LABEL_HEIGHT).toBeLessThanOrEqual(12);
    // Inzwischen (Station am Boden, Wand 4,0/5,2 m) liegt das Stationslabel knapp unter dem Parkplatzlabel, aber über der Piste.
    expect(USAGE_LABEL_HEIGHT).toBeGreaterThan(PISTE_LABEL_HEIGHT);
    expect(HOTEL_LABEL_HEIGHT).toBeGreaterThan(USAGE_LABEL_HEIGHT);
    expect(HOTEL_LABEL_HEIGHT).toBeLessThan(60);
  });

  it('Station: Label liegt 3 m über Wand plus Dach des Lifttyps; Hotel: 2 m über dem Dachfirst des größten Ausbaus', () => {
    for (const [type, spec] of Object.entries(STATION_SPECS)) {
      expect(usageLabelHeight(type as keyof typeof STATION_SPECS), type).toBeCloseTo(spec.wall + spec.roof + 3, 6);
    }
    expect(USAGE_LABEL_HEIGHT).toBeLessThanOrEqual(13);
    const top = hotelFloors({ beds: HOTEL_MAX_BEDS }) * HOTEL_FLOOR_HEIGHT + HOTEL_ROOF_RISE;
    expect(HOTEL_LABEL_HEIGHT).toBeCloseTo(top + 2, 6);
  });
});
