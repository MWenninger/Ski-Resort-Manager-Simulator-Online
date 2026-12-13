// Arbeitsbereich einer Garage im Gelände: gestrichelter Kreis um die Garage (Muster der Hütten-Reichweite, siehe
// `DashedLines` in connection-render.ts) und durchgezogene Linien über der Mittellinie der Pisten, die in diesem Bereich
// liegen und von der Garage gepflegt werden (`pisteInGarageRange`). Reine Darstellung: liest nur Zustand, schreibt nie hinein.
import * as THREE from 'three';
import { pisteInGarageRange } from '../core/garage';
import type { Garage, Piste, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { DashedLines } from '../render/connection-render';
import { circleOutline } from '../resort/reach-outline';

/** Farbe des Kreises: dieselbe blaue Linie wie die Reichweite im Hütten- und Garagen-Werkzeug. */
const GARAGE_RANGE_COLOR = 0x1d5fd0;
/** Farbe der hervorgehobenen Pisten (Bernstein: hebt sich von blauen, roten und schwarzen Pistenbändern ab). */
const GARAGE_PISTE_COLOR = 0xffb300;
/** Stützpunkte des Kreises. */
const RING_SEGMENTS = 96;

/** Position und Raupenzahl einer Garage (auch eine geplante, noch nicht gebaute). */
export type RangeGarage = Pick<Garage, 'position' | 'cats'>;

/** Pisten, die zum Arbeitsbereich der Garage gehören (irgendein Teil im Radius). */
export function pistesInRange<P extends Pick<Piste, 'points'>>(pistes: readonly P[], garage: RangeGarage): P[] {
  return pistes.filter((piste) => pisteInGarageRange(piste, garage));
}

/** Kreis um die Garage mit dem Arbeitsradius ihrer Raupenzahl; ohne Raupe kein Bereich. */
export function rangeRing(garage: RangeGarage, radius: number): Vec2[] {
  return radius > 0 ? circleOutline(garage.position, radius, RING_SEGMENTS) : [];
}

export class GarageRangeView {
  private readonly ring: DashedLines;
  private readonly pistes: DashedLines;

  constructor(
    private readonly scene: THREE.Scene,
    terrain: Terrain,
  ) {
    this.ring = new DashedLines(terrain, { color: GARAGE_RANGE_COLOR, linewidth: 3, opacity: 0.95, depthTest: false, renderOrder: 997 });
    this.pistes = new DashedLines(terrain, { color: GARAGE_PISTE_COLOR, linewidth: 5, opacity: 0.9, depthTest: false, renderOrder: 996, dashed: false });
    this.ring.object.name = 'tool-garage-range-ring';
    this.pistes.object.name = 'tool-garage-range-pistes';
    this.scene.add(this.ring.object, this.pistes.object);
  }

  /** Bildschirmgröße in Pixeln (für die Linienbreite). */
  setResolution(width: number, height: number): void {
    this.ring.setResolution(width, height);
    this.pistes.setResolution(width, height);
  }

  /**
   * Zeigt den Bereich (Kreis und Pistenlinien) oder, bei `null`, nichts. Jedes Bild aufrufen: `DashedLines` baut nur neu,
   * wenn sich die Linien oder das Gelände geändert haben.
   */
  show(range: { ring: readonly Vec2[]; pistes: readonly (readonly Vec2[])[] } | null): void {
    this.ring.set(range && range.ring.length > 0 ? [range.ring] : []);
    this.pistes.set(range?.pistes ?? []);
  }

  dispose(): void {
    this.ring.dispose();
    this.pistes.dispose();
  }
}
