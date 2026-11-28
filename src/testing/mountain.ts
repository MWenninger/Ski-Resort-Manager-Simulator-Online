// Test-Hilfe: Berg je Seed, nur einmal je Testdatei erzeugt (eine Erzeugung dauert rund 0,6 s).
//
// Gleich bleibt nur die unveränderliche Basis (Höhen, Gefälle, Zonenrauschen; `MountainTerrain.withDeltas` teilt sie ohnehin).
// Jeder Aufruf liefert eine frische Ansicht darauf: eigene Änderungsschicht (Terraforming, `setDeltas`), Revision 0,
// bitgleich zu `generateMountain(seed)` (belegt `terrain/layer.test.ts`). Ein Test, der Deltas setzt, stört damit weder
// den nächsten Test noch ein anderes `Game`. Der Meister selbst wird nie herausgegeben und nie verändert.
//
// Nicht verwenden in Tests, die die Erzeugung oder den Determinismus prüfen (zwei unabhängige Läufe, Fingerabdruck,
// Speichern/Laden): dort muss `generateMountain`/`generateTerrain` jedes Mal frisch rechnen.
import { generateMountain, type MountainTerrain } from '../terrain/generate';

const masters = new Map<number, MountainTerrain>();

/** Frische Ansicht auf den zwischengespeicherten Berg zu `seed` (Revision 0, keine Änderungen). */
export function testMountain(seed: number): MountainTerrain {
  let master = masters.get(seed);
  if (!master) {
    master = generateMountain(seed);
    masters.set(seed, master);
  }
  return master.withDeltas({}, 0);
}
