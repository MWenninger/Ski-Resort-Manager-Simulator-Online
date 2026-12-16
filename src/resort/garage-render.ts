// Darstellung der Garage (Nachbau nach einer Bildvorlage: weiße Betonhalle mit flachem Dach und Brüstung, vier große
// Sektionaltore, hohe schmale Fenster an der Längsseite) und der Pistenraupen davor. Eine Garage hat vier Stellplätze;
// jede Raupe steht vor ihrem Tor, das dann offen ist. Nachts läuft die Spielzeit nicht (Nachtsprung), daher gibt es keine
// Fahrt. Liest nur, schreibt nie in den Zustand. Front zeigt nach +z.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GARAGE_BAYS, GARAGE_DEPTH, GARAGE_PIER, GARAGE_SCALE, GARAGE_WIDTH, garageBayWidth } from '../core/building-dims';
import type { Garage } from '../core/state';
import type { Terrain } from '../core/terrain';
import { PartBuilder } from '../render/parts-render';
import { BUILDING_COLORS, vec as v } from '../render/building-kit';
import { buildingRadius } from './building-lod';
import { buildFarShell, createBuildingLod, FarBatch } from './building-far-render';
import { createGlassMaterial, createSurfaceMaterial } from '../render/surface-material';

/** Grundmaße der Garage in Metern (Breite, Tiefe, Tore und Pfeiler stehen in `core/building-dims.ts`, auch für die Hindernisse des Fahrmodus). */
const WIDTH = GARAGE_WIDTH;
const DEPTH = GARAGE_DEPTH;
const WALL_HEIGHT = 5;
const FOUNDATION = 3;
const GATE_HEIGHT = 4.2;
const BAYS = GARAGE_BAYS;
const PIER = GARAGE_PIER;
const BAY_WIDTH = garageBayWidth();
/** Vor dem Tor parkt die Raupe so weit (m) von der Hallenfront. */
const CAT_FRONT = DEPTH / 2 + 3.3;

const COLOR = {
  wall: 0xeceae4,
  wallShade: 0xd5d3cc,
  roof: 0x9aa3ab,
  roofRim: 0xb4bbc1,
  snow: BUILDING_COLORS.snow,
  door: 0x4a5058,
  doorFrame: 0x2f3338,
  inside: 0x24272b,
  glass: 0x6f8394,
  vent: 0x80888f,
  body: 0xe9731c,
  bodyDark: 0xc15a10,
  track: 0x26282b,
  wheel: 0x55595e,
  blade: 0xf0b21a,
  light: 0xffb020,
};

/** Mitte des Stellplatzes `i` (x-Richtung); nach ihr werden Tore und Raupen in `update` gesetzt. */
export const garageBayX = (i: number): number => -WIDTH / 2 + PIER + BAY_WIDTH / 2 + i * (BAY_WIDTH + PIER);

export interface GarageResources {
  readonly hall: THREE.BufferGeometry;
  readonly hallGlass: THREE.BufferGeometry;
  readonly doorClosed: THREE.BufferGeometry;
  readonly doorClosedGlass: THREE.BufferGeometry;
  readonly doorOpen: THREE.BufferGeometry;
  /** Fernstufe: Kasten mit Flachdach in den Maßen der Halle, ohne Tore, Fenster und Raupen. */
  readonly far: THREE.BufferGeometry;
  readonly cat: THREE.BufferGeometry;
  readonly catGlass: THREE.BufferGeometry;
  readonly solidMaterial: THREE.MeshLambertMaterial;
  readonly glassMaterial: THREE.MeshLambertMaterial;
  /** Sammelmesh aller fernen Garagen (ein Zeichenaufruf); die Ansicht hängt `farBatch.mesh` in die Szene und ruft `farBatch.flush()` je Bild. */
  readonly farBatch: FarBatch;
  dispose(): void;
}

