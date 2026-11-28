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
  /** Massiver Betonblock auf Höhe `top` über dem Rechteck (Seiten `s0`…`s1`, `along` `a0`…`a1`), bis unter das Gelände. */
  slab(s0: number, s1: number, a0: number, a1: number, top: number, width?: number): void;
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
    solid.tube(foot.clone().setY(foot.y - 0.1), top, 0.04, 0.04, STEEL_DARK, 3);
    if (prev) solid.beam(prev, top, 0.07, STEEL);
    return top;
  };
  const railFeet = (feet: readonly THREE.Vector3[]): void => {
    let prev: THREE.Vector3 | null = null;
    for (const foot of feet) prev = railPost(foot, prev);
  };
  const slab = (s0: number, s1: number, a0: number, a1: number, top: number, width: number = s1 - s0): void => {
    const lowest = Math.min(gnd(s0, a0), gnd(s1, a0), gnd(s0, a1), gnd(s1, a1));
    const slabBottom = Math.min(lowest, top - 0.5) - 0.3;
    solid.box(w((s0 + s1) / 2, (a0 + a1) / 2, (top + slabBottom) / 2), v(width, top - slabBottom, a1 - a0), yaw, CONCRETE_LIGHT);
  };
  return { yaw, w, gnd, railPost, railFeet, slab };
}
