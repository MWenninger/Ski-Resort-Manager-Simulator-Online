// Halle der Station als Geometrie (aus station-render.ts herausgelöst): Sockel mit Plattform, Seitenwände mit Fensterfront,
// Dachrand, Rinne, Lampen, Schild und das Tonnendach aus Glas. Ein Aufruf baut einen geraden Abschnitt (`HallSection`,
// station-bend.ts): die ganze Halle oder, an der Mittelstation mit Knick, je eine Hälfte in Richtung ihres Seilabschnitts.
import * as THREE from 'three';
import { LINTEL_SHARE } from '../core/station-layout';
import { PartBuilder } from '../render/parts-render';
import type { HallSection } from './station-bend';
import { CONCRETE, CONCRETE_LIGHT, FRAME, GLASS, GLASS_ROOF, HULL, LAMP, PANEL, PLATE_THICKNESS, ROOF_EDGE_HALF, ROOF_OVERHANG, SIGN, STEEL, STEEL_DARK, WALL_THICKNESS, at3, stationWallMid, v } from './station-kit-render';

/** Höhen und Maße der Halle, für alle Abschnitte gleich. */
export interface HallLevels {
  readonly width: number;
  /** Höhe des Tonnendachs über der Wandoberkante (`StationSpec.roof`). */
  readonly roof: number;
  /** Unterkante des Sockels (absolut). */
  readonly bottom: number;
  /** Oberkante der Plattform (absolut, Deckhöhe). */
  readonly baseTop: number;
  readonly hallTop: number;
  readonly hallHeight: number;
  /** Absolute Höhe der Dachrinne am Boden: Gelände in Hallenmitte. */
  readonly ground: number;
  /** Kleinste Station (Schlepplift): einfachere Ausführung. */
  readonly small: boolean;
}

/** Wandöffnung für den Zugang aus der Anstell-Zone (Bereich in Fahrtrichtung), in der rechten Wand. */
export type WallOpening = readonly [number, number] | null;

