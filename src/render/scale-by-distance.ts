// Optische Vergrößerung mit dem Kameraabstand (Plan Maßstab, Leitplanke 5): Objekte in echter Größe (ein Gast 1,8 m) werden in
// der Strategieansicht schnell zu klein. Damit sie lesbar bleiben, wachsen sie ab dem Referenzabstand `d0` mit dem Abstand:
// `k(d) = clamp(d / d0, 1, kMax)`; bei `d0` ist die Figur gerade `minPx` Bildpunkte hoch, dahinter bleibt sie es (bis `kMax`).
// Rein (kein Three.js, keine Zeit, kein Zufall): Die Zeichner geben die Bildhöhe und den Projektionsfaktor je Bild hinein.

/** Echte Körperhöhe eines Gastes (m): 2,3 Entwurfseinheiten × `FIGURE_SCALE`. */
export const GUEST_HEIGHT_M = 1.8;
/** Mindesthöhe einer Gäste-Figur auf dem Bildschirm (CSS-Pixel); darunter wird sie mit dem Abstand vergrößert. */
export const GUEST_MIN_PX = 12;
/** Obergrenze der optischen Vergrößerung der Gäste (Köpfe ragen sonst in Hallendächer, Figuren überlappen). */
export const GUEST_K_MAX = 4;

/** Eingaben für den Referenzabstand. */
export interface ReferenceDistanceInput {
  /** Echte Höhe des Objekts (m). */
  readonly heightM: number;
  /** Höhe der Bildfläche in CSS-Pixeln. */
  readonly viewportHeightPx: number;
  /** Vertikaler Öffnungswinkel der Kamera in Grad. */
  readonly fovDeg: number;
  /** Mindesthöhe auf dem Bildschirm (CSS-Pixel). */
  readonly minPx: number;
}

/** Bildhöhe (CSS-Pixel) eines Objekts der Höhe `heightM` im Abstand `distance` (Mitte des Bildes, Perspektive). */
export function projectedHeightPx(heightM: number, distance: number, viewportHeightPx: number, fovDeg: number): number {
  if (distance <= 0) return Infinity;
  const tanHalf = Math.tan((fovDeg * Math.PI) / 360);
  return (heightM * viewportHeightPx) / (2 * tanHalf * distance);
}

/**
 * Abstand (m), bei dem ein Objekt gerade `minPx` hoch erscheint: `d0 = H · vh / (2 · tan(fov/2) · minPx)`. Ab hier wird
 * vergrößert. Mit `projectionScaleY` (= `1 / tan(fov/2)` = `camera.projectionMatrix.elements[5]`) statt des Winkels rechnet
 * `referenceDistanceFromProjection`.
 */
export function referenceDistance(input: ReferenceDistanceInput): number {
  const tanHalf = Math.tan((input.fovDeg * Math.PI) / 360);
  return (input.heightM * input.viewportHeightPx) / (2 * tanHalf * input.minPx);
}

/** Wie `referenceDistance`, aber aus dem Projektionsfaktor `elements[5]` der Kamera (`1 / tan(fov/2)`). */
export function referenceDistanceFromProjection(
  heightM: number,
  viewportHeightPx: number,
  projectionScaleY: number,
  minPx: number,
): number {
  return (heightM * viewportHeightPx * projectionScaleY) / (2 * minPx);
}

/** Vergrößerungsfaktor im Abstand `distance`: 1 nah, `distance / d0` dahinter, höchstens `kMax`. Ungültiges `d0` ergibt 1. */
export function scaleByDistance(distance: number, d0: number, kMax: number): number {
  if (!(d0 > 0) || !(distance > d0)) return 1;
  return Math.min(distance / d0, Math.max(1, kMax));
}

/**
 * Obergrenze der optischen Vergrößerung der Liftfahrzeuge (Sessel, Gondeln; Paket B2a). Kleiner als `GUEST_K_MAX`: Sitzende Gäste
 * im Sessel müssen mit demselben Faktor um denselben Seilanker skaliert werden wie das Fahrzeug, also `min(GUEST_K_MAX, VEHICLE_K_MAX)`.
 */
export const VEHICLE_K_MAX = 3;
