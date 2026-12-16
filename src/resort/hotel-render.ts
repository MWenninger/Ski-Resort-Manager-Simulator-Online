// Darstellung eines Hotels: einfaches Alpen-Hotel im Stil der Hütten und Garagen. Erdgeschoss aus Naturstein mit
// Eingang und Vordach, darüber verputzte Stockwerke mit Holzbändern, roten Fensterläden und durchlaufenden Holzbalkonen,
// flaches Satteldach mit Schneehaube und Kamin. Je Ausbaustufe ein Stockwerk mehr (`hotelFloors`; das Modell kann ein bis sieben Stockwerke).
// Vorderseite +z, Grundriss HOTEL_WIDTH × HOTEL_DEPTH aus core/hotel.ts in echten Metern (kein Maßstab-Faktor), Stockwerk 3,0 m.
// Je Stockwerkzahl eine Geometrie mit Scheitelpunktfarben (plus eine leuchtende für die Fensterscheiben), beim Ausbau
// wird nur sie getauscht. Liest nur.
import * as THREE from 'three';
import { HOTEL_DEPTH, HOTEL_FLOOR_HEIGHT, HOTEL_ROOF_RISE, HOTEL_WIDTH, hotelFloors } from '../core/hotel';
import type { Hotel } from '../core/state';
import type { Terrain } from '../core/terrain';
import { PartBuilder } from '../render/parts-render';
import { addFlagPole, addGabledRoof, addGables, BUILDING_COLORS, FOUNDATION_DEPTH, vec as v, windowOn as kitWindowOn } from '../render/building-kit';
import { buildingRadius } from './building-lod';
import { hotelChimneyTop } from './chimney-spots';
import { buildFarShell, createBuildingLod, FarBatch } from './building-far-render';
import { createSurfaceMaterial, createUnlitSurfaceMaterial } from '../render/surface-material';

/** Maße in echten Metern (Faktor 1): Grundriss aus `core/hotel.ts`, Stockwerk `HOTEL_FLOOR_HEIGHT` (3,0 m), Dach mit ≈ 0,6 m Überstand. */
const FLOOR_HEIGHT = HOTEL_FLOOR_HEIGHT;
const FOUNDATION = FOUNDATION_DEPTH;
const OVERHANG = 0.6;
const ROOF_RISE = HOTEL_ROOF_RISE;
const ROOF_THICKNESS = 0.25;
/** Fensterraster: ein Fenster (1,2 × 1,4 m, Brüstung 1,1 m) je 3 m Wandlänge. */
const BAY = 3;
const WINDOW_W = 1.2;
const WINDOW_H = 1.4;
const SILL = 1.1;
const RAIL_HEIGHT = 1.1;

/** Mittelpunkte der Fensterachsen entlang einer Wand der Länge `length` (m), mittig im Raster `BAY`. */
function bayCenters(length: number): number[] {
  const count = Math.max(1, Math.floor(length / BAY));
  return Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * BAY);
}

const COLOR = {
  stone: BUILDING_COLORS.stone,
  stoneDark: BUILDING_COLORS.stoneDark,
  stoneLight: BUILDING_COLORS.stoneLight,
  plaster: 0xeee6d2,
  plasterShade: 0xd9d0ba,
  timber: BUILDING_COLORS.timber,
  timberDark: BUILDING_COLORS.timberDark,
  roof: BUILDING_COLORS.roof,
  snow: BUILDING_COLORS.snow,
  balcony: BUILDING_COLORS.balcony,
  balconyDark: BUILDING_COLORS.balconyDark,
  door: 0x5a3a22,
  sign: BUILDING_COLORS.sign,
  glow: BUILDING_COLORS.glow,
};

/** Fenster des Hotels (schlicht: Rahmen, Scheibe, Mittelsteg, auf Wunsch Läden). */
function windowOn(solid: PartBuilder, glow: PartBuilder, face: number, along: number, y: number, offset: number, w: number, h: number, shutters: boolean): void {
  kitWindowOn(solid, glow, face, along, y, offset, w, h, { shutters });
}