export function addHallBody(solid: PartBuilder, glass: PartBuilder, section: HallSection, levels: HallLevels, accent: number, openingIn: WallOpening): void {
  const { width, roof: ceiling, bottom, baseTop, hallTop, hallHeight, ground, small } = levels;
  const { center, dir } = section;
  const yaw = Math.atan2(dir.x, dir.z);
  const mid = (a: number, b: number): number => (a + b) / 2;
  const p = (side: number, along: number, y: number): THREE.Vector3 => at3(center, dir, side, along, y);
  /** Kasten: Mitte (side, along, y), Größe quer × hoch × längs. */
  const bx = (side: number, along: number, y: number, sx: number, sy: number, sz: number, color: number): void => {
    solid.box(p(side, along, y), v(sx, sy, sz), yaw, color);
  };

  // Grundplatte des Abschnitts (Mitte `plateMid`, Länge `plateLength`; ganze Halle: symmetrisch um die Mitte).
  const [plate0, plate1] = section.plate;
  const plateMid = mid(plate0, plate1);
  const plateLength = plate1 - plate0;
  const plateAt = (y: number): THREE.Vector3 => p(0, plateMid, y);

  // Sockel aus Beton, dunkle Fußleiste und Plattform darüber. Die Oberkante der Plattform liegt genau auf Deckhöhe
  // (baseTop): Gäste stehen dort, die Sessel gleiten in Kniehöhe darüber (Sitzpunkt `CHAIR_DECK_DROP` über dem Deck).
  const plateTop = baseTop;
  const plinth = plateAt(mid(bottom, plateTop - PLATE_THICKNESS));
  solid.box(plinth, v(width, plateTop - PLATE_THICKNESS - bottom, plateLength), yaw, CONCRETE_LIGHT);
  solid.rbox(plateAt(plateTop - PLATE_THICKNESS / 2), v(width + 0.6, PLATE_THICKNESS, plateLength + 0.4), 0.05, CONCRETE, yaw);
  bx(0, plateMid, plateTop - PLATE_THICKNESS - 0.1, width + 0.2, 0.2, plateLength + 0.2, STEEL_DARK);
  // Schalungsfugen im Sockel (dünne dunklere Streifen an den Längs- und Stirnseiten).
  for (const t of small ? [0] : [-1 / 6, 1 / 6]) {
    bx(0, plateMid + t * plateLength, mid(bottom, baseTop - 0.25), width + 0.03, baseTop - 0.25 - bottom, 0.04, CONCRETE);
    bx(t * width, plateMid, mid(bottom, baseTop - 0.25), 0.04, baseTop - 0.25 - bottom, plateLength + 0.03, CONCRETE);
  }

  // Seitenwände der Halle: Brüstung, Fensterfront mit schwarzen Pfosten, Sturz. Stirnseiten bleiben offen.
  const half = width / 2;
  const wallMid = stationWallMid(half);
  const parapet = hallHeight * 0.28;
  const lintel = hallHeight * LINTEL_SHARE;
  const glassHeight = hallHeight - parapet - lintel;
  const glassY = baseTop + parapet + glassHeight / 2;
  const rim = ROOF_EDGE_HALF; // halbe Breite des Dachrands
  const eaveOut = half + 0.05 + rim; // Außenkante des Dachrands
  const overhang = ROOF_OVERHANG;
  const opening = section.entrance ? openingIn : null;
  for (const s of [-1, 1]) {
    const [a0, a1] = s === -1 ? section.walls.right : section.walls.left;
    const wallLength = a1 - a0;
    const wx = s * wallMid;
    const cut = opening !== null && s === -1;
    const spans: [number, number][] =
      cut && opening
        ? ([[a0, Math.min(opening[0], a1)], [Math.max(opening[1], a0), a1]] as [number, number][]).filter(([from, to]) => to > from)
        : [[a0, a1]];
    const panes = small ? 2 : Math.max(3, Math.round(wallLength / 2.4));
    for (const [from, to] of spans) {
      const spanLength = to - from;
      const spanMid = (from + to) / 2;
      bx(wx, spanMid, baseTop + parapet / 2, WALL_THICKNESS, parapet, spanLength, PANEL);
      bx(s * (half - 0.05), spanMid, baseTop + parapet, 0.3, 0.06, spanLength, STEEL);
      glass.box(p(wx, spanMid, glassY), v(0.06, glassHeight, cut ? spanLength - 0.1 : spanLength - 0.2), yaw, GLASS);
    }
    bx(wx, mid(a0, a1), hallTop - lintel / 2, WALL_THICKNESS, lintel, wallLength, HULL);
    for (let i = 0; i <= panes; i++) {
      const corner = i === 0 || i === panes;
      const depth = corner ? 0.25 : 0.12;
      const along = a0 + (wallLength * i) / panes + (i === 0 ? depth / 2 : i === panes ? -depth / 2 : 0);
      // Pfosten in der Wandöffnung entfallen; an den Schnittkanten stehen eigene.
      if (cut && opening && along > opening[0] - 0.05 && along < opening[1] + 0.05) continue;
      bx(wx, along, glassY, corner ? WALL_THICKNESS + 0.04 : WALL_THICKNESS, glassHeight, depth, FRAME);
    }
    if (cut && opening) {
      for (const edge of opening) if (edge > a0 && edge < a1) bx(wx, edge, glassY, WALL_THICKNESS + 0.04, glassHeight, 0.15, FRAME);
    }
    // Dachrand der Hülle (steht über), Farbband des Lifts, Dachrinne mit Fallrohr. An den offenen Stirnseiten reicht er um den
    // Dachüberstand über die Wand hinaus.
    const rimFrom = a0 - (section.openEnds.includes(-1) ? overhang : 0);
    const rimTo = a1 + (section.openEnds.includes(1) ? overhang : 0);
    const rimLength = rimTo - rimFrom;
    const rimMid = mid(rimFrom, rimTo);
    solid.rbox(p(s * (half + 0.05), rimMid, hallTop), v(rim * 2, 0.3, rimLength), 0.1, HULL, yaw);
    bx(s * (eaveOut + 0.01), rimMid, hallTop + 0.05, 0.05, 0.12, rimLength - 0.3, accent);
    const gutterY = hallTop - 0.2;
    const gutterX = s * (eaveOut - 0.03);
    solid.tube(p(gutterX, rimFrom + 0.1, gutterY), p(gutterX, rimTo - 0.1, gutterY), 0.05, 0.05, STEEL, 6);
    const pipeAlong = section.pipeEnd < 0 ? a0 + 0.15 : a1 - 0.15;
    solid.tube(p(gutterX, pipeAlong, gutterY), p(s * (half + 0.06), pipeAlong, gutterY - 0.3), 0.03, 0.03, STEEL, 5);
    solid.tube(p(s * (half + 0.06), pipeAlong, gutterY - 0.3), p(s * (half + 0.06), pipeAlong, small ? baseTop : ground - 0.2), 0.03, 0.03, STEEL, 5);
    // Lampen unter dem Dachrand.
    const wallMidAlong = mid(a0, a1);
    for (const a of small ? [0] : [-wallLength * 0.3, wallLength * 0.3]) {
      bx(s * (half + 0.1), wallMidAlong + a, gutterY - 0.1, 0.2, 0.08, 0.35, LAMP);
    }
    // Schild am Dachrand (weiße Tafel mit Farbfeld, ohne Schrift).
    if (!small) {
      bx(s * (eaveOut + 0.03), wallMidAlong, hallTop + 0.02, 0.05, 0.3, 1.4, SIGN);
      bx(s * (eaveOut + 0.05), wallMidAlong - 0.45, hallTop + 0.02, 0.05, 0.2, 0.4, accent);
    }
  }

  // Dach: flaches Tonnengewölbe aus blauem Glas mit feinem Raster (Längsrippen und Querbögen), dunkle Randbögen.
  const arc = Math.PI * 0.94;
  const vaultY = hallTop + 0.1;
  const rx = half + 0.05 + rim * 0.5;
  const [roof0, roof1] = section.roof;
  const roofLength = roof1 - roof0;
  const roofMid = mid(roof0, roof1);
  glass.vault(p(0, roofMid, vaultY), roofLength - 0.1, rx, ceiling, arc, GLASS_ROOF, yaw, 18);
  const ribs = small ? 5 : Math.max(9, Math.round(width * 1.6));
  const ribThickness = 0.05;
  for (let j = 1; j < ribs; j++) {
    const theta = -arc / 2 + (arc * j) / ribs;
    const side = (rx + 0.02) * Math.sin(theta);
    const y = vaultY + (ceiling + 0.02) * Math.cos(theta);
    solid.beam(p(side, roof0, y), p(side, roof1, y), ribThickness, HULL);
  }
  const arches = Math.max(2, Math.round(plateLength / (small ? 2 : 2.4)));
  for (let i = 1; i < arches; i++) {
    const a = plate0 + (plateLength * i) / arches;
    solid.vault(p(0, a, vaultY), 0.1, rx + 0.03, ceiling + 0.03, arc, HULL, yaw, 18);
  }
  for (const e of section.openEnds) {
    const end = e < 0 ? roof0 : roof1;
    solid.vault(p(0, end - e * 0.15, vaultY), 0.3, rx + 0.06, ceiling + 0.06, arc, HULL, yaw, 18);
    solid.vault(p(0, end - e * 0.02, vaultY), 0.06, rx + 0.08, ceiling + 0.08, arc, accent, yaw, 18);
  }
}
