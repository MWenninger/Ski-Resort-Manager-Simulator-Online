// Gemeinsame Bausteine der Stations-Modelle (Darstellung): Vektor-Kurzform, Seitenumrechnung `at3` und die Farben aus
// Beton, Stahl, Glas und Signalfarben. Geteilt von Station, Anstell-Zone und Stütze (aufgeteilt aus lift-stations.ts).
import * as THREE from 'three';
import type { Vec2 } from '../core/state';
import { vec } from '../render/building-kit';
import type { PartBuilder } from '../render/parts-render';

/** Vektor-Kurzform (gemeinsam mit den Gebäudemodellen aus `render/building-kit.ts`). */
export const v = vec;

export const CONCRETE = 0xb4b8bd;
export const CONCRETE_LIGHT = 0xd2d5d9;
/** Schnee auf Rampen und Podesten am Boden: heller als der Beton, leicht bläulich wie der Pistenschnee. */
export const SNOW = 0xf1f5f9;
export const PANEL = 0x3a3f46;
export const STEEL = 0xa3a9b0;
export const STEEL_DARK = 0x4a4f56;
export const GLASS = 0x9cc6ea;
export const GLASS_ROOF = 0x1d58a8;
export const HULL = 0x2a2e34;
export const FRAME = 0x14161a;
export const DOOR = 0x6d7682;
export const LAMP = 0xfff1b8;
export const SIGN = 0xf3f5f7;
export const WARN = 0xe8b923;
export const ROLLER = 0x8e949b;
export const ROLLER_HUB = 0xc43b32;

/** Wandstärke der Halle (m: echte Maße; vorher 0,4). */
export const WALL_THICKNESS = 0.2;
/** Dicke der Betonplatte des Decks (m). */
export const PLATE_THICKNESS = 0.2;
/** Halbe Breite des Dachrands (m) und Dachüberstand in Fahrtrichtung (m). */
export const ROOF_EDGE_HALF = 0.3;
export const ROOF_OVERHANG = 0.5;
/** Geländer: Pfostenradius und Stärke des Handlaufs (m). */
export const RAIL_POST_RADIUS = 0.025;
export const RAIL_BAR = 0.05;
/** Seite (`side`, Betrag) der Wandmitte einer Halle der halben Breite `half`: die Außenfläche der Wand liegt bei `half`. */
export function stationWallMid(half: number): number {
  return half - WALL_THICKNESS / 2;
}

/**
 * Punkt im Raum: seitlich `side`, `along` in Fahrtrichtung, absolute Höhe `y`. Achtung: Hier ist `side` nach LINKS
 * positiv (Talfahrt-Strang), anders als bei den Stationskoordinaten in core/station-layout.ts (dort rechts positiv).
 */
export function at3(center: Vec2, dir: Vec2, side: number, along: number, y: number): THREE.Vector3 {
  return v(center.x + dir.z * side + dir.x * along, y, center.z - dir.x * side + dir.z * along);
}

/** Gemeinsame Hilfen von Anstell-Zone und Ausstiegsrampe, siehe `createStationLocal`. */
export interface StationLocal {
  /** Drehung (Gierwinkel) der Boxen: Fahrtrichtung. */
  readonly yaw: number;
  /** Stationskoordinaten (`side` rechts positiv, Bergfahrt-Seite; `along` bergauf; absolute Höhe `y`) → Raumpunkt. */
  w(side: number, along: number, y: number): THREE.Vector3;
  /** Geländehöhe an (`side`, `along`). */
  gnd(side: number, along: number): number;
  /** Ein Geländerpfosten auf `foot` mit Handlauf vom vorigen Kopf `prev`; gibt den neuen Kopf zurück. */
  railPost(foot: THREE.Vector3, prev: THREE.Vector3 | null): THREE.Vector3;
  /** Geländer über Fußpunkten: Pfosten an jedem Punkt, Handlauf dazwischen. */
  railFeet(feet: readonly THREE.Vector3[]): void;
  /** Massiver Block auf Höhe `top` über dem Rechteck (Seiten `s0`…`s1`, `along` `a0`…`a1`), bis unter das Gelände; Standardfarbe Beton. */
  slab(s0: number, s1: number, a0: number, a1: number, top: number, width?: number, color?: number): void;
  /**
   * Schneerampe: glatte Fläche über dem Rechteck (Seiten `s0`…`s1`, `along` `a0`…`a1`), deren Oberseite an den
   * gleichmäßig verteilten Stützstellen die absoluten Höhen `tops` hat (mindestens zwei, von `a0` nach `a1`); Unterseite je Stützstelle `bottoms`.
   * Mit `across` steigt die Rampe quer (die Stützstellen laufen von `s0` nach `s1`, die Kanten liegen bei `a0` und `a1`).
   */
  snowRamp(s0: number, s1: number, a0: number, a1: number, tops: readonly number[], bottoms: readonly number[], across?: boolean): void;
}