/** Geometrie eines Hotels mit `floors` Stockwerken und Grundriss `width` × `depth` (Erdgeschoss aus Stein, darüber verputzt). */
export function buildHotelParts(floors: number, width: number, depth: number): { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const solid = new PartBuilder();
  const glow = new PartBuilder();
  const hw = width / 2;
  const hd = depth / 2;
  const wallTop = floors * FLOOR_HEIGHT;
  const frontBays = bayCenters(width);
  const sideBays = bayCenters(depth);

  // Sockel tief im Hang, Erdgeschoss aus Naturstein mit hellen Ecksteinen.
  solid.box(v(0, -FOUNDATION / 2 - 0.3, 0), v(width + 0.4, FOUNDATION, depth + 0.4), 0, COLOR.stoneDark);
  solid.box(v(0, FLOOR_HEIGHT / 2, 0), v(width - 0.4, FLOOR_HEIGHT, depth - 0.4), 0, COLOR.stone);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        solid.box(v(sx * (hw - 0.2), 0.3 + i * 0.55, sz * (hd - 0.2)), v(i % 2 === 0 ? 0.6 : 0.45, 0.45, i % 2 === 0 ? 0.6 : 0.45), 0, i % 2 === 0 ? COLOR.stoneLight : COLOR.stone);
      }
    }
  }
  // Obere Stockwerke verputzt: ein Körper, je Stockwerk ein Holzband, Eckpfosten aus Holz.
  if (floors > 1) {
    const upper = (floors - 1) * FLOOR_HEIGHT;
    solid.box(v(0, FLOOR_HEIGHT + upper / 2, 0), v(width, upper, depth), 0, COLOR.plaster);
    for (let f = 1; f < floors; f++) {
      solid.box(v(0, f * FLOOR_HEIGHT, 0), v(width + 0.2, 0.2, depth + 0.2), 0, COLOR.timber);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) solid.box(v(sx * (hw - 0.05), FLOOR_HEIGHT + upper / 2, sz * (hd - 0.05)), v(0.3, upper + 0.1, 0.3), 0, COLOR.timberDark);
    solid.box(v(0, wallTop, 0), v(width + 0.3, 0.2, depth + 0.3), 0, COLOR.timberDark);
  }

  // Giebel an den Schmalseiten, Dach als zwei gekippte Platten mit Schneehaube.
  addGables(solid, { width: width, span: depth, rise: ROOF_RISE, wallTop }, floors > 1 ? COLOR.plasterShade : COLOR.stone);
  addGabledRoof(solid, { width: width, halfDepth: hd, overhang: OVERHANG, rise: ROOF_RISE, wallTop, thickness: ROOF_THICKNESS });
  // Kamin auf der Rückseite des Daches (klein: 0,7 × 0,7 m).
  const chimneyZ = -hd * 0.3;
  // Höhe aus `chimney-spots.ts`: dort steigt auch der Rauch auf.
  const chimneyTop = hotelChimneyTop(floors);
  solid.box(v(width * 0.25, (wallTop + 0.6 + chimneyTop) / 2, chimneyZ), v(0.7, chimneyTop - wallTop - 0.6, 0.7), 0, COLOR.stone);
  solid.box(v(width * 0.25, chimneyTop + 0.1, chimneyZ), v(0.9, 0.2, 0.9), 0, COLOR.stoneDark);
  solid.box(v(width * 0.25, chimneyTop + 0.25, chimneyZ), v(0.7, 0.12, 0.7), 0, COLOR.snow);

  // Fenster 1,2 × 1,4 m im Raster 3 m: Erdgeschoss neben dem Eingang (Mitte frei), darüber in allen Achsen.
  const windowY = SILL + WINDOW_H / 2;
  const frontStone = hd - 0.2;
  for (const x of frontBays) if (Math.abs(x) > 2) windowOn(solid, glow, 0, x, windowY, frontStone, WINDOW_W, WINDOW_H, false);
  for (const z of sideBays) {
    windowOn(solid, glow, Math.PI / 2, z, windowY, hw - 0.2, WINDOW_W, WINDOW_H, false);
    windowOn(solid, glow, -Math.PI / 2, z, windowY, hw - 0.2, WINDOW_W, WINDOW_H, false);
  }
  for (const x of frontBays) windowOn(solid, glow, Math.PI, x, windowY, hd - 0.2, WINDOW_W, WINDOW_H, false);
  const balconyLength = width - 1;
  const postCount = Math.max(2, Math.round(balconyLength / 1.5));
  for (let f = 1; f < floors; f++) {
    const y = f * FLOOR_HEIGHT + windowY;
    for (const x of frontBays) windowOn(solid, glow, 0, x, y, hd, WINDOW_W, WINDOW_H, true);
    for (const z of sideBays) {
      windowOn(solid, glow, Math.PI / 2, z, y, hw, WINDOW_W, WINDOW_H, true);
      windowOn(solid, glow, -Math.PI / 2, z, y, hw, WINDOW_W, WINDOW_H, true);
    }
    for (const x of frontBays) windowOn(solid, glow, Math.PI, x, y, hd, WINDOW_W, WINDOW_H, false);
    // Durchlaufender Holzbalkon vor der Front: Platte 1,3 m tief, Geländer 1,1 m hoch mit Pfosten.
    const by = f * FLOOR_HEIGHT + 0.1;
    solid.box(v(0, by, hd + 0.65), v(balconyLength, 0.16, 1.3), 0, COLOR.balcony);
    solid.box(v(0, by + RAIL_HEIGHT, hd + 1.25), v(balconyLength, 0.08, 0.08), 0, COLOR.balconyDark);
    solid.box(v(0, by + RAIL_HEIGHT / 2, hd + 1.25), v(balconyLength, 0.05, 0.05), 0, COLOR.balconyDark);
    for (let i = 0; i <= postCount; i++) solid.box(v(-balconyLength / 2 + (balconyLength * i) / postCount, by + RAIL_HEIGHT / 2, hd + 1.25), v(0.08, RAIL_HEIGHT, 0.08), 0, COLOR.balcony);
    for (const sx of [-1, 1]) solid.box(v(sx * (balconyLength / 2), by + RAIL_HEIGHT / 2, hd + 0.65), v(0.08, RAIL_HEIGHT, 1.3), 0, COLOR.balcony);
  }

  // Eingang: Doppeltür 1,8 × 2,3 m mit Oberlicht, Vordach auf zwei Stützen, zwei Stufen, Schild darüber (ohne Schrift).
  solid.box(v(0, 1.15, frontStone + 0.1), v(1.8, 2.3, 0.14), 0, COLOR.door);
  solid.box(v(0, 1.15, frontStone + 0.2), v(0.06, 2.2, 0.06), 0, COLOR.timberDark);
  glow.box(v(0, 2.5, frontStone + 0.19), v(1.5, 0.3, 0.05), 0, COLOR.glow);
  solid.box(v(0, FLOOR_HEIGHT - 0.1, hd + 1.0), v(4.0, 0.16, 2.2), 0, COLOR.roof);
  solid.box(v(0, FLOOR_HEIGHT + 0.0, hd + 1.0), v(3.6, 0.1, 1.9), 0, COLOR.snow);
  for (const sx of [-1, 1]) solid.tube(v(sx * 1.8, 0, hd + 1.9), v(sx * 1.8, FLOOR_HEIGHT - 0.1, hd + 1.9), 0.08, 0.08, COLOR.timberDark, 8);
  solid.box(v(0, 0.08, hd + 1.1), v(4.0, 0.16, 2.2), 0, COLOR.stoneLight);
  solid.box(v(0, FLOOR_HEIGHT + 0.45, hd + 1.0), v(2.4, 0.5, 0.1), 0, COLOR.sign);
  solid.box(v(0, FLOOR_HEIGHT + 0.18, hd + 1.0), v(2.6, 0.06, 0.12), 0, COLOR.balconyDark);

  // Fahnenmast vor dem Hotel (6 m), rot-weiße Fahne.
  addFlagPole(solid, v(hw + 1.0, 0, hd + 0.6), 6, 5.5);

  return { solid: solid.build(), glow: glow.build() };
}

