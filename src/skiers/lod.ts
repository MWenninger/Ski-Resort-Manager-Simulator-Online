// Detailstufe der Gäste in der Darstellung (W1L-e, rein, ohne Three.js): ganz nah als volle Figur (~150 Dreiecke),
// dahinter bis `guestFigureRange` als einfache Figur (rund 40 Dreiecke: Kästen statt Rundungen), fern als Punkt, ganz fern gar
// nicht. Die Stufe hängt nur vom Abstand zur Kamera ab (Qualitätsstufe: `guestFigureRange`, `guestDotRange`).

export type GuestDetail = 'full' | 'simple' | 'dot' | 'off';

/**
 * Anteil von `guestFigureRange`, bis zu dem die volle Figur gezeichnet wird (W1L-e). Bei Bildhöhe 900 px und 45° Sichtfeld ist
 * ein Gast in 180 m (hoch) noch etwa 14 Bildpunkte hoch, in 90 m (niedrig) rund 28: Rundungen der vollen Figur sind dahinter
 * nicht mehr zu erkennen, die einfache Figur sieht gleich aus.
 */
export const GUEST_FULL_SHARE = 0.3;

/** Reichweite der vollen Figur (m) zu einer Reichweite `figureRange` der Figuren überhaupt. */
export function guestFullRange(figureRange: number): number {
  return figureRange * GUEST_FULL_SHARE;
}

/**
 * Wahl der Stufe aus dem quadrierten Abstand (m²) und den Grenzen (m, nicht quadriert): bis `fullRange` volle Figur, bis
 * `figureRange` einfache Figur, bis `dotRange` Punkt.
 */
export function guestDetail(distanceSquared: number, fullRange: number, figureRange: number, dotRange: number): GuestDetail {
  if (distanceSquared <= fullRange * fullRange) return 'full';
  if (distanceSquared <= figureRange * figureRange) return 'simple';
  if (distanceSquared <= dotRange * dotRange) return 'dot';
  return 'off';
}