/**
 * Gemeinsame Hilfen von Anstell-Zone und Ausstiegsrampe: Seitenumrechnung in die `at3`-Seite (dort ist plus LINKS,
 * hier rechts), Geländehöhe, Geländerpfosten und Betonblöcke. Alle Maße (Pfostenhöhe, Stärken, Farben) wie zuvor in beiden Funktionen.
 */
export function createStationLocal(
  solid: PartBuilder,
  axis: Vec2,
  dir: Vec2,
  groundAt: (x: number, z: number) => number,
  railHeight: number,
): StationLocal {
  const yaw = Math.atan2(dir.x, dir.z);
  const w = (side: number, along: number, y: number): THREE.Vector3 => at3(axis, dir, -side, along, y);
  const gnd = (side: number, along: number): number => {
    const q = w(side, along, 0);
    return groundAt(q.x, q.z);
  };
  const railPost = (foot: THREE.Vector3, prev: THREE.Vector3 | null): THREE.Vector3 => {
    const top = foot.clone().setY(foot.y + railHeight);
    solid.tube(foot.clone().setY(foot.y - 0.1), top, RAIL_POST_RADIUS, RAIL_POST_RADIUS, STEEL_DARK, 3);
    if (prev) solid.beam(prev, top, RAIL_BAR, STEEL);
    return top;
  };
  const railFeet = (feet: readonly THREE.Vector3[]): void => {
    let prev: THREE.Vector3 | null = null;
    for (const foot of feet) prev = railPost(foot, prev);
  };
  const slab = (s0: number, s1: number, a0: number, a1: number, top: number, width: number = s1 - s0, color: number = CONCRETE_LIGHT): void => {
    const lowest = Math.min(gnd(s0, a0), gnd(s1, a0), gnd(s0, a1), gnd(s1, a1));
    const slabBottom = Math.min(lowest, top - 0.5) - 0.3;
    solid.box(w((s0 + s1) / 2, (a0 + a1) / 2, (top + slabBottom) / 2), v(width, top - slabBottom, a1 - a0), yaw, color);
  };
  const snowRamp = (s0: number, s1: number, a0: number, a1: number, tops: readonly number[], bottoms: readonly number[], across = false): void => {
    const n = tops.length;
    if (n < 2 || bottoms.length !== n) return;
    // Vier Ecken je Stützstelle: links oben, rechts oben, links unten, rechts unten.
    const corner = (i: number, c: number): THREE.Vector3 => {
      const y = (c < 2 ? tops[i] : bottoms[i]) ?? 0;
      if (across) return w(s0 + ((s1 - s0) * i) / (n - 1), c % 2 === 0 ? a0 : a1, y);
      return w(c % 2 === 0 ? s0 : s1, a0 + ((a1 - a0) * i) / (n - 1), y);
    };
    const centre = new THREE.Vector3();
    for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) centre.add(corner(i, c));
    centre.multiplyScalar(1 / (4 * n));
    const positions: number[] = [];
    // Dreieck so wickeln, dass die Fläche vom Mittelpunkt des Körpers weg zeigt (unabhängig von der Spiegelung der Seite).
    const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void => {
      const normal = b.clone().sub(a).cross(c.clone().sub(a));
      const mid = a.clone().add(b).add(c).multiplyScalar(1 / 3).sub(centre);
      const [p, q] = normal.dot(mid) >= 0 ? [b, c] : [c, b];
      positions.push(a.x, a.y, a.z, p.x, p.y, p.z, q.x, q.y, q.z);
    };
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3): void => {
      tri(a, b, c);
      tri(a, c, d);
    };
    for (let i = 0; i + 1 < n; i++) {
      quad(corner(i, 0), corner(i, 1), corner(i + 1, 1), corner(i + 1, 0)); // oben
      quad(corner(i, 0), corner(i, 2), corner(i + 1, 2), corner(i + 1, 0)); // Seite s0
      quad(corner(i, 1), corner(i, 3), corner(i + 1, 3), corner(i + 1, 1)); // Seite s1
    }
    for (const i of [0, n - 1]) quad(corner(i, 0), corner(i, 1), corner(i, 3), corner(i, 2)); // Stirnflächen
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
    geometry.computeVertexNormals();
    solid.add(geometry, SNOW);
  };
  return { yaw, w, gnd, railPost, railFeet, slab, snowRamp };
}