/** Fernstufe: Sockel, Steinerdgeschoss, verputzte Stockwerke, Satteldach und Vordach-Platte, gleiche Maße wie `buildHotelParts`. */
export function buildHotelFar(floors: number, width: number, depth: number): THREE.BufferGeometry {
  const bands: { height: number; color: number }[] = [{ height: FLOOR_HEIGHT, color: COLOR.stone }];
  if (floors > 1) bands.push({ height: (floors - 1) * FLOOR_HEIGHT, color: COLOR.plaster });
  return buildFarShell(
    {
      width,
      depth,
      foundation: FOUNDATION,
      foundationColor: COLOR.stoneDark,
      bands,
      roof: { kind: 'gabled', overhang: OVERHANG, rise: ROOF_RISE, gableColor: floors > 1 ? COLOR.plasterShade : COLOR.stone },
    },
    (solid) => {
      // Vordach über dem Eingang, wie in der Nahstufe.
      solid.box(v(0, FLOOR_HEIGHT - 0.1, depth / 2 + 1.0), v(4.0, 0.16, 2.2), 0, COLOR.roof);
    },
  );
}

export interface HotelResources {
  /** Geometrien für `floors` Stockwerke; beim ersten Zugriff gebaut. */
  parts(floors: number): { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry };
  /** Fernstufe für `floors` Stockwerke; beim ersten Zugriff gebaut. */
  farParts(floors: number): THREE.BufferGeometry;
  readonly bodyMaterial: THREE.MeshLambertMaterial;
  readonly glowMaterial: THREE.MeshBasicMaterial;
  /** Sammelmesh aller fernen Hotels (ein Zeichenaufruf); die Ansicht hängt `farBatch.mesh` in die Szene und ruft `farBatch.flush()` je Bild. */
  readonly farBatch: FarBatch;
  dispose(): void;
}

