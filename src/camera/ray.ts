// Strahl-Schnitt mit dem Gelände per Ray-Marching über terrain.heightAt.
// Reine Mathematik: kein three, kein DOM. Die Darstellung übersetzt Mausposition
// und Kamera in einen Strahl (Ursprung + Richtung) und ruft diese Funktion auf.
import type { Vec3 } from '../core/state';
import type { Terrain } from '../core/terrain';

export interface Ray {
  origin: Vec3;
  /** Muss nicht normiert sein; wird intern normiert. */
  direction: Vec3;
}

export interface RayMarchOptions {
  /** Längster betrachteter Strahl in Metern; Standard: 4 × Kartengröße. */
  maxDistance?: number;
  /** Kleinste Schrittweite in Metern (nah an der Kamera); Standard 2. */
  minStep?: number;
  /** Größte Schrittweite in Metern; Standard 40. */
  maxStep?: number;
  /** Schrittweite wächst mit dem Abstand: Anteil des Abstands; Standard 0,004. */
  stepGrowth?: number;
  /** Anzahl Halbierungen nach dem Grobtreffer; Standard 30. */
  bisections?: number;
}

/**
 * Erster Punkt, an dem der Strahl das Gelände trifft (innerhalb der Karte), sonst null.
 * Die Höhe des Treffers ist heightAt(x, z). Liegt der Ursprung schon unter dem Gelände,
 * gibt es keinen Treffer.
 */
export function intersectTerrain(terrain: Terrain, ray: Ray, options: RayMarchOptions = {}): Vec3 | null {
  const length = Math.hypot(ray.direction.x, ray.direction.y, ray.direction.z);
  if (length === 0) return null;
  const dx = ray.direction.x / length;
  const dy = ray.direction.y / length;
  const dz = ray.direction.z / length;
  const { origin } = ray;

  const maxDistance = options.maxDistance ?? Math.max(terrain.width, terrain.depth) * 4;
  const minStep = options.minStep ?? 2;
  const maxStep = options.maxStep ?? 40;
  const growth = options.stepGrowth ?? 0.004;
  const bisections = options.bisections ?? 30;

  // Unter dem Gelände = innerhalb der Karte und unterhalb der Oberfläche.
  // Außerhalb der Karte gilt der Strahl als „oben“ (dort gibt es kein Gelände zum Treffen).
  const below = (t: number): boolean => {
    const x = origin.x + dx * t;
    const z = origin.z + dz * t;
    if (!terrain.contains(x, z)) return false;
    return origin.y + dy * t < terrain.heightAt(x, z);
  };

  if (below(0)) return null;

  // Nach oben und über die Karte hinaus gibt es nichts mehr: Strahl endet spätestens über maxHeight.
  const ceiling = terrain.maxHeight;
  let previous = 0;
  let t = 0;
  while (t < maxDistance) {
    const step = Math.min(maxStep, Math.max(minStep, t * growth));
    t = Math.min(maxDistance, t + step);
    if (below(t)) {
      let lo = previous;
      let hi = t;
      for (let i = 0; i < bisections; i++) {
        const mid = (lo + hi) / 2;
        if (below(mid)) hi = mid;
        else lo = mid;
      }
      const x = origin.x + dx * hi;
      const z = origin.z + dz * hi;
      return { x, y: terrain.heightAt(x, z), z };
    }
    previous = t;
    // Steigt der Strahl und ist über allem Gelände, kann er nichts mehr treffen.
    if (dy >= 0 && origin.y + dy * t > ceiling) return null;
  }
  return null;
}
