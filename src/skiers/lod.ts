// Detailstufe der Gäste in der Darstellung (rein, ohne Three.js): nah als volle Figur, fern als Punkt,
// ganz fern gar nicht. Die Stufe hängt nur vom Abstand zur Kamera ab (Qualitätsstufe: `guestFigureRange`, `guestDotRange`).

export type GuestDetail = 'figure' | 'dot' | 'off';

/** Wahl der Stufe aus dem quadrierten Abstand (m²) und den beiden Grenzen (m, nicht quadriert). */
export function guestDetail(distanceSquared: number, figureRange: number, dotRange: number): GuestDetail {
  if (distanceSquared <= figureRange * figureRange) return 'figure';
  if (distanceSquared <= dotRange * dotRange) return 'dot';
  return 'off';
}
