// Darstellung eines Hotels: einfaches Alpen-Hotel im Stil der Hütten und Garagen. Erdgeschoss aus Naturstein mit
// Eingang und Vordach, darüber verputzte Stockwerke mit Holzbändern, roten Fensterläden und durchlaufenden Holzbalkonen,
// flaches Satteldach mit Schneehaube und Kamin. Je Ausbaustufe zwei Stockwerke mehr (zwei beim Start, dann vier und sechs; das Modell kann zwei bis sieben Stockwerke).
// Vorderseite +z, Grundriss im Spiel rund 36 × 20 m (Entwurf 20 × 11 m mal HOTEL_SCALE). Je Stockwerkzahl eine Geometrie
// mit Scheitelpunktfarben (plus eine leuchtende für die Fensterscheiben), beim Ausbau wird nur sie getauscht. Liest nur.
import * as THREE from 'three';
import { hotelFloors } from '../core/hotel';
import type { Hotel } from '../core/state';
import type { Terrain } from '../core/terrain';
import { PartBuilder } from '../render/parts-render';
import { addFlagPole, addGabledRoof, addGables, BUILDING_COLORS, FOUNDATION_DEPTH, vec as v, windowOn as kitWindowOn } from '../render/building-kit';
import { createSurfaceMaterial, createUnlitSurfaceMaterial } from '../render/surface-material';

/** Grundmaße des Entwurfs in Metern. */
const WIDTH = 20;
const DEPTH = 11;
const FLOOR_HEIGHT = 2.8;
const FOUNDATION = FOUNDATION_DEPTH;
const OVERHANG = 1.3;
const ROOF_RISE = 2.6;
const ROOF_THICKNESS = 0.3;
/** Vergrößerung im Spiel (Entwurf 20 × 11 m ergibt rund 36 × 20 m, siehe HOTEL_WIDTH und HOTEL_DEPTH in src/core/hotel.ts). */
export const HOTEL_SCALE = 1.8;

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