/** Halle: Sockel, Wände mit Torpfeilern, Sturz, Seitenfenster, Flachdach mit Brüstung, Schnee und Lüftern. */
function buildHall(): { solid: THREE.BufferGeometry; glass: THREE.BufferGeometry } {
  const solid = new PartBuilder();
  const glass = new PartBuilder();
  const hw = WIDTH / 2;
  const hd = DEPTH / 2;
  // Sockel (tief im Hang) und Rückwand, Seitenwände, Torpfeiler und Sturz an der Front.
  solid.box(v(0, (WALL_HEIGHT - FOUNDATION) / 2, -hd + 0.25), v(WIDTH, WALL_HEIGHT + FOUNDATION, 0.5), 0, COLOR.wall);
  solid.box(v(0, -FOUNDATION / 2 - 0.2, 0), v(WIDTH + 0.2, FOUNDATION, DEPTH + 0.2), 0, COLOR.wallShade);
  for (const sx of [-1, 1]) solid.box(v(sx * (hw - 0.25), WALL_HEIGHT / 2, 0), v(0.5, WALL_HEIGHT, DEPTH), 0, COLOR.wall);
  for (let i = 0; i <= BAYS; i++) {
    const x = -hw + PIER / 2 + i * (BAY_WIDTH + PIER);
    solid.box(v(x, WALL_HEIGHT / 2, hd - 0.3), v(PIER, WALL_HEIGHT, 0.6), 0, COLOR.wall);
  }
  solid.box(v(0, GATE_HEIGHT + (WALL_HEIGHT - GATE_HEIGHT) / 2, hd - 0.3), v(WIDTH, WALL_HEIGHT - GATE_HEIGHT, 0.6), 0, COLOR.wall);
  // Dunkles Innere hinter den Toren (Boden und Rückwand), damit offene Tore nicht in die Leere sehen.
  solid.box(v(0, 0.05, 0), v(WIDTH - 1, 0.1, DEPTH - 0.6), 0, COLOR.inside);
  // Hohe schmale Fenster in den Seitenwänden: je Seite vier, mit zwei Querstreben.
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const z = -hd + 1.4 + i * ((DEPTH - 2.8) / 3);
      const x = sx * (hw - 0.02);
      solid.box(v(x, 2.9, z), v(0.14, 3.0, 1.0), 0, COLOR.doorFrame);
      glass.box(v(x + sx * 0.04, 2.9, z), v(0.08, 2.7, 0.8), 0, COLOR.glass);
      for (const y of [2.2, 3.0, 3.8]) solid.box(v(x + sx * 0.07, y, z), v(0.06, 0.08, 0.9), 0, COLOR.doorFrame);
    }
  }
  // Flachdach: Platte, umlaufende Brüstung, Schnee innerhalb, zwei Lüfter.
  solid.box(v(0, WALL_HEIGHT + 0.15, 0), v(WIDTH + 0.4, 0.3, DEPTH + 0.4), 0, COLOR.roof);
  const rim = 0.5;
  solid.box(v(0, WALL_HEIGHT + 0.5, hd + 0.2 - rim / 2 + 0.1), v(WIDTH + 0.4, 0.4, rim), 0, COLOR.roofRim);
  solid.box(v(0, WALL_HEIGHT + 0.5, -hd - 0.2 + rim / 2 - 0.1), v(WIDTH + 0.4, 0.4, rim), 0, COLOR.roofRim);
  for (const sx of [-1, 1]) solid.box(v(sx * (hw + 0.2 - rim / 2 + 0.1), WALL_HEIGHT + 0.5, 0), v(rim, 0.4, DEPTH + 0.4), 0, COLOR.roofRim);
  solid.box(v(0, WALL_HEIGHT + 0.45, 0), v(WIDTH - 0.9, 0.2, DEPTH - 0.9), 0, COLOR.snow);
  for (const x of [-4.5, 3.5]) {
    solid.box(v(x, WALL_HEIGHT + 0.95, -1.5), v(1.4, 0.8, 1.4), 0, COLOR.vent);
    solid.box(v(x, WALL_HEIGHT + 1.4, -1.5), v(1.6, 0.12, 1.6), 0, COLOR.snow);
  }
  return { solid: solid.build(), glass: glass.build() };
}

