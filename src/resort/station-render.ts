// Stationen der Lifte als Geometrie (Darstellung), Nachbau nach Fotos: Station mit Betonsockel, Treppe,
// Fensterfronten an den Längsseiten, dunklem Dachrand, blauem Glasgewölbe im feinen Raster und farbigem Dachband; Stütze als konischer Stahlmast auf Betonfundament mit Leiter,
// Traverse und Rollenbatterien. Die Stationen sind bei allen Lifttypen gleich gebaut und unterscheiden sich in der Größe
// (und im Farbband); der Schlepplift hat die kleinste. Glas kommt in einen eigenen `PartBuilder` (durchscheinend gezeichnet).
import * as THREE from 'three';
import {
  DRAG_PORTAL_HALF_SPAN,
  LINTEL_SHARE,
  MIN_PLINTH,
  exitRampLayout,
  queueZoneLayout,
  stationWheel,
  type StationSpec,
} from '../core/station-layout';
import type { Vec2 } from '../core/state';
import { PartBuilder } from '../render/parts-render';
import { addExitRamp, addQueueZone, type ExitRampTarget, type QueueZoneTarget } from './queue-zone-render';
import { CONCRETE, CONCRETE_LIGHT, DOOR, FRAME, GLASS, GLASS_ROOF, HULL, LAMP, PANEL, SIGN, STEEL, STEEL_DARK, ROLLER_HUB, WARN, at3, v } from './station-kit-render';

/**
 * Maße der Station (aus `STATION_SPECS`, core/station-layout.ts) plus der seitliche Versatz der beiden Seilstränge
 * `cableOffset`, der zugleich der Radius der Umlenkscheibe ist.
 */
export type StationDims = Pick<StationSpec, 'width' | 'length' | 'wall' | 'roof' | 'deck' | 'houseOffset' | 'compact'> & {
  readonly cableOffset: number;
};

/**
 * Station: `centerOnLine` liegt auf der Fahrlinie, das Gebäude steht bei `dims.houseOffset` = 0 genau dort (sonst seitlich zum
 * Talfahrt-Strang hin versetzt, Schlepplift); `ground` ist das Gelände in der Mitte des Gebäudes, `lowest` das tiefste
 * Gelände unter seiner Grundfläche. `cableY` ist die absolute Höhe des Seils (der Umlenkscheibe) in Stationsmitte auf der
 * Fahrlinie. `accent` ist die Farbe des Dachbands (je Lifttyp).
 *
 * Inzwischen liegt das Deck (Plattform) in Sitzhöhe (`dims.deck`; Sessellifte inzwischen `CHAIR_DECK_DROP` unter dem Sitzpunkt) und die Umlenkscheibe auf Seilhöhe mit dem Radius
 * des Seilversatzes; das Seil bleibt unter der Wandoberkante. Das Seil liegt hoch (12 bzw. 16 m) und die Halle ist so hoch, dass stehende Figuren (5,75 m) unter dem Sturz Platz haben (Maße in core/station-layout.ts). Die Scheibe hängt an zwei schrägen Trägern von den
 * Wänden (Chaletbauweise der Seilbahn) und nicht mehr auf einer Säule im Einstiegsbereich; der Schlepplift hat ein
 * Stahlportal über der freien Startspur, sein Häuschen steht daneben.
 *
 * Die Bergstation (`exit` statt `queue`) bekommt in der rechten Wand eine Öffnung und davor die Ausstiegsrampe
 * (`addExitRamp`): dort gleiten die Aussteigenden ins Gelände.
 *
 * Aufbau (nach der Bildvorlage): heller Betonsockel mit Plattform, darüber die Halle mit dunkler Brüstung und
 * Fensterfront aus hohen Scheiben mit schwarzen Pfosten an beiden Längsseiten, ein dunkler, überstehender Dachrand
 * (Hülle) und ein flaches Tonnengewölbe aus blau getöntem Glas im feinen Raster. Die Stirnseiten bleiben offen
 * (Seil und Fahrzeuge). Dazu Treppe mit Geländer, Technikraum mit Tür, Leiter, Lampen, Schilder und Dachrinne;
 * die kleinste Station (Schlepplift) hat ein Stahlportal statt Technikraum und Dach.
 */