/** Geometrie eines Hotels mit `floors` Stockwerken (Erdgeschoss aus Stein, darüber verputzt). */
function buildHotel(floors: number): { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry } {
  const solid = new PartBuilder();
  const glow = new PartBuilder();
  const hw = WIDTH / 2;
  const hd = DEPTH / 2;
  const wallTop = floors * FLOOR_HEIGHT;

  // Sockel tief im Hang, Erdgeschoss aus Naturstein mit hellen Ecksteinen.
  solid.box(v(0, -FOUNDATION / 2 - 0.3, 0), v(WIDTH + 0.4, FOUNDATION, DEPTH + 0.4), 0, COLOR.stoneDark);
  solid.box(v(0, FLOOR_HEIGHT / 2, 0), v(WIDTH - 0.4, FLOOR_HEIGHT, DEPTH - 0.4), 0, COLOR.stone);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        solid.box(v(sx * (hw - 0.3), 0.3 + i * 0.55, sz * (hd - 0.3)), v(i % 2 === 0 ? 0.8 : 0.55, 0.45, i % 2 === 0 ? 0.8 : 0.55), 0, i % 2 === 0 ? COLOR.stoneLight : COLOR.stone);
      }
    }
  }
  // Obere Stockwerke verputzt: ein Körper, je Stockwerk ein Holzband, Eckpfosten aus Holz.
  if (floors > 1) {
    const upper = (floors - 1) * FLOOR_HEIGHT;
    solid.box(v(0, FLOOR_HEIGHT + upper / 2, 0), v(WIDTH, upper, DEPTH), 0, COLOR.plaster);
    for (let f = 1; f < floors; f++) {
      const y = f * FLOOR_HEIGHT;
      solid.box(v(0, y, 0), v(WIDTH + 0.3, 0.28, DEPTH + 0.3), 0, COLOR.timber);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) solid.box(v(sx * (hw - 0.05), FLOOR_HEIGHT + upper / 2, sz * (hd - 0.05)), v(0.45, upper + 0.1, 0.45), 0, COLOR.timberDark);
    solid.box(v(0, wallTop, 0), v(WIDTH + 0.5, 0.3, DEPTH + 0.5), 0, COLOR.timberDark);
  }

  // Giebel an den Schmalseiten, Dach als zwei gekippte Platten mit Schneehaube.
  addGables(solid, { width: WIDTH, span: DEPTH, rise: ROOF_RISE, wallTop }, floors > 1 ? COLOR.plasterShade : COLOR.stone);
  addGabledRoof(solid, { width: WIDTH, halfDepth: hd, overhang: OVERHANG, rise: ROOF_RISE, wallTop, thickness: ROOF_THICKNESS });
  // Kamin auf der Rückseite des Daches.
  solid.box(v(4.5, wallTop + 2.4, -1.4), v(1.0, 3.0, 1.0), 0, COLOR.stone);
  solid.box(v(4.5, wallTop + 3.95, -1.4), v(1.3, 0.3, 1.3), 0, COLOR.stoneDark);
  solid.box(v(4.5, wallTop + 4.15, -1.4), v(1.0, 0.18, 1.0), 0, COLOR.snow);

  // Fenster: Erdgeschoss neben dem Eingang, in den oberen Stockwerken sechs je Front und drei je Seite.
  const frontStone = hd - 0.2;
  for (const x of [-7.2, -4.6, 4.6, 7.2]) windowOn(solid, glow, 0, x, 1.55, frontStone, 0.8, 1.0, false);
  for (const z of [-2.2, 2.2]) {
    windowOn(solid, glow, Math.PI / 2, z, 1.55, hw - 0.2, 0.8, 1.0, false);
    windowOn(solid, glow, -Math.PI / 2, z, 1.55, hw - 0.2, 0.8, 1.0, false);
  }
  for (const x of [-6, -2, 2, 6]) windowOn(solid, glow, Math.PI, x, 1.55, hd - 0.2, 0.8, 1.0, false);
  for (let f = 1; f < floors; f++) {
    const y = f * FLOOR_HEIGHT + 1.45;
    for (const x of [-8, -5, -2, 2, 5, 8]) windowOn(solid, glow, 0, x, y, hd, 0.85, 1.15, true);
    for (const z of [-2.5, 0, 2.5]) {
      windowOn(solid, glow, Math.PI / 2, z, y, hw, 0.8, 1.1, true);
      windowOn(solid, glow, -Math.PI / 2, z, y, hw, 0.8, 1.1, true);
    }
    for (const x of [-6, -2, 2, 6]) windowOn(solid, glow, Math.PI, x, y, hd, 0.8, 1.1, false);
    // Durchlaufender Holzbalkon vor der Front: Platte, Geländer mit Pfosten.
    const by = f * FLOOR_HEIGHT + 0.12;
    solid.box(v(0, by, hd + 0.55), v(WIDTH - 1, 0.2, 1.2), 0, COLOR.balcony);
    solid.box(v(0, by + 1.0, hd + 1.1), v(WIDTH - 1, 0.1, 0.1), 0, COLOR.balconyDark);
    solid.box(v(0, by + 0.5, hd + 1.1), v(WIDTH - 1, 0.07, 0.07), 0, COLOR.balconyDark);
    for (let i = 0; i <= 12; i++) solid.box(v(-(WIDTH - 1) / 2 + ((WIDTH - 1) * i) / 12, by + 0.55, hd + 1.1), v(0.1, 1.0, 0.1), 0, COLOR.balcony);
    for (const sx of [-1, 1]) solid.box(v(sx * ((WIDTH - 1) / 2), by + 0.55, hd + 0.55), v(0.1, 1.0, 1.1), 0, COLOR.balcony);
  }

  // Eingang: Doppeltür mit Oberlicht, Vordach auf zwei Stützen, zwei Stufen, Schild darüber (ohne Schrift).
  solid.box(v(0, 1.2, frontStone + 0.1), v(2.0, 2.4, 0.14), 0, COLOR.door);
  solid.box(v(0, 1.2, frontStone + 0.2), v(0.08, 2.3, 0.06), 0, COLOR.timberDark);
  glow.box(v(0, 2.05, frontStone + 0.19), v(1.6, 0.4, 0.05), 0, COLOR.glow);
  solid.box(v(0, FLOOR_HEIGHT - 0.1, hd + 0.9), v(4.2, 0.2, 2.2), 0, COLOR.roof);
  solid.box(v(0, FLOOR_HEIGHT + 0.05, hd + 0.9), v(3.8, 0.12, 1.9), 0, COLOR.snow);
  for (const sx of [-1, 1]) solid.tube(v(sx * 1.9, 0, hd + 1.8), v(sx * 1.9, FLOOR_HEIGHT - 0.1, hd + 1.8), 0.12, 0.12, COLOR.timberDark, 8);
  solid.box(v(0, 0.12, hd + 1.0), v(4.4, 0.24, 2.4), 0, COLOR.stoneLight);
  solid.box(v(0, FLOOR_HEIGHT + 0.7, hd + 1.0), v(3.2, 0.6, 0.12), 0, COLOR.sign);
  solid.box(v(0, FLOOR_HEIGHT + 0.4, hd + 1.0), v(3.4, 0.08, 0.14), 0, COLOR.balconyDark);

  // Fahnenmast vor dem Hotel, rot-weiße Fahne.
  addFlagPole(solid, v(hw + 1.2, 0, hd + 0.6), FLOOR_HEIGHT + 3.2, FLOOR_HEIGHT + 2.7);

  return { solid: solid.build(), glow: glow.build() };
}

