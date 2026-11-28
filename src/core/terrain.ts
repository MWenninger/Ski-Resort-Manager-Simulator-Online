// Vertrag für das Gelände. Erzeugt wird es in `src/terrain/` aus dem Seed;
// alle anderen Module fragen es nur ab. Die Basis aus dem Seed wird nicht gespeichert; darüber liegt eine
// Änderungsschicht (Terraforming), die im Zustand steht (`GameState.terrain`) und per `setDeltas`
// ins Gelände übernommen wird (siehe `syncTerrain` in src/core/terrain-edits.ts).
import type { Vec2 } from './state';

/** Höhenzonen nach Alpen-Vorbild, von unten nach oben. */
export type Zone = 'valley' | 'forest' | 'meadow' | 'highAlpine';

export interface Terrain {
  /** Breite der Karte (x) in Metern, Grundkarte plus Erweiterungen links und rechts; x läuft von -width/2 bis +width/2. */
  readonly width: number;
  /** Tiefe der Karte (z) in Metern; z läuft von -depth/2 (Gipfel) bis +depth/2 (Tal). */
  readonly depth: number;
  readonly minHeight: number;
  readonly maxHeight: number;
  /** Höhe der Baumgrenze in Metern. */
  readonly treeLine: number;
  /** Ankunftsort der Gäste im Tal (Parkplatz). Liegt Richtung +z. */
  readonly arrival: Vec2;
  /** Höhe in Metern. Außerhalb der Karte wird auf den Rand geklemmt. */
  heightAt(x: number, z: number): number;
  /** Gefälle als Verhältnis Höhe zu Strecke: 0.25 = 25 %. */
  slopeAt(x: number, z: number): number;
  zoneAt(x: number, z: number): Zone;
  /** false bei zu steilem Fels, Gletscherspalten oder außerhalb der Karte. */
  isBuildable(x: number, z: number): boolean;
  /** Liegt der Punkt auf der Karte? */
  contains(x: number, z: number): boolean;
  /** Revision der übernommenen Änderungsschicht (0 = keine Änderung übernommen). Caches hängen sie in ihren Schlüssel. */
  readonly revision: number;
  /** Höhe der Basis aus dem Seed, ohne Änderungsschicht. */
  baseHeightAt(x: number, z: number): number;
  /**
   * Ersetzt die Änderungsschicht (Schlüssel `"ix,iz"`, Werte in Metern) und setzt die Revision.
   * Danach liefern heightAt, slopeAt und isBuildable die geänderten Werte; zoneAt bleibt die der Basis.
   */
  setDeltas(deltas: Readonly<Record<string, number>>, revision: number): void;
  /** Neues Gelände mit derselben Basis und dieser Änderungsschicht; das Original bleibt unverändert (Prüfungen). */
  withDeltas(deltas: Readonly<Record<string, number>>, revision?: number): Terrain;
}