/** Geschlossenes Sektionaltor in der Bucht (Mitte bei x = 0, vorn bei z = DEPTH/2): dunkle Paneele mit Fensterstreifen. */
function buildClosedDoor(): { solid: THREE.BufferGeometry; glass: THREE.BufferGeometry } {
  const solid = new PartBuilder();
  const glass = new PartBuilder();
  const z = DEPTH / 2 - 0.2;
  solid.box(v(0, GATE_HEIGHT / 2, z), v(BAY_WIDTH, GATE_HEIGHT, 0.14), 0, COLOR.door);
  const rows = 5;
  const rowHeight = GATE_HEIGHT / rows;
  for (let i = 0; i < rows; i++) {
    const y = rowHeight * (i + 0.5);
    solid.box(v(0, rowHeight * i + 0.04, z + 0.09), v(BAY_WIDTH, 0.08, 0.06), 0, COLOR.doorFrame);
    glass.box(v(0, y, z + 0.1), v(BAY_WIDTH - 0.5, rowHeight - 0.28, 0.05), 0, COLOR.glass);
    for (const sx of [-1, 0, 1]) solid.box(v(sx * (BAY_WIDTH / 2 - 0.12), y, z + 0.11), v(0.1, rowHeight - 0.2, 0.05), 0, COLOR.doorFrame);
  }
  solid.box(v(0, GATE_HEIGHT - 0.05, z + 0.1), v(BAY_WIDTH, 0.12, 0.08), 0, COLOR.doorFrame);
  return { solid: solid.build(), glass: glass.build() };
}

/** Offenes Tor: nur der aufgerollte Behang oben unter dem Sturz und die Führungsschienen an den Pfeilern. */
function buildOpenDoor(): THREE.BufferGeometry {
  const solid = new PartBuilder();
  const z = DEPTH / 2 - 0.3;
  solid.box(v(0, GATE_HEIGHT - 0.25, z - 0.6), v(BAY_WIDTH, 0.5, 1.2), 0, COLOR.door);
  for (const sx of [-1, 1]) solid.box(v(sx * (BAY_WIDTH / 2 - 0.05), GATE_HEIGHT / 2, z + 0.15), v(0.1, GATE_HEIGHT, 0.12), 0, COLOR.doorFrame);
  solid.box(v(0, GATE_HEIGHT / 2, -DEPTH / 2 + 0.6), v(BAY_WIDTH, GATE_HEIGHT, 0.1), 0, COLOR.inside);
  return solid.build();
}

/** Pistenraupe: orangener Rumpf, Kabine mit Glas, zwei Ketten mit Laufrädern, Räumschild, Heckfräse, Warnleuchte. Ursprung am Boden, Front +z. */
/** Fernstufe der Garage: Sockel, Wandkasten, Flachdach mit Schnee in den Maßen von `buildHall`. */
function buildGarageFar(): THREE.BufferGeometry {
  return buildFarShell({
    width: WIDTH,
    depth: DEPTH,
    foundation: FOUNDATION,
    foundationColor: COLOR.wallShade,
    bands: [{ height: WALL_HEIGHT, color: COLOR.wall }],
    roof: { kind: 'flat', overhang: 0.2, thickness: 0.3, color: COLOR.roof },
  });
}