export interface HotelResources {
  /** Geometrien für `floors` Stockwerke; beim ersten Zugriff gebaut. */
  parts(floors: number): { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry };
  readonly bodyMaterial: THREE.MeshLambertMaterial;
  readonly glowMaterial: THREE.MeshBasicMaterial;
  dispose(): void;
}

export function createHotelResources(): HotelResources {
  const cache = new Map<number, { solid: THREE.BufferGeometry; glow: THREE.BufferGeometry }>();
  const bodyMaterial = createSurfaceMaterial({ vertexColors: true });
  // Fenster leuchten warm (unabhängig vom Licht): „im Hotel ist etwas los“.
  const glowMaterial = createUnlitSurfaceMaterial({ vertexColors: true });
  return {
    parts(floors) {
      let entry = cache.get(floors);
      if (!entry) {
        entry = buildHotel(floors);
        cache.set(floors, entry);
      }
      return entry;
    },
    bodyMaterial,
    glowMaterial,
    dispose() {
      for (const entry of cache.values()) {
        entry.solid.dispose();
        entry.glow.dispose();
      }
      cache.clear();
      bodyMaterial.dispose();
      glowMaterial.dispose();
    },
  };
}

export interface HotelVisual {
  readonly group: THREE.Group;
  /** Gleicht die Stockwerke mit den Betten ab (nur bei Änderung wird die Geometrie getauscht). */
  update(hotel: Pick<Hotel, 'beds'>): void;
  dispose(): void;
}

export function createHotelVisual(hotel: Hotel, terrain: Terrain, resources: HotelResources): HotelVisual {
  const group = new THREE.Group();
  group.name = `hotel-${hotel.id}`;
  const body = new THREE.Mesh(undefined, resources.bodyMaterial);
  const glow = new THREE.Mesh(undefined, resources.glowMaterial);
  group.add(body, glow);
  let shown = 0;
  const update = (state: Pick<Hotel, 'beds'>): void => {
    const floors = hotelFloors(state);
    if (floors === shown) return;
    shown = floors;
    const parts = resources.parts(floors);
    body.geometry = parts.solid;
    glow.geometry = parts.glow;
  };
  update(hotel);
  group.position.set(hotel.position.x, terrain.heightAt(hotel.position.x, hotel.position.z), hotel.position.z);
  group.scale.setScalar(HOTEL_SCALE);
  group.rotation.y = hotel.rotation ?? 0;
  return {
    group,
    update,
    dispose() {
      group.removeFromParent();
    },
  };
}
