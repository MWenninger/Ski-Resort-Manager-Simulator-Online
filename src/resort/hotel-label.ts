// Beschriftung des Skidorfs: HTML-Label „H Hotels 120/300“ (belegte / vorhandene Betten) über der Mitte der
// Hotels, in die Szene projiziert. Gleiche Technik wie das Parkplatz-Label (parking-label.ts, Gerüst in
// label-host-render.ts), in jeder Zoomstufe sichtbar. Liest nur den Zustand.
import * as THREE from 'three';
import { HOTEL_FLOOR_HEIGHT, HOTEL_MAX_BEDS, HOTEL_ROOF_RISE, hotelFloors, occupiedBeds, totalBeds } from '../core/hotel';
import type { Guest, Hotel } from '../core/state';
import type { Terrain } from '../core/terrain';
import { LABEL_PRIORITY } from './label-layout';
import { SingleBadgeLabel } from './label-host-render';

/** Text des Labels: belegte / vorhandene Betten, z. B. „Hotels 120/300“. */
export function hotelLabelText(hotels: readonly Pick<Hotel, 'id' | 'beds'>[], guests: readonly Pick<Guest, 'hotelId'>[]): string {
  return `Hotels ${occupiedBeds(hotels, guests)}/${totalBeds(hotels)}`;
}

/** Abstand des Labels über der Oberkante (Dachfirst) des höchsten Hotels (m). */
const HOTEL_LABEL_CLEARANCE = 2;
/**
 * Label so hoch über dem Gelände der Hotelmitte (m): Firsthöhe des größten Ausbaus (Stockwerke × Stockwerkshöhe plus
 * Dachfirst, in echten Metern) plus `HOTEL_LABEL_CLEARANCE`.
 */
export const HOTEL_LABEL_HEIGHT = hotelFloors({ beds: HOTEL_MAX_BEDS }) * HOTEL_FLOOR_HEIGHT + HOTEL_ROOF_RISE + HOTEL_LABEL_CLEARANCE;

export class HotelLabel extends SingleBadgeLabel {
  constructor(uiRoot: HTMLElement, terrain: Terrain) {
    super(uiRoot, terrain, {
      rootClass: 'resort-usage resort-hotels',
      nodeClass: 'resort-usage-label resort-parking-label resort-hotel-label',
      markClass: 'resort-parking-mark resort-hotel-mark',
      markText: 'H',
      priority: LABEL_PRIORITY.hotel,
      source: 'hotels',
      // Label so hoch über dem Gelände der Hotelmitte (m).
      height: HOTEL_LABEL_HEIGHT,
    });
  }

  update(hotels: readonly Hotel[], guests: readonly Guest[], camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, frameSeconds: number): void {
    if (hotels.length === 0) {
      this.hide();
      return;
    }
    this.show(
      {
        key: hotels.map((h) => `${h.position.x},${h.position.z}`).join('|'),
        anchorAt: () => ({
          x: hotels.reduce((sum, h) => sum + h.position.x, 0) / hotels.length,
          z: hotels.reduce((sum, h) => sum + h.position.z, 0) / hotels.length,
        }),
        text: () => hotelLabelText(hotels, guests),
      },
      camera,
      canvas,
      frameSeconds,
    );
  }
}
