// Beschriftung des Parkplatzes: HTML-Label „P Parkplatz 23/100“ über der Parkfläche, in die Szene projiziert.
// Gleiche Technik wie die Lift-Labels (Gerüst in label-host-render.ts), aber in jeder Zoomstufe sichtbar, damit man den
// Parkplatz auch in der Übersicht findet. Liest nur den Zustand.
import * as THREE from 'three';
import { parkedCars } from '../core/parking';
import type { ParkingLot } from '../core/state';
import type { Terrain } from '../core/terrain';
import { LABEL_PRIORITY } from './label-layout';
import { SingleBadgeLabel } from './label-host-render';

/** Text des Labels: Name und belegte / vorhandene Plätze, z. B. „Parkplatz 23/100“. */
export function parkingLabelText(parking: Pick<ParkingLot, 'capacity'>, guestCount: number): string {
  return `Parkplatz ${Math.min(parkedCars(guestCount), parking.capacity)}/${parking.capacity}`;
}

/** Label so hoch über dem Gelände der Parkplatzmitte (m): knapp über den Laternen (8 m), Autos sind ≈ 1,5 m hoch. */
export const PARKING_LABEL_HEIGHT = 10;

export class ParkingLabel extends SingleBadgeLabel {
  constructor(uiRoot: HTMLElement, terrain: Terrain) {
    super(uiRoot, terrain, {
      rootClass: 'resort-usage resort-parking',
      nodeClass: 'resort-usage-label resort-parking-label',
      markClass: 'resort-parking-mark',
      markText: 'P',
      priority: LABEL_PRIORITY.parking,
      source: 'parking',
      // Label so hoch über dem Gelände der Parkplatzmitte (m).
      height: PARKING_LABEL_HEIGHT,
    });
  }

  update(parking: ParkingLot | undefined, guestCount: number, camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, frameSeconds: number): void {
    if (!parking) {
      this.hide();
      return;
    }
    this.show({ key: `${parking.position.x},${parking.position.z}`, anchorAt: () => parking.position, text: () => parkingLabelText(parking, guestCount) }, camera, canvas, frameSeconds);
  }
}
