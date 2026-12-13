// Stützen und Rollenbatterien der Lifte als Geometrie (Darstellung: echte Maße): konischer Rohrmast auf einem
// Betonfundament mit Leiter, Traverse mit Geländer und je Seil eine Rollenbatterie; am Hallenende der Stationen trägt ein
// Querträger die Batterien statt einer Stütze. Alle Maße sind absolute Meter (keine Skalenklemme mehr): der Mast hat
// `PylonDims.thickness` Durchmesser am Fuß (Sessel 0,6 bis 0,8 m, Gondel 0,95 m), die Höhe kommt aus der Stützenplanung (bis 15/20 m).
import { FOUNDATION_HEIGHT, FOUNDATION_TOP, MAST_TOP_RATIO, foundationWidth } from '../core/pylon-dims';
import type { Vec2 } from '../core/state';
import { PartBuilder } from '../render/parts-render';
import type { LiftDetail } from './lift-lod';
import { CONCRETE, ROLLER, ROLLER_HUB, STEEL, STEEL_DARK, at3, v } from './station-kit-render';

export interface PylonDims {
  /** Durchmesser des Mastes am Fuß (m); oben `MAST_TOP_RATIO` davon. */
  thickness: number;
  /** Seitlicher Versatz der beiden Seile von der Mitte (m). */
  cableOffset: number;
}

// Mast- und Fundamentmaße (`MAST_TOP_RATIO`, `FOUNDATION_*`) stehen in `core/pylon-dims.ts`: dieselbe Quelle wie die Hindernisse des Fahrmodus.
export { MAST_TOP_RATIO };
/** Traverse über dem Seil: Abstand der Mitte zum Seil (m), Höhe, Tiefe und Überstand über die Seile hinaus (m). */
export const CROSSBEAM_RISE = 0.9;
export const CROSSBEAM_HEIGHT = 0.28;
export const CROSSBEAM_DEPTH = 0.34;
export const CROSSBEAM_OVERHANG = 0.5;
/** Rollenbatterie: Schwingenlänge ergibt sich aus fünf Rollen im Abstand `ROLLER_SPACING`; Rollenradius wächst mit der Mastdicke. */
export const ROLLER_COUNT = 5;
export const ROLLER_SPACING = 0.27;
export const ROLLER_WIDTH = 0.1;
/** Geländer auf der Traverse (Höhe, m) und Leitersprossen (Abstand, Breite; m). */
export const RAIL_HEIGHT = 1;
export const LADDER_RUNG_SPACING = 0.6;
export const LADDER_WIDTH = 0.4;

/** Rollenradius (m) für einen Mast der Dicke `thickness`: 0,09 + 0,05 · Dicke (0,6 m → 0,12 m, 0,95 m → 0,14 m). */
export function rollerRadius(thickness: number): number {
  return 0.09 + 0.05 * thickness;
}

/** Traversenbreite quer zur Fahrtrichtung: beide Seile plus Überstand. */
export function crossbeamSpan(cableOffset: number): number {
  return cableOffset * 2 + CROSSBEAM_OVERHANG * 2;
}

/**
 * Rollenbatterien auf beiden Seilsträngen (Schwinge mit fünf Rollen) bei (`center`, `cableY`), je an zwei Armen von der
 * Traverse in Höhe `armY`. Die Rollen liegen von oben auf dem Seil (Niederhalter).
 */
function addRollerBatteries(solid: PartBuilder, center: Vec2, dir: Vec2, cableY: number, armY: number, cableOffset: number, radius: number): void {
  const yaw = Math.atan2(dir.x, dir.z);
  const half = ((ROLLER_COUNT - 1) / 2) * ROLLER_SPACING;
  const rollerY = cableY + radius + 0.03;
  const rockerY = rollerY + radius + 0.04;
  for (const s of [-1, 1]) {
    const sideOffset = s * cableOffset;
    // Schwinge über den Rollen, zwei senkrechte Arme zur Traverse.
    solid.box(at3(center, dir, sideOffset, 0, rockerY), v(0.07, 0.06, half * 2 + 0.2), yaw, STEEL_DARK);
    for (const end of [-1, 1]) {
      solid.tube(at3(center, dir, sideOffset, end * half, rockerY), at3(center, dir, sideOffset, end * half * 0.5, armY), 0.025, 0.025, STEEL_DARK, 5);
    }
    for (let i = 0; i < ROLLER_COUNT; i++) {
      const p = at3(center, dir, sideOffset, (i - (ROLLER_COUNT - 1) / 2) * ROLLER_SPACING, rollerY);
      solid.roller(p, radius, ROLLER_WIDTH, yaw, ROLLER);
      solid.roller(p, radius * 0.45, ROLLER_WIDTH + 0.03, yaw, ROLLER_HUB);
    }
  }
}

