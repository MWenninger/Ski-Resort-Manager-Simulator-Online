// Reichweite und Obergrenzen der Kleinteile im Nahbereich je Grafikstufe (reine Zahlen): Umlenkscheiben, Liftwart,
// Leuchten und der Rauch der Kamine. Die Reichweite ist die der Gebäude-Nahstufe (`buildingNearRange`, app/settings.ts); auf „niedrig“
// bleibt alles weg (Zeichenaufrufe sparen, Tablet).
/** Grafikstufe (wie `Quality` in `app/settings.ts`; hier eigenständig, damit die reine Datei nichts aus der App liest). */
export type DetailQuality = 'low' | 'medium' | 'high';

/** Faktor auf `buildingNearRange`; 0 = Kleinteile aus. */
const RANGE_FACTOR: Readonly<Record<DetailQuality, number>> = { low: 0, medium: 1, high: 1 };
/** Obergrenze der Rauchpunkte je Stufe (alle Kamine zusammen, ein Zeichenaufruf). */
export const SMOKE_POINT_CAP: Readonly<Record<DetailQuality, number>> = { low: 0, medium: 120, high: 300 };

/** Reichweite (m) der Kleinteile bei Gebäude-Reichweite `buildingNearRange`; 0 = aus. */
export function detailRange(quality: DetailQuality, buildingNearRange: number): number {
  return RANGE_FACTOR[quality] * buildingNearRange;
}

/** Liegt irgendein Anker (x, z) im Umkreis `range` (m) um die Kamera (Höhe `height` über dem Boden zählt in den Abstand mit)? */
export function anyAnchorWithin(anchors: ArrayLike<number>, x: number, z: number, height: number, range: number): boolean {
  const r2 = range * range - height * height;
  if (!(range > 0) || r2 <= 0) return false;
  for (let i = 0; i + 1 < anchors.length; i += 2) {
    const dx = (anchors[i] as number) - x;
    const dz = (anchors[i + 1] as number) - z;
    if (dx * dx + dz * dz <= r2) return true;
  }
  return false;
}
