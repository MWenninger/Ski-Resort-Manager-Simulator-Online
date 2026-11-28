// Stützen und Rollenbatterien der Lifte als Geometrie (Darstellung): konischer Stahlmast auf Betonfundament mit Leiter,
// Traverse und Rollenbatterien; am Hallenende der Stationen trägt ein Querträger die Batterien statt einer Stütze.
// (Aufgeteilt aus lift-stations.ts.)
import type { Vec2 } from '../core/state';
import { PartBuilder } from '../render/parts-render';
import { CONCRETE, ROLLER, ROLLER_HUB, STEEL, STEEL_DARK, at3, v } from './station-kit-render';

export interface PylonDims {
  /** Stärke der Stütze (Durchmesser unten ungefähr 1,5 ×). */
  thickness: number;
  /** Seitlicher Versatz der beiden Seile von der Mitte (m). */
  cableOffset: number;
}

/**
 * Rollenbatterien auf beiden Seilsträngen (Schwinge mit fünf Rollen) bei (`center`, `cableY`), je an einem Arm von
 * der Traverse in Höhe `armY`. `rs` ist der Maßstab (Stärke der Stütze, mindestens 1).
 */
function addRollerBatteries(solid: PartBuilder, center: Vec2, dir: Vec2, cableY: number, armY: number, cableOffset: number, rs: number): void {
  const yaw = Math.atan2(dir.x, dir.z);
  for (const s of [-1, 1]) {
    const sideOffset = s * cableOffset;
    solid.tube(at3(center, dir, sideOffset * 0.6, 0, armY), at3(center, dir, sideOffset, 0, cableY + 0.1), 0.1, 0.1, STEEL_DARK, 6);
    solid.rbox(at3(center, dir, sideOffset, 0, cableY + 0.1), v(0.25 * rs, 0.22 * rs, 3.6 * rs), 0.06, STEEL_DARK, yaw);
    for (const along of [-1.4, -0.7, 0, 0.7, 1.4]) {
      const p = at3(center, dir, sideOffset, along * rs, cableY + 0.1);
      solid.roller(p, 0.3 * rs, 0.55 * rs, yaw, ROLLER);
      solid.roller(p, 0.14 * rs, 0.62 * rs, yaw, ROLLER_HUB);
    }
  }
}

/**
 * Rollenbatterien am Hallenende: Am Aus- bzw. Einfahrtspunkt `at` (Seilhöhe `cableY`) verlässt das Seil die
 * Station waagerecht; statt einer Stütze trägt dort ein Querträger 1,5 m über dem Seil (höchstens knapp unter der
 * Wandoberkante `hallTop`, absolut) die Rollenbatterien beider Stränge. Liegt das Seil (sehr steiler Hang) über der Wand,
 * hängt der Träger 1 m darüber.
 */
export function addStationRollers(solid: PartBuilder, at: Vec2, dir: Vec2, cableY: number, hallTop: number, dims: PylonDims): void {
  const { thickness: t, cableOffset } = dims;
  const yaw = Math.atan2(dir.x, dir.z);
  const rs = Math.max(1, t);
  // Der Träger hängt knapp über dem Seil (die hohe Halle reicht weit darüber), bei sehr steilem Hang über der Wand.
  const beamY = Math.max(Math.min(hallTop - 0.3, cableY + 1.5), cableY + 1);
  const span = cableOffset * 2 + 2.6;
  solid.rbox(at3(at, dir, 0, 0, beamY), v(span, 0.5 * rs, 0.8 * rs), 0.12, STEEL, yaw);
  addRollerBatteries(solid, at, dir, cableY, beamY, cableOffset, rs);
}

/** Stütze an (x, z) auf dem Gelände `ground`; `cableY` ist die Seilhöhe. */
export function addPylon(solid: PartBuilder, center: Vec2, dir: Vec2, ground: number, cableY: number, dims: PylonDims): void {
  const { thickness: t, cableOffset } = dims;
  const yaw = Math.atan2(dir.x, dir.z);
  const foundationTop = ground + 0.9;
  const crossY = cableY + 0.5;
  // Rollenbatterie und Traverse wachsen mit der Stärke des Mastes (und damit mit der Größe der Fahrzeuge).
  const rs = Math.max(1, t);
  // Betonfundament und konischer Mast.
  solid.rbox(v(center.x, ground - 0.2, center.z), v(t * 3.2, 2.2, t * 3.2), 0.25, CONCRETE, yaw);
  solid.tube(v(center.x, foundationTop, center.z), v(center.x, crossY - 0.3, center.z), t * 0.8, t * 0.5, STEEL, 10);
  // Traverse quer zur Fahrtrichtung, Verstrebungen nach oben, kleine Plattform mit Geländer.
  const span = cableOffset * 2 + 2.6;
  solid.rbox(at3(center, dir, 0, 0, crossY), v(span, 0.5 * rs, 0.8 * rs), 0.12, STEEL, yaw);
  for (const s of [-1, 1]) {
    solid.tube(at3(center, dir, 0, 0, crossY + 0.2), at3(center, dir, s * (span / 2 - 0.2), 0, crossY + 1.6), 0.07, 0.07, STEEL_DARK, 6);
    solid.tube(at3(center, dir, s * (span / 2 - 0.2), 0, crossY + 1.6), at3(center, dir, s * (span / 2 - 0.2), 0, crossY + 0.3), 0.06, 0.06, STEEL_DARK, 6);
  }
  solid.tube(at3(center, dir, -(span / 2 - 0.2), 0, crossY + 1.6), at3(center, dir, span / 2 - 0.2, 0, crossY + 1.6), 0.06, 0.06, STEEL_DARK, 6);
  // Rollenbatterie je Seil: Schwinge mit fünf Rollen, an einem Arm von der Traverse.
  addRollerBatteries(solid, center, dir, cableY, crossY, cableOffset, rs);
  // Leiter an der Rückseite des Mastes (zwei Holme, Sprossen alle 1,5 m).
  const ladderTop = crossY - 0.4;
  const ladderSide = t * 0.55;
  for (const o of [-0.22, 0.22]) {
    solid.tube(at3(center, dir, o, ladderSide, foundationTop), at3(center, dir, o, ladderSide, ladderTop), 0.04, 0.04, STEEL, 4);
  }
  for (let y = foundationTop + 1; y < ladderTop; y += 1.5) {
    solid.box(at3(center, dir, 0, ladderSide, y), v(0.5, 0.05, 0.05), yaw, STEEL);
  }
}