/**
 * Rollenbatterien am Hallenende: Am Aus- bzw. Einfahrtspunkt `at` (Seilhöhe `cableY`) verlässt das Seil die
 * Station waagerecht; statt einer Stütze trägt dort ein Querträger (`CROSSBEAM_RISE` über dem Seil, höchstens knapp unter der
 * Wandoberkante `hallTop`, absolut) die Rollenbatterien beider Stränge. Liegt das Seil (sehr steiler Hang) über der Wand,
 * hängt der Träger 0,6 m darüber.
 */
export function addStationRollers(solid: PartBuilder, at: Vec2, dir: Vec2, cableY: number, hallTop: number, dims: PylonDims): void {
  const { thickness, cableOffset } = dims;
  const yaw = Math.atan2(dir.x, dir.z);
  const beamY = Math.max(Math.min(hallTop - 0.2, cableY + CROSSBEAM_RISE), cableY + 0.6);
  solid.box(at3(at, dir, 0, 0, beamY), v(crossbeamSpan(cableOffset), CROSSBEAM_HEIGHT, CROSSBEAM_DEPTH), yaw, STEEL);
  addRollerBatteries(solid, at, dir, cableY, beamY - CROSSBEAM_HEIGHT / 2, cableOffset, rollerRadius(thickness));
}

/**
 * Vereinfachte Stütze (Detailstufe mittel, W1L-b): Fundament als Kasten, Mast mit 6 statt 10 Seiten, Traverse, je Seil ein
 * Kasten statt der Rollenbatterie; ohne Leiter, Geländer und Rollen. Lage und Maße wie `addPylon` (72 Dreiecke).
 */
function addPylonMid(solid: PartBuilder, center: Vec2, dir: Vec2, ground: number, cableY: number, dims: PylonDims): void {
  const { thickness: t, cableOffset } = dims;
  const yaw = Math.atan2(dir.x, dir.z);
  const foundationTop = ground + FOUNDATION_TOP;
  const crossY = cableY + CROSSBEAM_RISE;
  const foundation = foundationWidth(t);
  solid.box(v(center.x, foundationTop - FOUNDATION_HEIGHT / 2, center.z), v(foundation, FOUNDATION_HEIGHT, foundation), yaw, CONCRETE);
  solid.tube(v(center.x, foundationTop, center.z), v(center.x, crossY - CROSSBEAM_HEIGHT / 2, center.z), t / 2, (t * MAST_TOP_RATIO) / 2, STEEL, 6);
  solid.box(at3(center, dir, 0, 0, crossY), v(crossbeamSpan(cableOffset), CROSSBEAM_HEIGHT, CROSSBEAM_DEPTH), yaw, STEEL);
  // Rollenbatterie als Kasten: so lang wie die Schwinge, vom Seil bis zur Unterkante der Traverse.
  const radius = rollerRadius(t);
  const length = (ROLLER_COUNT - 1) * ROLLER_SPACING + 2 * radius;
  const bottom = cableY + 0.03;
  const top = crossY - CROSSBEAM_HEIGHT / 2;
  for (const s of [-1, 1]) {
    solid.box(at3(center, dir, s * cableOffset, 0, (bottom + top) / 2), v(ROLLER_WIDTH + 0.06, Math.max(0.1, top - bottom), length), yaw, STEEL_DARK);
  }
}

/** Ferne Stütze (W1L-b): einfache Säule (Mast mit 4 Seiten) und Traverse (28 Dreiecke). */
function addPylonFar(solid: PartBuilder, center: Vec2, dir: Vec2, ground: number, cableY: number, dims: PylonDims): void {
  const { thickness: t, cableOffset } = dims;
  const yaw = Math.atan2(dir.x, dir.z);
  const crossY = cableY + CROSSBEAM_RISE;
  solid.tube(v(center.x, ground, center.z), v(center.x, crossY - CROSSBEAM_HEIGHT / 2, center.z), t / 2, (t * MAST_TOP_RATIO) / 2, STEEL, 4);
  solid.box(at3(center, dir, 0, 0, crossY), v(crossbeamSpan(cableOffset), CROSSBEAM_HEIGHT, CROSSBEAM_DEPTH), yaw, STEEL);
}