export function createHotelResources(): HotelResources {
  const cache = new Map<number, { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry }>();
  const farCache = new Map<number, THREE.BufferGeometry>();
  const bodyMaterial = createSurfaceMaterial({ vertexColors: true });
  // Fenster leuchten warm (unabhängig vom Licht): „im Hotel ist etwas los“.
  const glowMaterial = createUnlitSurfaceMaterial({ vertexColors: true });
  const farBatch = new FarBatch('hotel-far-batch', bodyMaterial);
  return {
    farBatch,
    parts(floors) {
      let entry = cache.get(floors);
      if (!entry) {
        entry = buildHotelParts(floors, HOTEL_WIDTH, HOTEL_DEPTH);
        cache.set(floors, entry);
      }
      return entry;
    },
    farParts(floors) {
      let geometry = farCache.get(floors);
      if (!geometry) {
        geometry = buildHotelFar(floors, HOTEL_WIDTH, HOTEL_DEPTH);
        farCache.set(floors, geometry);
      }
      return geometry;
    },
    bodyMaterial,
    glowMaterial,
    dispose() {
      for (const geometry of farCache.values()) geometry.dispose();
      farCache.clear();
      for (const entry of cache.values()) {
        entry.solid.dispose();
        entry.glow.dispose();
      }
      cache.clear();
      farBatch.dispose();
      bodyMaterial.dispose();
      glowMaterial.dispose();
    },
  };
}

export interface HotelVisual {
  readonly group: THREE.Group;
  /** Gleicht die Stockwerke mit den Betten ab (nur bei Änderung wird die Geometrie getauscht). */
  update(hotel: Pick<Hotel, 'beds'>): void;
  /** Kamerastandort: wählt Nah- oder Fernstufe. */
  setViewpoint(x: number, y: number, z: number): void;
  dispose(): void;
}

export function createHotelVisual(hotel: Hotel, terrain: Terrain, resources: HotelResources): HotelVisual {
  const group = new THREE.Group();
  group.name = `hotel-${hotel.id}`;
  const body = new THREE.Mesh(undefined, resources.bodyMaterial);
  const glow = new THREE.Mesh(undefined, resources.glowMaterial);
  // Leuchtende Fensterflächen werfen keinen Schatten (G0: ein Aufruf weniger je Hotel im Schattenlauf).
  glow.userData.noShadow = true;
  group.add(body, glow);
  // Hüllkugel für 3 Stockwerke (Start); jedes weitere Stockwerk ändert den Abstand nur um wenige Meter.
  const lod = createBuildingLod(group, resources.farBatch, buildingRadius(HOTEL_WIDTH + 2, HOTEL_DEPTH + 4, 3 * FLOOR_HEIGHT), (3 * FLOOR_HEIGHT) / 2);
  let shown = 0;
  const update = (state: Pick<Hotel, 'beds'>): void => {
    const floors = hotelFloors(state);
    if (floors === shown) return;
    shown = floors;
    const parts = resources.parts(floors);
    body.geometry = parts.solid;
    glow.geometry = parts.glow;
    lod.setFarGeometry(resources.farParts(floors));
  };
  update(hotel);
  group.position.set(hotel.position.x, terrain.heightAt(hotel.position.x, hotel.position.z), hotel.position.z);
  group.rotation.y = hotel.rotation ?? 0;
  return {
    group,
    update,
    setViewpoint: lod.setViewpoint,
    dispose() {
      lod.dispose();
      group.removeFromParent();
    },
  };
}