function buildCat(): { solid: THREE.BufferGeometry; glass: THREE.BufferGeometry } {
  const solid = new PartBuilder();
  const glass = new PartBuilder();
  // Ketten mit Antriebs- und Laufrädern.
  for (const sx of [-1, 1]) {
    const x = sx * 1.2;
    solid.rbox(v(x, 0.55, 0), v(0.9, 1.1, 4.0), 0.3, COLOR.track);
    for (const z of [-1.55, -0.55, 0.45, 1.5]) solid.roller(v(x + sx * 0.46, 0.55, z), 0.42, 0.06, 0, COLOR.wheel);
  }
  // Rumpf und Motorhaube, Kabine mit Glasscheiben und Dach.
  solid.rbox(v(0, 1.35, 0), v(2.5, 0.9, 3.6), 0.25, COLOR.body);
  solid.rbox(v(0, 1.95, 1.1), v(2.0, 0.5, 1.5), 0.2, COLOR.body);
  solid.rbox(v(0, 2.65, -0.55), v(2.0, 1.4, 1.7), 0.2, COLOR.bodyDark);
  glass.rbox(v(0, 2.7, -0.55), v(2.06, 1.0, 1.76), 0.15, COLOR.glass);
  solid.rbox(v(0, 3.42, -0.55), v(2.2, 0.14, 1.9), 0.06, COLOR.body);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) solid.box(v(sx * 0.98, 2.65, -0.55 + sz * 0.82), v(0.1, 1.3, 0.1), 0, COLOR.track);
  // Warnleuchte und Auspuff.
  solid.tube(v(0, 3.5, -0.9), v(0, 3.75, -0.9), 0.18, 0.18, COLOR.light, 8);
  solid.tube(v(0.7, 2.0, 0.45), v(0.7, 3.1, 0.45), 0.09, 0.09, COLOR.track, 6);
  // Räumschild vorn mit zwei Armen, Heckfräse hinten.
  solid.rbox(v(0, 0.95, 2.95), v(3.7, 1.2, 0.35), 0.1, COLOR.blade, 0, -0.12);
  for (const sx of [-1, 1]) solid.tube(v(sx * 0.9, 1.0, 1.7), v(sx * 1.2, 0.9, 2.85), 0.1, 0.1, COLOR.track, 6);
  solid.rbox(v(0, 0.65, -2.35), v(3.3, 0.8, 0.8), 0.15, COLOR.track);
  return { solid: solid.build(), glass: glass.build() };
}

export function createGarageResources(): GarageResources {
  const hall = buildHall();
  const door = buildClosedDoor();
  const cat = buildCat();
  const doorOpen = buildOpenDoor();
  const far = buildGarageFar();
  const solidMaterial = createSurfaceMaterial({ vertexColors: true });
  const glassMaterial = createGlassMaterial(0.55);
  const farBatch = new FarBatch('garage-far-batch', solidMaterial);
  return {
    farBatch,
    hall: hall.solid,
    hallGlass: hall.glass,
    doorClosed: door.solid,
    doorClosedGlass: door.glass,
    doorOpen,
    far,
    cat: cat.solid,
    catGlass: cat.glass,
    solidMaterial,
    glassMaterial,
    dispose() {
      for (const g of [hall.solid, hall.glass, door.solid, door.glass, doorOpen, cat.solid, cat.glass, far]) g.dispose();
      farBatch.dispose();
      solidMaterial.dispose();
      glassMaterial.dispose();
    },
  };
}

export interface GarageVisual {
  readonly group: THREE.Group;
  /** Gleicht die Zahl der geparkten Raupen mit der Garage ab (nur bei Änderung wird neu aufgebaut). */
  update(garage: Garage): void;
  /** Kamerastandort: wählt Nah- oder Fernstufe. */
  setViewpoint(x: number, y: number, z: number): void;
  dispose(): void;
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, order = 0): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.renderOrder = order;
  return m;
}