/**
 * Stütze an (x, z) auf dem Gelände `ground`; `cableY` ist die Seilhöhe. `detail` wählt die Detailstufe (W1L-b, `lift-lod.ts`):
 * nah das volle Modell (unverändert), mittel und fern vereinfacht.
 */
export function addPylon(solid: PartBuilder, center: Vec2, dir: Vec2, ground: number, cableY: number, dims: PylonDims, detail: LiftDetail = 'near'): void {
  if (detail === 'mid') return addPylonMid(solid, center, dir, ground, cableY, dims);
  if (detail === 'far') return addPylonFar(solid, center, dir, ground, cableY, dims);
  const { thickness: t, cableOffset } = dims;
  const yaw = Math.atan2(dir.x, dir.z);
  const foundationTop = ground + FOUNDATION_TOP;
  const crossY = cableY + CROSSBEAM_RISE;
  const foundation = foundationWidth(t);
  // Betonfundament (ragt unter das Gelände) und konischer Rohrmast bis unter die Traverse.
  solid.box(v(center.x, foundationTop - FOUNDATION_HEIGHT / 2, center.z), v(foundation, FOUNDATION_HEIGHT, foundation), yaw, CONCRETE);
  // Fußplatte des Mastes mit vier Ankerschrauben (billige Kästen, nur nah); liegt innerhalb der Fundamentfläche.
  solid.box(v(center.x, foundationTop + 0.03, center.z), v(t + 0.16, 0.06, t + 0.16), yaw, STEEL_DARK);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const o = (t + 0.1) / 2;
      solid.box(at3(center, dir, sx * o, sz * o, foundationTop + 0.09), v(0.04, 0.06, 0.04), yaw, STEEL);
    }
  }
  solid.tube(v(center.x, foundationTop, center.z), v(center.x, crossY - CROSSBEAM_HEIGHT / 2, center.z), t / 2, (t * MAST_TOP_RATIO) / 2, STEEL, 10);
  // Traverse quer zur Fahrtrichtung mit Geländer (Posten an den Enden und in der Mitte).
  const span = crossbeamSpan(cableOffset);
  solid.box(at3(center, dir, 0, 0, crossY), v(span, CROSSBEAM_HEIGHT, CROSSBEAM_DEPTH), yaw, STEEL);
  const railY = crossY + CROSSBEAM_HEIGHT / 2 + RAIL_HEIGHT;
  const railBase = crossY + CROSSBEAM_HEIGHT / 2;
  for (const side of [-1, 0, 1]) {
    const x = side * (span / 2 - 0.05);
    solid.tube(at3(center, dir, x, 0, railBase), at3(center, dir, x, 0, railY), 0.015, 0.015, STEEL_DARK, 4);
  }
  solid.tube(at3(center, dir, -(span / 2 - 0.05), 0, railY), at3(center, dir, span / 2 - 0.05, 0, railY), 0.015, 0.015, STEEL_DARK, 4);
  addRollerBatteries(solid, center, dir, cableY, crossY - CROSSBEAM_HEIGHT / 2, cableOffset, rollerRadius(t));
  // Leiter an der Rückseite des Mastes (zwei Holme, Sprossen alle `LADDER_RUNG_SPACING`).
  const ladderTop = crossY - CROSSBEAM_HEIGHT;
  const ladderSide = t / 2 + 0.06;
  for (const o of [-LADDER_WIDTH / 2, LADDER_WIDTH / 2]) {
    solid.tube(at3(center, dir, o, ladderSide, foundationTop), at3(center, dir, o, ladderSide, ladderTop), 0.015, 0.015, STEEL, 4);
  }
  for (let y = foundationTop + 0.5; y < ladderTop; y += LADDER_RUNG_SPACING) {
    solid.box(at3(center, dir, 0, ladderSide, y), v(LADDER_WIDTH, 0.03, 0.03), yaw, STEEL);
  }
}
