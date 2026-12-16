// Stationen der Lifte als Geometrie (Darstellung), Nachbau nach Fotos: Station mit Betonsockel, Treppe,
// Fensterfronten an den Längsseiten, dunklem Dachrand, blauem Glasgewölbe im feinen Raster und farbigem Dachband; Stütze als konischer Stahlmast auf Betonfundament mit Leiter,
// Traverse und Rollenbatterien. Die Stationen sind bei allen Lifttypen gleich gebaut und unterscheiden sich in der Größe
// (und im Farbband); der Schlepplift hat die kleinste. Glas kommt in einen eigenen `PartBuilder` (durchscheinend gezeichnet).
import * as THREE from 'three';
import {
  DRAG_PORTAL_HALF_SPAN,
  MIN_PLINTH,
  TECH_ROOM_BASE_MARGIN,
  techRoomAlongMid,
  TECH_ROOM_LENGTH,
  TECH_ROOM_WIDTH,
  exitRampLayout,
  queueZoneLayout,
  stationWheel,
  type StationSpec,
} from '../core/station-layout';
import type { Vec2 } from '../core/state';
import { PartBuilder } from '../render/parts-render';
import { addHallBody, type HallLevels } from './station-hall-render';
import { hallSections, mitreWiden, type StationBend } from './station-bend';
import { TECH_BAY_HEAD, TECH_BAY_SILL, TECH_BAY_WALL, TECH_COUNTER_DEPTH, TECH_ROOM_FLOOR, techBay, techRoomHeight } from './station-detail';
import { addExitRamp, addQueueZone, type ExitRampTarget, type QueueZoneTarget } from './queue-zone-render';
import { CONCRETE, CONCRETE_LIGHT, ROOF_OVERHANG, stationWallMid, DOOR, FRAME, GLASS, HULL, LAMP, PANEL, STEEL, STEEL_DARK, ROLLER_HUB, WARN, at3, v } from './station-kit-render';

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
  bend: StationBend | null = null,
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
  // Feste Absolutmaße (inzwischenßstab 1,8 m): keine Skalierung der Details mit der Stationsbreite mehr.
  const small = compact;
  const p = (side: number, along: number, y: number): THREE.Vector3 => at3(center, dir, side, along, y);
  /** Kasten: Mitte (side, along, y), Größe quer × hoch × längs. */
  const bx = (side: number, along: number, y: number, sx: number, sy: number, sz: number, color: number): void => {
    solid.box(p(side, along, y), v(sx, sy, sz), yaw, color);
  };

  // Halle (Sockel, Wände, Dach): gerade, oder an der Mittelstation mit Knick in zwei Hälften je Seilabschnitt (station-bend.ts).
  const half = width / 2;
  const wallMid = stationWallMid(half);
  // Wandöffnung für den Zugang aus der Anstell-Zone: in der rechten Wand (Bergfahrt-Seite, `at3`-Seite −1),
  // dort sitzen die Drehkreuze. Bei der kleinsten Station (Schlepplift) gibt es keine.
  const zoneLayout = queue ? queueZoneLayout(queue.type, queue.which) : null;
  const exitLayout = exit ? exitRampLayout(exit.type) : null;
  const opening = small ? null : zoneLayout && zoneLayout.hasStair ? zoneLayout.opening : exitLayout && exitLayout.hasRamp ? exitLayout.opening : null;
  const sections = hallSections(center, dir, width, length, ROOF_OVERHANG, bend && !small && houseOffset === 0 ? bend : null);
  const levels: HallLevels = { width, roof, bottom, baseTop, hallTop, hallHeight, ground, small };
  for (const section of sections) addHallBody(solid, glass, section, levels, accent, opening);
  // Die Scheibenträger hängen an den Gehrungspunkten der Wände (bei Knick etwas weiter außen als die halbe Breite).
  const hangWidth = bend && sections.length > 1 ? mitreWiden(bend) : 1;

  // Zugang: Treppe, Drehkreuze, Geländer und Gassen der Anstell-Zone (`addQueueZone`) statt der früheren Treppe
  // an der Seite. `rise` (Deckhöhe über dem Gelände) bestimmt noch die Höhe des Technikraums.
  const rise = baseTop - ground;
  if (queue) {
    addQueueZone(solid, queue.type, queue.which, axis, dir, baseTop, queue.groundAt);
  }
  if (exit && !small) addExitRamp(solid, exit.type, axis, dir, baseTop, exit.groundAt);

  if (!small) {
    // Technik- und Schalterraum auf dem Gelände neben der Wand (hinter der Wandöffnung, in Fahrtrichtung): Kasten mit
    // Flachdach, Tür (2,1 × 1,0 m) und Fenstern, echte Maße (Grundriss `techRoomRect`, core/station-specs.ts: gleiche Quelle wie das Hindernis).
    const roomW = TECH_ROOM_WIDTH;
    const roomL = TECH_ROOM_LENGTH;
    const roomH = techRoomHeight(rise);
    const roomX = -(half + roomW / 2);
    const roomA = techRoomAlongMid(length);
    const roomFace = -(half + roomW);
    // Talstation: der Raum ist ein Schalter mit offener Fensteröffnung (`techBay`, station-detail.ts), dahinter steht der Liftwart
    // (`station-detail-render.ts`). Die Außenmaße bleiben genau die des Hindernisses `techRoomRect`; der Raum ist nur im Bereich der Öffnung
    // hohl (Boden, Rückwand zur Halle, Außenwand mit Öffnung). Die übrigen Stationen behalten den geschlossenen Kasten mit Schalterfenster aus Glas.
    const bay = queue && queue.which === 'bottom' ? techBay(queue.type) : null;
    const roomTop = ground + roomH;
    const roomBox = (a0: number, a1: number): void => {
      if (a1 - a0 < 0.01) return;
      solid.box(p(roomX, (a0 + a1) / 2, mid(bottom, roomTop)), v(roomW, roomTop - bottom, a1 - a0), yaw, PANEL);
    };
    if (bay) {
      roomBox(roomA - roomL / 2, bay.along0);
      roomBox(bay.along1, roomA + roomL / 2);
    } else {
      roomBox(roomA - roomL / 2, roomA + roomL / 2);
    }
    bx(roomX - 0.05, roomA, ground + roomH + 0.06, roomW + 0.3, 0.12, roomL + 0.3, HULL);
    bx(roomX, roomA, ground + 0.1, roomW + TECH_ROOM_BASE_MARGIN, 0.2, roomL + TECH_ROOM_BASE_MARGIN, CONCRETE);
    const roomDoorH = 2.1;
    const roomDoorA = roomA - roomL * 0.24;
    bx(roomFace - 0.02, roomDoorA, ground + 0.2 + roomDoorH / 2, 0.06, roomDoorH + 0.1, 1.0 + 0.1, FRAME);
    bx(roomFace - 0.04, roomDoorA, ground + 0.2 + roomDoorH / 2, 0.06, roomDoorH, 1.0, DOOR);
    bx(roomFace - 0.08, roomDoorA + 0.38, ground + 0.2 + roomDoorH * 0.48, 0.05, 0.08, 0.14, STEEL);
    // Schalterfenster neben der Tür und Fenster an der Stirnseite, jeweils mit Rahmen.
    const winY = ground + 0.2 + roomDoorH * 0.68;
    if (bay) {
      const bayW = bay.along1 - bay.along0;
      const floorY = ground + TECH_ROOM_FLOOR;
      // Boden und helle Rückwand zur Halle, Außenwand unter der Brüstung und über dem Sturz.
      bx(roomX, bay.alongMid, mid(bottom, ground + 0.1), roomW, ground + 0.1 - bottom, bayW, CONCRETE);
      bx(-(half + 0.05), bay.alongMid, mid(floorY, roomTop), 0.1, roomTop - floorY, bayW, CONCRETE_LIGHT);
      bx(-(half + roomW - TECH_BAY_WALL / 2), bay.alongMid, floorY + TECH_BAY_SILL / 2, TECH_BAY_WALL, TECH_BAY_SILL, bayW, PANEL);
      bx(-(half + roomW - TECH_BAY_WALL / 2), bay.alongMid, mid(floorY + TECH_BAY_HEAD, roomTop), TECH_BAY_WALL, roomTop - floorY - TECH_BAY_HEAD, bayW, PANEL);
      // Rahmen der Öffnung, Fensterbank und Tresen mit Unterbau innen.
      const frameSide = -(half + roomW) - 0.01;
      for (const a of [bay.along0 + 0.04, bay.along1 - 0.04]) bx(frameSide, a, floorY + (TECH_BAY_SILL + TECH_BAY_HEAD) / 2, 0.1, TECH_BAY_HEAD - TECH_BAY_SILL, 0.08, FRAME);
      for (const y of [TECH_BAY_SILL, TECH_BAY_HEAD]) bx(frameSide, bay.alongMid, floorY + y, 0.1, 0.08, bayW, FRAME);
      bx(roomFace - 0.09, bay.alongMid, floorY + TECH_BAY_SILL + 0.02, 0.2, 0.05, bayW, STEEL);
      const counterSide = -(half + roomW - TECH_BAY_WALL - TECH_COUNTER_DEPTH / 2);
      bx(counterSide, bay.alongMid, floorY + (TECH_BAY_SILL - 0.05) / 2, TECH_COUNTER_DEPTH, TECH_BAY_SILL - 0.05, bayW - 0.1, 0x59616b);
      bx(counterSide, bay.alongMid, floorY + TECH_BAY_SILL - 0.025, TECH_COUNTER_DEPTH, 0.05, bayW - 0.1, CONCRETE_LIGHT);
    } else {
      bx(roomFace - 0.02, roomA + roomL * 0.22, winY, 0.06, 0.9, 1.1, FRAME);
      glass.box(p(roomFace - 0.05, roomA + roomL * 0.22, winY), v(0.04, 0.8, 1.0), yaw, GLASS);
      bx(roomFace - 0.09, roomA + roomL * 0.22, winY - 0.46, 0.2, 0.05, 1.1, STEEL);
    }
    bx(roomX, roomA + roomL / 2 + 0.02, winY, roomW * 0.5, 0.9, 0.06, FRAME);
    glass.box(p(roomX, roomA + roomL / 2 + 0.05, winY), v(roomW * 0.5 - 0.1, 0.8, 0.04), yaw, GLASS);
    // Lampe über der Tür und Hinweisschild daneben.
    bx(roomFace - 0.08, roomDoorA, ground + 0.2 + roomDoorH + 0.15, 0.15, 0.1, 0.3, LAMP);
    bx(roomFace - 0.03, roomA - roomL * 0.44, winY, 0.04, 0.4, 0.3, WARN);

    // Leiter vom Gelände zur Plattform (zwei Holme, Sprossen), Holme stehen als Handlauf über. Sie steht auf der linken
    // Seite (Talfahrt), die rechte gehört dem Zugang aus der Anstell-Zone.
    // Bei geteilter Halle (Knick) steht sie an der Wand des einlaufenden Teils, dessen Richtung sie folgt.
    const ladderFrame = sections[0] ?? { center, dir };
    const lp = (side: number, along: number, y: number): THREE.Vector3 => at3(ladderFrame.center, ladderFrame.dir, side, along, y);
    const ladderX = half + 0.45;
    const ladderA = -length * 0.28;
    const ladderTop = baseTop + 1.1;
    for (const o of [-0.22, 0.22]) {
      solid.tube(lp(ladderX, ladderA + o, ground - 0.2), lp(ladderX, ladderA + o, ladderTop), 0.03, 0.03, STEEL, 5);
      solid.tube(lp(ladderX, ladderA + o, ladderTop), lp(half - 0.2, ladderA + o, ladderTop), 0.03, 0.03, STEEL, 5);
    }
    const ladderYaw = Math.atan2(ladderFrame.dir.x, ladderFrame.dir.z);
    for (let y = ground + 0.4; y < baseTop + 0.2; y += 0.3) {
      solid.box(lp(ladderX, ladderA, y), v(0.04, 0.04, 0.44), ladderYaw, STEEL);
    }
    solid.box(lp(half + 0.03, ladderA + 0.9, baseTop - 0.9), v(0.04, 0.4, 0.4), ladderYaw, WARN);
  }

  // Seilumlenkung: Scheibe auf Seilhöhe, Radius = Seilversatz (die Seilstränge laufen auf ihrem Rand, die Wendekurve der
  // Fahrzeuge in lift-render.ts hat denselben Radius). Mitte auf der Fahrlinie, auch wenn das Gebäude versetzt steht.
  const wheel = stationWheel(cableY, cableOffset);
  const pa = (side: number, along: number, y: number): THREE.Vector3 => at3(axis, dir, side, along, y);
  solid.disc(pa(0, 0, wheel.y), wheel.radius, 0.25, STEEL_DARK);
  solid.disc(pa(0, 0, wheel.y + 0.04), wheel.radius * 0.84, 0.3, STEEL);
  const hubTop = wheel.y + 0.3;
  solid.disc(pa(0, 0, wheel.y + 0.1), Math.min(0.35, wheel.radius * 0.2), 0.34, ROLLER_HUB);
  if (small) {
    // Schlepplift: Stahlportal über der freien Startspur. Zwei Pfosten stehen quer zur Fahrtrichtung zu beiden Seiten
    // der Spur, der Querträger trägt die Achse der Scheibe über die Spur; Gäste starten am Boden, das Seil läuft
    // nicht über das Häuschen (es steht neben dem Talfahrt-Strang).
    const span = DRAG_PORTAL_HALF_SPAN;
    const beamY = hubTop + 0.3;
    solid.tube(pa(0, 0, hubTop), pa(0, 0, beamY), 0.05, 0.05, STEEL_DARK, 6);
    solid.beam(pa(-span, 0, beamY), pa(span, 0, beamY), 0.2, STEEL_DARK);
    for (const s of [-1, 1]) {
      solid.tube(pa(s * span, 0, bottom), pa(s * span, 0, beamY), 0.11, 0.09, STEEL, 8);
      solid.rbox(pa(s * span, 0, mid(bottom, ground + 0.3)), v(0.5, ground + 0.3 - bottom, 0.5), 0.05, CONCRETE, yaw);
      solid.beam(pa(s * span, 0, beamY - 1.2), pa(s * (span - 0.6), 0, beamY), 0.06, STEEL_DARK);
    }
  } else {
    // Seilbahn: Die Scheibe hängt an zwei schrägen Trägern, die von den Oberkanten der beiden Längswände zur Achse der
    // Scheibe laufen (Ebene quer zur Fahrtrichtung, durch die Stationsmitte). Sie liegen über beiden Strängen und
    // unter dem Dach; die Fahrzeuge hängen unter dem Seil.
    const wallY = hallTop - 0.2;
    for (const s of [-1, 1]) {
      solid.beam(pa(s * wallMid * hangWidth, 0, wallY), pa(s * 0.3, 0, hubTop), 0.18, STEEL_DARK);
    }
    solid.rbox(pa(0, 0, hubTop), v(0.8, 0.2, 0.4), 0.05, STEEL_DARK, yaw);
  }
}