/** Verschiebt Kopien der Geometrien an ihre Stelle und fügt sie zu einer zusammen (null ohne Teile). */
function mergeAt(parts: readonly { readonly geometry: THREE.BufferGeometry; readonly x: number; readonly y: number; readonly z: number }[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null;
  const moved = parts.map((part) => part.geometry.clone().translate(part.x, part.y, part.z));
  const merged = mergeGeometries(moved, false);
  for (const geometry of moved) geometry.dispose();
  return merged;
}

export function createGarageVisual(garage: Garage, terrain: Terrain, resources: GarageResources): GarageVisual {
  const group = new THREE.Group();
  group.name = `garage-${garage.id}`;
  group.add(mesh(resources.hall, resources.solidMaterial));
  const hallGlass = mesh(resources.hallGlass, resources.glassMaterial, 1);
  // Glasscheiben werfen keinen Schatten (G0: spart im Schattenlauf einen Aufruf je Garage, die Wand wirft ihn ohnehin).
  hallGlass.userData.noShadow = true;
  group.add(hallGlass);
  const baseY = terrain.heightAt(garage.position.x, garage.position.z);
  group.position.set(garage.position.x, baseY, garage.position.z);
  group.scale.setScalar(GARAGE_SCALE);
  const yaw = garage.rotation ?? 0;
  group.rotation.y = yaw;
  const lod = createBuildingLod(group, resources.farBatch, buildingRadius(WIDTH + 2, DEPTH + 8, WALL_HEIGHT), WALL_HEIGHT / 2, resources.far);
  const [cosYaw, sinYaw] = [Math.cos(yaw), Math.sin(yaw)];

  // Tore und Raupen je Stellplatz: belegte Plätze haben ein offenes Tor und die Raupe davor.
  // Alle Tore und Raupen einer Garage sind je ein Mesh für Festes und eines für Glas (G0: bis zu 20 Teile weniger je Garage, im Bild
  // und im Schattenlauf); beim Wechsel der Raupenzahl werden beide neu zusammengesetzt.
  const bays = new THREE.Group();
  group.add(bays);
  let bayGeometries: THREE.BufferGeometry[] = [];
  const clearBays = (): void => {
    bays.clear();
    for (const geometry of bayGeometries) geometry.dispose();
    bayGeometries = [];
  };
  let shown = -1;
  return {
    group,
    setViewpoint: lod.setViewpoint,
    update(current) {
      if (current.cats === shown) return;
      shown = current.cats;
      clearBays();
      const solids: { geometry: THREE.BufferGeometry; x: number; y: number; z: number }[] = [];
      const glasses: { geometry: THREE.BufferGeometry; x: number; y: number; z: number }[] = [];
      for (let i = 0; i < BAYS; i++) {
        const x = garageBayX(i);
        const occupied = i < current.cats;
        solids.push({ geometry: occupied ? resources.doorOpen : resources.doorClosed, x, y: 0, z: 0 });
        if (!occupied) {
          glasses.push({ geometry: resources.doorClosedGlass, x, y: 0, z: 0 });
          continue;
        }
        const z = CAT_FRONT;
        const wx = garage.position.x + (x * cosYaw + z * sinYaw) * GARAGE_SCALE;
        const wz = garage.position.z + (-x * sinYaw + z * cosYaw) * GARAGE_SCALE;
        const y = (terrain.heightAt(wx, wz) - baseY) / GARAGE_SCALE;
        solids.push({ geometry: resources.cat, x, y, z });
        glasses.push({ geometry: resources.catGlass, x, y, z });
      }
      const solid = mergeAt(solids);
      const glass = mergeAt(glasses);
      for (const [geometry, material, order] of [[solid, resources.solidMaterial, 0], [glass, resources.glassMaterial, 1]] as const) {
        if (!geometry) continue;
        bayGeometries.push(geometry);
        const part = mesh(geometry, material, order);
        part.name = order === 0 ? 'garage-bays-solid' : 'garage-bays-glass';
        // Wie `markShadows` in `resort/view.ts` (die Teile entstehen nach dem ersten Markieren): Festes wirft Schatten, Glas nicht.
        part.castShadow = order === 0;
        part.receiveShadow = true;
        if (order === 1) part.userData.noShadow = true;
        bays.add(part);
      }
    },
    dispose() {
      lod.dispose();
      clearBays();
      group.removeFromParent();
    },
  };
}
