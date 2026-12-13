// Schnee auf den Ästen der Bäume: eine Rechnung für Modelle (Vertexfarben) und Bildtafel (Textur), rein.

/**
 * Schneeanteil an einer Ecke eines Astetagen-Kegels: oben liegt mehr Schnee als am Rand der Etage (Verlauf über die Vertexfarben,
 * ohne zusätzliche Dreiecke). `t` = relative Höhe in der Etage (0 unten, 1 Spitze); `heavy` = Fläche mit dicker Schneelage, sonst nur Anflug.
 * Die Bildtafel (`billboard.ts`) nutzt dieselbe Rechnung, damit die Stufen an den Übergängen gleich aussehen.
 */
export function branchSnowMix(snow: number, t: number, heavy: boolean): number {
  return heavy ? snow * 0.45 + (Math.min(0.95, snow + 0.2) - snow * 0.45) * t : snow * 0.5 * t;
}

