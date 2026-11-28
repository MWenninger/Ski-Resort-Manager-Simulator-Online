// Materialfabrik der Zeichen-Dateien: jedes feste Material der Szene entsteht hier und bekommt den
// Atmosphäre-Baustein (Höhennebel, Dunst) gleich mit. Wer ein Material ohne `installAtmosphere` braucht (Bedienoberfläche,
// Bau-Vorschau), steht auf der Ausnahmeliste in `atmosphere-coverage.test.ts`.
import * as THREE from 'three';
import { installAtmosphere } from './atmosphere';

/** Polygon-Versatz gegen Flackern bei Flächen, die knapp über dem Gelände liegen (`strength` größer = näher an der Kamera). */
export function decalOffset(strength: number): { polygonOffset: true; polygonOffsetFactor: number; polygonOffsetUnits: number } {
  return { polygonOffset: true, polygonOffsetFactor: -strength, polygonOffsetUnits: -strength };
}

/** Beleuchtetes Material mit Dunst, z. B. Gebäude, Lifte, Pisten, Asphalt. */
export function createSurfaceMaterial(parameters: THREE.MeshLambertMaterialParameters): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial(parameters);
  installAtmosphere(material, 'surface');
  return material;
}

/** Unbeleuchtetes Material mit Dunst (leuchtende Fenster, Bodenmarkierungen). */
export function createUnlitSurfaceMaterial(parameters: THREE.MeshBasicMaterialParameters): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial(parameters);
  installAtmosphere(material, 'surface');
  return material;
}

/** Durchscheinendes Glas mit Scheitelpunktfarben (Fenster, Hauben, Tore), doppelseitig, ohne Tiefenschreiben. */
export function createGlassMaterial(opacity: number): THREE.MeshLambertMaterial {
  return createSurfaceMaterial({ vertexColors: true, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
}