export function addStation(
  solid: PartBuilder,
  glass: PartBuilder,
  centerOnLine: Vec2,
  dir: Vec2,
  ground: number,
  lowest: number,
  cableY: number,
  dims: StationDims,
  accent: number,
  queue: QueueZoneTarget | null = null,
  exit: ExitRampTarget | null = null,
): void {
  const { width, length, wall, roof, deck, houseOffset, cableOffset, compact } = dims;
  const yaw = Math.atan2(dir.x, dir.z);
  const bottom = lowest - 1.5;
  // Deck in Sitzhöhe (Sessel knapp darunter); beim Schlepplift (Deck 0) steht das Häuschen auf einem niedrigen Sockel.
  const floor = Math.max(deck, MIN_PLINTH);
  const baseTop = ground + floor;
  const hallHeight = wall - floor;
  const hallTop = ground + wall;
  // Mitte des Gebäudes (bei Schleppliften seitlich versetzt, siehe oben); `at3`: positive Seite = Talfahrt-Strang.
  const axis = centerOnLine;
  const center: Vec2 = { x: axis.x + dir.z * houseOffset, z: axis.z - dir.x * houseOffset };
  const mid = (a: number, b: number): number => (a + b) / 2;
  // Maßstab der Details (1 bei der 6er-Sesselbahn, nach der Breite; die Wandhöhe ist seit der hohen Halle kein Maß mehr)
  // und vereinfachte Bauweise für die kleinste Station.
  const k = Math.min(1.3, Math.max(0.45, width / 23));
  const small = compact;
  const p = (side: number, along: number, y: number): THREE.Vector3 => at3(center, dir, side, along, y);
  /** Kasten: Mitte (side, along, y), Größe quer × hoch × längs. */
  const bx = (side: number, along: number, y: number, sx: number, sy: number, sz: number, color: number): void => {
    solid.box(p(side, along, y), v(sx, sy, sz), yaw, color);
  };

  // Sockel aus Beton, dunkle Fußleiste und Plattform darüber. Die Oberseite der Plattform liegt genau auf Deckhöhe
  // (baseTop): Gäste stehen dort, die Sessel gleiten in Kniehöhe darüber (Sitzpunkt `CHAIR_DECK_DROP` über dem Deck).
  const plateTop = baseTop;
  solid.rbox(v(center.x, mid(bottom, plateTop - 0.3), center.z), v(width, plateTop - 0.3 - bottom, length), 0.35, CONCRETE_LIGHT, yaw);
  solid.rbox(p(0, 0, plateTop - 0.15), v(width + 0.9, 0.3, length + 0.9), 0.1, CONCRETE, yaw);
  bx(0, 0, plateTop - 0.45, width + 0.5, 0.22, length + 0.5, STEEL_DARK);
  // Schalungsfugen im Sockel (dünne dunklere Streifen an den Längs- und Stirnseiten).
  for (const t of small ? [0] : [-1 / 6, 1 / 6]) {
    bx(0, t * length, mid(bottom, baseTop - 0.25), width + 0.04, baseTop - 0.25 - bottom, 0.07, CONCRETE);
    bx(t * width, 0, mid(bottom, baseTop - 0.25), 0.07, baseTop - 0.25 - bottom, length + 0.04, CONCRETE);
  }

  // Seitenwände der Halle: Brüstung, Fensterfront mit schwarzen Pfosten, Sturz. Stirnseiten bleiben offen.
  const half = width / 2;
  const parapet = hallHeight * 0.28;
  const lintel = hallHeight * LINTEL_SHARE;
  const glassHeight = hallHeight - parapet - lintel;
  const glassY = baseTop + parapet + glassHeight / 2;
  const panes = small ? 3 : 5;
  const rim = 0.5 * k; // halbe Breite des Dachrands
  const eaveOut = half + 0.15 + rim; // Außenkante des Dachrands
  const overhang = 0.9 * k;
  const roofLength = length + overhang * 2;
  // Wandöffnung für den Zugang aus der Anstell-Zone: in der rechten Wand (Bergfahrt-Seite, `at3`-Seite −1),
  // dort sitzen die Drehkreuze. Bei der kleinsten Station (Schlepplift) gibt es keine.
  const zoneLayout = queue ? queueZoneLayout(queue.type, queue.which) : null;
  const exitLayout = exit ? exitRampLayout(exit.type) : null;
  const opening = small ? null : zoneLayout && zoneLayout.hasStair ? zoneLayout.opening : exitLayout && exitLayout.hasRamp ? exitLayout.opening : null;
  for (const s of [-1, 1]) {
    const wx = s * (half - 0.2);
    const cut = opening !== null && s === -1;
    const spans: [number, number][] = cut && opening ? [[-length / 2, opening[0]], [opening[1], length / 2]] : [[-length / 2, length / 2]];
    for (const [a0, a1] of spans) {
      const spanLength = a1 - a0;
      const spanMid = (a0 + a1) / 2;
      bx(wx, spanMid, baseTop + parapet / 2, 0.4, parapet, spanLength, PANEL);
      bx(s * (half - 0.05), spanMid, baseTop + parapet, 0.5, 0.1, spanLength, STEEL);
      glass.box(p(wx, spanMid, glassY), v(0.12, glassHeight, cut ? spanLength - 0.1 : spanLength - 0.2), yaw, GLASS);
    }
    bx(wx, 0, hallTop - lintel / 2, 0.4, lintel, length, HULL);
    for (let i = 0; i <= panes; i++) {
      const corner = i === 0 || i === panes;
      const depth = corner ? 0.5 * k : 0.2 * k;
      const along = -length / 2 + (length * i) / panes + (i === 0 ? depth / 2 : i === panes ? -depth / 2 : 0);
      // Pfosten in der Wandöffnung entfallen; an den Schnittkanten stehen eigene.
      if (cut && opening && along > opening[0] - 0.05 && along < opening[1] + 0.05) continue;
      bx(wx, along, glassY, corner ? 0.44 : 0.3, glassHeight, depth, FRAME);
    }
    if (cut && opening) {
      for (const edge of opening) bx(wx, edge, glassY, 0.44, glassHeight, 0.3 * k, FRAME);
    }
    // Dachrand der Hülle (steht über), Farbband des Lifts, Dachrinne mit Fallrohr.
    solid.rbox(p(s * (half + 0.15), 0, hallTop), v(rim * 2, 0.6 * k, roofLength), 0.22 * k, HULL, yaw);
    bx(s * (eaveOut + 0.02), 0, hallTop + 0.08 * k, 0.08, 0.2 * k, roofLength - 0.5 * k, accent);
    const gutterY = hallTop - 0.32 * k;
    const gutterX = s * (eaveOut - 0.05);
    solid.tube(p(gutterX, -roofLength / 2 + 0.2, gutterY), p(gutterX, roofLength / 2 - 0.2, gutterY), 0.1 * k, 0.1 * k, STEEL, 6);
    const pipeAlong = -length / 2 + 0.25;
    solid.tube(p(gutterX, pipeAlong, gutterY), p(s * (half + 0.12), pipeAlong, gutterY - 0.5 * k), 0.06 * k, 0.06 * k, STEEL, 5);
    solid.tube(p(s * (half + 0.12), pipeAlong, gutterY - 0.5 * k), p(s * (half + 0.12), pipeAlong, small ? baseTop : ground - 0.2), 0.06 * k, 0.06 * k, STEEL, 5);
    // Lampen unter dem Dachrand.
    for (const a of small ? [0] : [-length * 0.3, length * 0.3]) {
      bx(s * (half + 0.2), a, gutterY - 0.12 * k, 0.3 * k, 0.12 * k, 0.6 * k, LAMP);
    }
    // Schild am Dachrand (weiße Tafel mit Farbfeld, ohne Schrift).
    if (!small) {
      bx(s * (eaveOut + 0.05), 0, hallTop + 0.02 * k, 0.1, 0.5 * k, 2.0 * k, SIGN);
      bx(s * (eaveOut + 0.08), -0.55 * k, hallTop + 0.02 * k, 0.1, 0.32 * k, 0.6 * k, accent);
    }
  }

  // Dach: flaches Tonnengewölbe aus blauem Glas mit feinem Raster (Längsrippen und Querbögen), dunkle Randbögen.
  const arc = Math.PI * 0.94;
  const vaultY = hallTop + 0.2 * k;
  const rx = half + 0.15 + rim * 0.5;
  const roofCenter = p(0, 0, vaultY);
  glass.vault(roofCenter, roofLength - 0.1, rx, roof, arc, GLASS_ROOF, yaw, 18);
  const ribs = small ? 9 : 19;
  const ribThickness = Math.max(0.05, 0.07 * k);
  for (let j = 1; j < ribs; j++) {
    const theta = -arc / 2 + (arc * j) / ribs;
    const side = (rx + 0.02) * Math.sin(theta);
    const y = vaultY + (roof + 0.02) * Math.cos(theta);
    solid.beam(p(side, -roofLength / 2, y), p(side, roofLength / 2, y), ribThickness, HULL);
  }
  const arches = Math.max(2, Math.round(length / (small ? 2 : 2.4)));
  for (let i = 1; i < arches; i++) {
    const a = -length / 2 + (length * i) / arches;
    solid.vault(p(0, a, vaultY), 0.14 * k, rx + 0.04, roof + 0.04, arc, HULL, yaw, 18);
  }
  for (const e of [-1, 1]) {
    solid.vault(p(0, e * (roofLength / 2 - 0.25 * k), vaultY), 0.5 * k, rx + 0.1, roof + 0.1, arc, HULL, yaw, 18);
    solid.vault(p(0, e * (roofLength / 2 - 0.02), vaultY), 0.08, rx + 0.12, roof + 0.12, arc, accent, yaw, 18);
  }

  // Zugang: Treppe, Drehkreuze, Geländer und Gassen der Anstell-Zone (`addQueueZone`) statt der früheren Treppe
  // an der Seite. `rise` (Deckhöhe über dem Gelände) bestimmt noch die Höhe des Technikraums.
  const rise = baseTop - ground;
  if (queue) {
    addQueueZone(solid, queue.type, queue.which, axis, dir, baseTop, queue.groundAt);
  }
  if (exit && !small) addExitRamp(solid, exit.type, axis, dir, baseTop, exit.groundAt);

  if (!small) {
    // Technik- und Schalterraum an der linken Seite auf dem Gelände: dunkler Kasten mit Flachdach, Tür und Fenstern.
    const roomW = 2.4 * k;
    const roomL = 3.2 * k;
    const roomH = Math.min(2.7 * k, rise - 0.4);
    const roomX = -(half + roomW / 2);
    const roomA = length * 0.2;
    const roomFace = -(half + roomW);
    solid.rbox(p(roomX, roomA, mid(bottom, ground + roomH)), v(roomW, ground + roomH - bottom, roomL), 0.1, PANEL, yaw);
    bx(roomX - 0.1, roomA, ground + roomH + 0.08, roomW + 0.5, 0.16, roomL + 0.5, HULL);
    bx(roomX, roomA, ground + 0.15, roomW + 0.12, 0.3, roomL + 0.12, CONCRETE);
    const roomDoorH = Math.min(2.0 * k, roomH - 0.4);
    const roomDoorA = roomA - roomL * 0.24;
    bx(roomFace - 0.02, roomDoorA, ground + 0.3 + roomDoorH / 2, 0.08, roomDoorH + 0.12, 1.0 * k + 0.14, FRAME);
    bx(roomFace - 0.05, roomDoorA, ground + 0.3 + roomDoorH / 2, 0.08, roomDoorH, 1.0 * k, DOOR);
    bx(roomFace - 0.1, roomDoorA + 0.34 * k, ground + 0.3 + roomDoorH * 0.48, 0.06, 0.08, 0.2 * k, STEEL);
    // Schalterfenster neben der Tür und Fenster an der Stirnseite, jeweils mit Rahmen.
    const winY = ground + 0.3 + roomDoorH * 0.68;
    bx(roomFace - 0.02, roomA + roomL * 0.22, winY, 0.08, 0.95 * k, 1.3 * k, FRAME);
    glass.box(p(roomFace - 0.07, roomA + roomL * 0.22, winY), v(0.05, 0.8 * k, 1.15 * k), yaw, GLASS);
    bx(roomFace - 0.12, roomA + roomL * 0.22, winY - 0.48 * k, 0.3, 0.06, 1.3 * k, STEEL);
    bx(roomX, roomA + roomL / 2 + 0.02, winY, roomW * 0.62, 0.95 * k, 0.08, FRAME);
    glass.box(p(roomX, roomA + roomL / 2 + 0.07, winY), v(roomW * 0.62 - 0.15, 0.8 * k, 0.05), yaw, GLASS);
    // Lampe über der Tür und Hinweisschild daneben.
    bx(roomFace - 0.12, roomDoorA, ground + 0.3 + roomDoorH + 0.25 * k, 0.22, 0.12, 0.5 * k, LAMP);
    bx(roomFace - 0.04, roomA - roomL * 0.44, winY, 0.06, 0.5 * k, 0.4 * k, WARN);

    // Leiter vom Gelände zur Plattform (zwei Holme, Sprossen), Holme stehen als Handlauf über. Sie steht auf der linken
    // Seite (Talfahrt), die rechte gehört dem Zugang aus der Anstell-Zone.
    const ladderX = half + 0.62;
    const ladderA = -length * 0.28;
    const ladderTop = baseTop + 1.1;
    for (const o of [-0.26, 0.26]) {
      solid.tube(p(ladderX, ladderA + o, ground - 0.2), p(ladderX, ladderA + o, ladderTop), 0.045, 0.045, STEEL, 5);
      solid.tube(p(ladderX, ladderA + o, ladderTop), p(half - 0.3, ladderA + o, ladderTop), 0.045, 0.045, STEEL, 5);
    }
    for (let y = ground + 0.4; y < baseTop + 0.2; y += 0.45) {
      bx(ladderX, ladderA, y, 0.06, 0.06, 0.52, STEEL);
    }
    bx(half + 0.03, ladderA + 1.0, baseTop - 1.0, 0.06, 0.55, 0.55, WARN);
  }

  // Seilumlenkung: Scheibe auf Seilhöhe, Radius = Seilversatz (die Seilstränge laufen auf ihrem Rand, die Wendekurve der
  // Fahrzeuge in lift-render.ts hat denselben Radius). Mitte auf der Fahrlinie, auch wenn das Gebäude versetzt steht.
  const wheel = stationWheel(cableY, cableOffset);
  const pa = (side: number, along: number, y: number): THREE.Vector3 => at3(axis, dir, side, along, y);
  solid.disc(pa(0, 0, wheel.y), wheel.radius, 0.45, STEEL_DARK);
  solid.disc(pa(0, 0, wheel.y + 0.05), wheel.radius * 0.82, 0.5, STEEL);
  const hubTop = wheel.y + 0.6;
  solid.disc(pa(0, 0, wheel.y + 0.2), Math.min(1.1, wheel.radius * 0.22), 0.5, ROLLER_HUB);
  if (small) {
    // Schlepplift: Stahlportal über der freien Startspur. Zwei Pfosten stehen quer zur Fahrtrichtung zu beiden Seiten
    // der Spur, der Querträger trägt die Achse der Scheibe über die Spur; Gäste starten am Boden, das Seil läuft
    // nicht über das Häuschen (es steht neben dem Talfahrt-Strang).
    const span = DRAG_PORTAL_HALF_SPAN;
    const beamY = hubTop + 0.9;
    solid.tube(pa(0, 0, hubTop), pa(0, 0, beamY), 0.12, 0.12, STEEL_DARK, 6);
    solid.beam(pa(-span, 0, beamY), pa(span, 0, beamY), 0.4, STEEL_DARK);
    for (const s of [-1, 1]) {
      solid.tube(pa(s * span, 0, bottom), pa(s * span, 0, beamY), 0.2, 0.17, STEEL, 8);
      solid.rbox(pa(s * span, 0, mid(bottom, ground + 0.4)), v(0.9, ground + 0.4 - bottom, 0.9), 0.1, CONCRETE, yaw);
      solid.beam(pa(s * span, 0, beamY - 2.2), pa(s * (span - 1.5), 0, beamY), 0.12, STEEL_DARK);
    }
  } else {
    // Seilbahn: Die Scheibe hängt an zwei schrägen Trägern, die von den Oberkanten der beiden Längswände zur Achse der
    // Scheibe laufen (Ebene quer zur Fahrtrichtung, durch die Stationsmitte). Sie liegen über beiden Strängen und
    // unter dem Dach; die Fahrzeuge hängen unter dem Seil.
    const wallY = hallTop - 0.25;
    for (const s of [-1, 1]) {
      solid.beam(pa(s * (half - 0.2), 0, wallY), pa(s * 0.5, 0, hubTop), 0.3, STEEL_DARK);
    }
    solid.rbox(pa(0, 0, hubTop), v(1.4, 0.3, 0.6), 0.08, STEEL_DARK, yaw);
  }
}
