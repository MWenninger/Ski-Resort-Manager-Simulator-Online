// Darstellung der Hütten. Je Typ ein festes Modell: Berghütte hier (in drei Ausbaustufen, je Stufe breiter mit mehr
// Fenstern, Kaminen und Tischen), das Gipfelrestaurant in hut-models.ts. Die Berghütte im Chalet-Stil, Nachbau nach einer Bildvorlage. Erdgeschoss aus Naturstein,
// Obergeschoss aus Blockholz, beide mit roten Fensterläden und Blumenkästen; flaches, weit überstehendes Satteldach
// (First entlang der langen Vorderseite) mit Schneehaube und zwei Steinkaminen; Holzveranda mit Geländer auf Stützen,
// Tisch und Bänke, Schild (ohne Schrift), Fahnenmast. Warm erleuchtete Fenster. Vorderseite +z, Maße ungefähr wie
// bisher (Breite 10 m, Tiefe 8 m, dazu die Veranda). Alles ist eine Geometrie mit Scheitelpunktfarben (plus eine
// leuchtende für die Fensterscheiben), damit viele Hütten wenige Zeichenaufrufe kosten.
import * as THREE from 'three';
import type { Hut, HutType } from '../core/state';
import type { Terrain } from '../core/terrain';
import { HUT_DOOR_GAP, HUT_SCALE, LODGE_BENCH_DZ, LODGE_DEPTH, LODGE_PORCH_CENTER_Z, LODGE_PORCH_DEPTH, LODGE_PORCH_HEIGHT, LODGE_TABLE_X, LODGE_PORCH_EXTRA_WIDTH, LODGE_PORCH_OVERLAP, LODGE_WIDTHS, SUMMIT_DEPTH, SUMMIT_WIDTH, lodgeWidth } from '../core/building-dims';
import { hutMaxLevel } from '../core/huts';
import { buildSummitFar, buildSummitRestaurant, type HutGeometry } from './hut-models';
import { buildingRadius } from './building-lod';
import { LODGE_CHIMNEY_BASE, LODGE_CHIMNEY_Z, LODGE_LOG_HEIGHT, LODGE_STONE_HEIGHT, lodgeChimneyXs, spread } from './chimney-spots';
import { lodgeDetails } from './hut-detail';
import { addTerraceDetails } from './hut-detail-render';
import { buildFarShell, createBuildingLod, FarBatch, type BuildingLod } from './building-far-render';
import { PartBuilder } from '../render/parts-render';
import { addFlagPole, addGabledRoof, addGables, BUILDING_COLORS, FOUNDATION_DEPTH, vec as v, windowOn as kitWindowOn, type WindowOptions } from '../render/building-kit';
import { createSurfaceMaterial, createUnlitSurfaceMaterial } from '../render/surface-material';

// Entwurfsmaße (Breiten, Tiefe, Veranda, Skala) stehen einmal in `core/building-dims.ts` und gelten auch für die Hindernisse des Fahrmodus.
export { HUT_SCALE, LODGE_WIDTHS };
const DEPTH = LODGE_DEPTH;
const STONE_HEIGHT = LODGE_STONE_HEIGHT;
const LOG_HEIGHT = LODGE_LOG_HEIGHT;
const WALL_TOP = STONE_HEIGHT + LOG_HEIGHT;
const OVERHANG = 1.5;
const ROOF_RISE = 2.1;
const ROOF_THICKNESS = 0.3;
const FOUNDATION = FOUNDATION_DEPTH;
const PORCH_DEPTH = LODGE_PORCH_DEPTH;
const PORCH_HEIGHT = LODGE_PORCH_HEIGHT;

const COLOR = {
  stone: BUILDING_COLORS.stone,
  stoneDark: BUILDING_COLORS.stoneDark,
  stoneLight: BUILDING_COLORS.stoneLight,
  log: BUILDING_COLORS.timber,
  logLight: 0x93603a,
  logDark: BUILDING_COLORS.timberDark,
  roof: BUILDING_COLORS.roof,
  roofEdge: BUILDING_COLORS.roofEdge,
  snow: BUILDING_COLORS.snow,
  porch: BUILDING_COLORS.balcony,
  porchDark: BUILDING_COLORS.balconyDark,
  door: 0x6a4125,
  sign: BUILDING_COLORS.sign,
  glow: BUILDING_COLORS.glow,
  flagRed: BUILDING_COLORS.flagRed,
  flagWhite: BUILDING_COLORS.flagWhite,
};

/** Stufe, die für den Typ gilt (1 bis `hutMaxLevel`), auch bei ungültigen Werten. */
function levelOf(type: HutType, level: number): number {
  return Math.min(Math.max(Math.round(level) || 1, 1), hutMaxLevel(type));
}

export interface HutPart {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
  /** Leuchtende Fensterflächen: werfen keinen Schatten (G0: ein Aufruf weniger je Hütte im Schattenlauf). */
  readonly glow?: boolean;
}

/** Geometrien und Materialien der Hütten. Die Geometrie je Typ entsteht beim ersten Bedarf. */
export interface HutResources {
  /** Teile (fest mit Licht, leuchtend) des Modells für diesen Typ auf Stufe `level` (Standard 1). */
  partsFor(type: HutType, level?: number): readonly HutPart[];
  /** Fernstufe: Kasten mit Dach in denselben Maßen, ein Teil mit demselben Material wie die Nahstufe (kein Schatten). */
  farFor(type: HutType, level?: number): HutPart;
  /** Sammelmesh aller fernen Hütten (ein Zeichenaufruf); die Ansicht hängt `farBatch.mesh` in die Szene und ruft `farBatch.flush()` je Bild. */
  readonly farBatch: FarBatch;
  /** Unbeleuchtetes Material der Fensterscheiben aller Hütten; sein Farbfaktor dämpft das Licht am Tag (`window-light.ts`). */
  readonly glowMaterial: THREE.MeshBasicMaterial;
  dispose(): void;
}

/** Fenster der Berghütte (Chalet-Ausführung mit Querstrebe, Fensterbank und Beschlägen an den Läden). */
function windowOn(solid: PartBuilder, glow: PartBuilder, face: number, along: number, y: number, offset: number, w: number, h: number, options: Omit<WindowOptions, 'detail'>): void {
  kitWindowOn(solid, glow, face, along, y, offset, w, h, { ...options, detail: true });
}

/** Berghütte der Stufe `level`: je Stufe um 4 m breiter, dazu mehr Fenster, Kamine, Tische und Stützen. */
function buildLodge(level: number): HutGeometry {
  const solid = new PartBuilder();
  const glow = new PartBuilder();
  const width = lodgeWidth(level);
  const hw = width / 2;
  const hd = DEPTH / 2;

  // Sockel und Erdgeschoss aus Naturstein (im Hang tief eingegraben); Ecksteine abwechselnd heller.
  solid.box(v(0, (STONE_HEIGHT - FOUNDATION) / 2, 0), v(width - 0.4, STONE_HEIGHT + FOUNDATION, DEPTH - 0.8), 0, COLOR.stone);
  solid.box(v(0, -FOUNDATION / 2 - 0.4, 0), v(width, FOUNDATION, DEPTH), 0, COLOR.stoneDark);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const big = i % 2 === 0;
        solid.box(v(sx * (hw - 0.2), 0.25 + i * 0.5, sz * (hd - 0.4)), v(big ? 0.7 : 0.5, 0.42, big ? 0.7 : 0.5), 0, i % 2 === 0 ? COLOR.stoneLight : COLOR.stone);
      }
    }
  }
  // Mauerfugen als schmale Bänder auf der Vorderseite und den Seiten.
  for (let i = 1; i < 6; i++) {
    solid.box(v(0, i * 0.5, hd - 0.38), v(width - 1.0, 0.04, 0.06), 0, COLOR.stoneDark);
    solid.box(v(hw - 0.18, i * 0.5, 0), v(0.06, 0.04, DEPTH - 1.2), 0, COLOR.stoneDark);
    solid.box(v(-hw + 0.18, i * 0.5, 0), v(0.06, 0.04, DEPTH - 1.2), 0, COLOR.stoneDark);
  }

  // Obergeschoss aus Blockholz: Körper, waagerechte Balkenlagen, vorkragend über dem Erdgeschoss.
  const logWidth = width + 0.4;
  const logDepth = DEPTH - 0.2;
  solid.box(v(0, STONE_HEIGHT + LOG_HEIGHT / 2, 0), v(logWidth, LOG_HEIGHT, logDepth), 0, COLOR.log);
  const courses = 7;
  for (let i = 0; i < courses; i++) {
    const y = STONE_HEIGHT + 0.2 + i * ((LOG_HEIGHT - 0.2) / courses);
    const shade = i % 2 === 0 ? COLOR.logLight : COLOR.logDark;
    for (const sz of [-1, 1]) solid.box(v(0, y, sz * (logDepth / 2 + 0.03)), v(logWidth + 0.5, 0.2, 0.14), 0, shade);
    for (const sx of [-1, 1]) solid.box(v(sx * (logWidth / 2 + 0.03), y, 0), v(0.14, 0.2, logDepth + 0.5), 0, shade);
  }
  // Pfetten-Köpfe an den Giebeln und Eckpfosten.
  for (const sx of [-1, 1]) {
    for (const z of [-2.8, 0, 2.8]) {
      solid.box(v(sx * (logWidth / 2 + 0.55), WALL_TOP - 0.15, z), v(1.2, 0.3, 0.3), 0, COLOR.logDark);
    }
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) solid.box(v(sx * (logWidth / 2), STONE_HEIGHT + LOG_HEIGHT / 2, sz * (logDepth / 2)), v(0.45, LOG_HEIGHT + 0.1, 0.45), 0, COLOR.logDark);

  // Giebel an den Schmalseiten (Dreiecksprismen), Dach als zwei gekippte Platten mit Schneehaube.
  addGables(solid, { width: logWidth, span: logDepth, rise: ROOF_RISE, wallTop: WALL_TOP }, COLOR.log);
  addGabledRoof(solid, { width, halfDepth: hd, overhang: OVERHANG, rise: ROOF_RISE, wallTop: WALL_TOP, thickness: ROOF_THICKNESS });

  // Steinkamine auf der Rückseite des Daches (Lage aus `chimney-spots.ts`, dort steigt auch der Rauch auf).
  for (const cx of lodgeChimneyXs(width, level)) {
    const base = LODGE_CHIMNEY_BASE;
    const cz = LODGE_CHIMNEY_Z;
    solid.box(v(cx, base + 1.5, cz), v(1.0, 3.4, 1.0), 0, COLOR.stone);
    solid.box(v(cx, base + 3.3, cz), v(1.3, 0.3, 1.3), 0, COLOR.stoneDark);
    solid.box(v(cx, base + 3.5, cz), v(1.0, 0.18, 1.0), 0, COLOR.snow);
    for (let i = 0; i < 6; i++) solid.box(v(cx, base + 0.2 + i * 0.55, cz), v(1.08, 0.06, 1.08), 0, COLOR.stoneDark);
  }

  // Fenster: Erdgeschoss (Stein) mit Läden und Blumenkästen, Obergeschoss (Holz) ebenso; Seiten und Rückseite schlichter.
  const frontStone = hd - 0.4;
  const frontLog = logDepth / 2;
  // Erdgeschoss: je Seite der Tür (level + 1) Fenster; Obergeschoss: 2 × level + 1 große Fenster, außen zwei kleine.
  const doorSide = spread(1.9, hw - 1.4, level + 1);
  for (const x of [...doorSide.map((d) => -d).reverse(), ...doorSide]) windowOn(solid, glow, 0, x, 1.65, frontStone, 0.8, 1.0, { shutters: true, flowers: x > 0 });
  const upperStep = (hw - 1.8) / level;
  for (let k = -level; k <= level; k++) windowOn(solid, glow, 0, k * upperStep, STONE_HEIGHT + 1.35, frontLog, 0.85, 1.0, { shutters: true, flowers: true });
  for (const x of [-(hw - 1.1), hw - 1.1]) windowOn(solid, glow, 0, x, STONE_HEIGHT + 1.35, frontLog, 0.5, 0.7, { shutters: true, flowers: false });
  for (const z of [-1.5, 1.5]) {
    windowOn(solid, glow, Math.PI / 2, z, 1.65, hw - 0.2, 0.8, 1.0, { shutters: true, flowers: false });
    windowOn(solid, glow, -Math.PI / 2, z, 1.65, hw - 0.2, 0.8, 1.0, { shutters: true, flowers: false });
    windowOn(solid, glow, Math.PI / 2, z, STONE_HEIGHT + 1.3, logWidth / 2, 0.8, 0.9, { shutters: true, flowers: false });
    windowOn(solid, glow, -Math.PI / 2, z, STONE_HEIGHT + 1.3, logWidth / 2, 0.8, 0.9, { shutters: true, flowers: false });
  }
  for (const x of Array.from({ length: level }, (_, k) => 2.5 + k * 2.9).flatMap((a) => [-a, a])) {
    windowOn(solid, glow, Math.PI, x, 1.65, hd - 0.4, 0.8, 1.0, { shutters: false, flowers: false });
    windowOn(solid, glow, Math.PI, x, STONE_HEIGHT + 1.3, logDepth / 2, 0.8, 0.9, { shutters: false, flowers: false });
  }

  // Haustür mit Oberlicht und zwei Stufen, Schild über dem Eingang (ohne Schrift).
  solid.box(v(0, 1.2, frontStone + 0.1), v(1.4, 2.4, 0.14), 0, COLOR.door);
  solid.box(v(0, 1.2, frontStone + 0.2), v(0.08, 2.3, 0.06), 0, COLOR.logDark);
  glow.box(v(0, 2.0, frontStone + 0.19), v(0.9, 0.45, 0.05), 0, COLOR.glow);
  solid.box(v(0, 2.55, frontStone + 0.08), v(1.8, 0.2, 0.18), 0, COLOR.logDark);
  solid.box(v(0, STONE_HEIGHT + 1.95, frontLog + 0.12), v(3.6, 0.6, 0.12), 0, COLOR.sign);
  solid.box(v(0, STONE_HEIGHT + 1.95, frontLog + 0.19), v(3.8, 0.08, 0.05), 0, COLOR.porchDark);
  solid.box(v(0, STONE_HEIGHT + 1.65, frontLog + 0.19), v(3.8, 0.08, 0.05), 0, COLOR.porchDark);

  // Veranda: Bohlenboden auf Stützen über dem Hang, Geländer, zwei Stützen zum Dach.
  const porchZ = LODGE_PORCH_CENTER_Z;
  const porchWidth = width + LODGE_PORCH_EXTRA_WIDTH;
  solid.box(v(0, PORCH_HEIGHT, porchZ), v(porchWidth, 0.22, PORCH_DEPTH), 0, COLOR.porch);
  const boards = Math.round(porchWidth * 0.7);
  for (let i = 0; i < boards; i++) solid.box(v(-porchWidth / 2 + (porchWidth * (i + 0.5)) / boards, PORCH_HEIGHT - 0.2, porchZ), v(0.12, 0.2, PORCH_DEPTH - 0.1), 0, COLOR.porchDark);
  solid.box(v(0, PORCH_HEIGHT + 0.14, porchZ), v(porchWidth - 0.4, 0.07, PORCH_DEPTH - 0.4), 0, COLOR.snow);
  const frontEdge = hd - LODGE_PORCH_OVERLAP + PORCH_DEPTH - 0.1;
  for (const sx of [-1, 1]) solid.tube(v(sx * (porchWidth / 2 - 0.2), -FOUNDATION, frontEdge), v(sx * (porchWidth / 2 - 0.2), WALL_TOP - 0.1, frontEdge), 0.17, 0.17, COLOR.porchDark, 8);
  for (const sx of [-0.5, 0.5]) solid.tube(v(sx * (porchWidth / 2 - 0.2), -FOUNDATION, frontEdge), v(sx * (porchWidth / 2 - 0.2), PORCH_HEIGHT, frontEdge), 0.14, 0.14, COLOR.porchDark, 8);
  const railY = PORCH_HEIGHT + 0.12;
  // Das Geländer vorn hat vor der Tür eine Lücke (`HUT_DOOR_GAP`) mit Stufen: Hier gehen die Gäste hinein.
  const gap = HUT_DOOR_GAP / 2;
  const sideLength = porchWidth / 2 - gap;
  for (const rail of [0.55, 1.05]) {
    for (const sx of [-1, 1]) solid.box(v(sx * (gap + sideLength / 2), railY + rail, frontEdge), v(sideLength, 0.1, 0.1), 0, COLOR.porch);
    for (const sx of [-1, 1]) solid.box(v(sx * (porchWidth / 2 - 0.05), railY + rail, porchZ), v(0.1, 0.1, PORCH_DEPTH - 0.2), 0, COLOR.porch);
  }
  const posts = Math.round(porchWidth * 0.8);
  for (let i = 0; i <= posts; i++) {
    const px = -porchWidth / 2 + 0.1 + ((porchWidth - 0.2) * i) / posts;
    if (Math.abs(px) < gap + 0.05) continue;
    solid.box(v(px, railY + 0.55, frontEdge), v(0.1, 1.1, 0.1), 0, COLOR.porch);
  }
  for (const sx of [-1, 1]) for (let i = 0; i <= 2; i++) solid.box(v(sx * (porchWidth / 2 - 0.05), railY + 0.55, porchZ - PORCH_DEPTH / 2 + 0.3 + i * 0.85), v(0.1, 1.1, 0.1), 0, COLOR.porch);
  solid.box(v(0, PORCH_HEIGHT - 0.3, frontEdge + 0.3), v(HUT_DOOR_GAP, 0.3, 0.5), 0, COLOR.porchDark);
  solid.box(v(0, PORCH_HEIGHT - 0.6, frontEdge + 0.7), v(HUT_DOOR_GAP, 0.3, 0.5), 0, COLOR.porchDark);

  // Tisch und Bänke auf der Veranda (Lage aus `core/building-dims.ts`: dort sitzen die Gäste der Terrasse).
  const tables = LODGE_TABLE_X[level - 1] ?? LODGE_TABLE_X[0] ?? [];
  for (const sx of tables) {
    solid.box(v(sx, PORCH_HEIGHT + 0.85, porchZ + 0.1), v(1.8, 0.1, 0.9), 0, COLOR.logLight);
    for (const lx of [-0.7, 0.7]) solid.box(v(sx + lx, PORCH_HEIGHT + 0.5, porchZ + 0.1), v(0.1, 0.7, 0.7), 0, COLOR.logDark);
    for (const lz of LODGE_BENCH_DZ) {
      solid.box(v(sx, PORCH_HEIGHT + 0.5, porchZ + lz), v(1.8, 0.1, 0.4), 0, COLOR.logLight);
      for (const lx of [-0.7, 0.7]) solid.box(v(sx + lx, PORCH_HEIGHT + 0.3, porchZ + lz), v(0.1, 0.4, 0.1), 0, COLOR.logDark);
    }
  }

  // Ski der Terrassengäste im Schnee vor der Veranda: je Tisch ein Paar, paarweise aufrecht (ein Mesh mit dem Rest).
  const skiColors = [0xc23b2e, 0x2f6fe0, 0x1f1f23, 0xe0b92f];
  tables.forEach((sx, i) => {
    for (const dx of [-0.55, 0.55]) {
      const color = skiColors[(i + (dx > 0 ? 1 : 0)) % skiColors.length] ?? 0x1f1f23;
      for (const pair of [-0.07, 0.07]) solid.box(v(sx + dx + pair, 0.15, frontEdge + 1.0), v(0.1, 1.6, 0.03), 0, color);
    }
  });

  // Liegestühle mit Sonnenschirm an den Enden der Veranda und Skiständer neben dem Haus (nur in der nahen Stufe).
  addTerraceDetails(solid, lodgeDetails(level));

  // Fahnenmast am rechten Ende der Veranda, rot-weiß-rote Fahne.
  addFlagPole(solid, v(hw + 1.3, 0, hd - 0.5), WALL_TOP + 3.3, WALL_TOP + 2.8);

  return { solid: solid.build(), glow: glow.build() };
}

/** Fernstufe der Berghütte: Sockel, Steinsockelgeschoss, Holzgeschoss, Satteldach und Veranda als Platte. */
function buildLodgeFar(level: number): THREE.BufferGeometry {
  const width = lodgeWidth(level);
  return buildFarShell(
    {
      width,
      depth: DEPTH,
      foundation: FOUNDATION,
      foundationColor: COLOR.stoneDark,
      bands: [
        { height: STONE_HEIGHT, color: COLOR.stone },
        { height: LOG_HEIGHT, color: COLOR.log },
      ],
      roof: { kind: 'gabled', overhang: OVERHANG, rise: ROOF_RISE, gableColor: COLOR.log },
    },
    (solid) => {
      const porchWidth = width + LODGE_PORCH_EXTRA_WIDTH;
      solid.box(v(0, PORCH_HEIGHT, DEPTH / 2 + PORCH_DEPTH / 2 - LODGE_PORCH_OVERLAP), v(porchWidth, 0.22, PORCH_DEPTH), 0, COLOR.porch);
    },
  );
}

/** Höhe der Hüllkugel-Mitte und Radius des Gebäudes für die Stufenwahl (Grundriss, Dachfirst). */
function lodgeBounds(type: HutType, level: number): { radius: number; centerY: number } {
  if (type === 'summit') return { radius: buildingRadius(SUMMIT_WIDTH + 2, SUMMIT_DEPTH + 3, 9), centerY: 4 };
  return { radius: buildingRadius(lodgeWidth(level) + LODGE_PORCH_EXTRA_WIDTH + 3, DEPTH + LODGE_PORCH_DEPTH + 3, WALL_TOP + ROOF_RISE), centerY: WALL_TOP / 2 };
}

/** Baut das Modell eines Typs auf einer Stufe (je Typ und Stufe genau eines). */
function buildModel(type: HutType, level: number): HutGeometry {
  switch (type) {
    case 'lodge':
      return buildLodge(level);
    case 'summit':
      return buildSummitRestaurant();
  }
}

export function createHutResources(): HutResources {
  const body = createSurfaceMaterial({ vertexColors: true });
  // Fenster leuchten warm (unabhängig vom Licht): „drinnen ist etwas los“.
  const glowMaterial = createUnlitSurfaceMaterial({ vertexColors: true });
  const built = new Map<string, { parts: HutPart[]; geometries: THREE.BufferGeometry[] }>();
  const farBuilt = new Map<string, HutPart>();
  const farBatch = new FarBatch('hut-far-batch', body);
  return {
    farBatch,
    glowMaterial,
    farFor(type, level = 1) {
      const stage = levelOf(type, level);
      const key = `${type}:${stage}`;
      let part = farBuilt.get(key);
      if (!part) {
        part = { geometry: type === 'summit' ? buildSummitFar() : buildLodgeFar(stage), material: body };
        farBuilt.set(key, part);
      }
      return part;
    },
    partsFor(type, level = 1) {
      const stage = levelOf(type, level);
      const key = `${type}:${stage}`;
      let entry = built.get(key);
      if (!entry) {
        const { solid, glow } = buildModel(type, stage);
        entry = {
          parts: [
            { geometry: solid, material: body },
            { geometry: glow, material: glowMaterial, glow: true },
          ],
          geometries: [solid, glow],
        };
        built.set(key, entry);
      }
      return entry.parts;
    },
    dispose() {
      for (const entry of built.values()) for (const geometry of entry.geometries) geometry.dispose();
      built.clear();
      for (const part of farBuilt.values()) part.geometry.dispose();
      farBuilt.clear();
      farBatch.dispose();
      body.dispose();
      glowMaterial.dispose();
    },
  };
}

export interface HutVisual {
  readonly group: THREE.Group;
  /** Ausbaustufe, mit der die Hütte gezeichnet wurde (bei Ausbau neu zeichnen). */
  readonly level: number;
  /** Kamerastandort: wählt Nah- oder Fernstufe. */
  setViewpoint(x: number, y: number, z: number): void;
  dispose(): void;
}

export function createHutVisual(hut: Hut, terrain: Terrain, resources: HutResources): HutVisual {
  const group = new THREE.Group();
  group.name = `hut-${hut.id}`;
  const level = levelOf(hut.type, hut.level);
  for (const part of resources.partsFor(hut.type, level)) {
    const mesh = new THREE.Mesh(part.geometry, part.material);
    if (part.glow) mesh.userData.noShadow = true;
    group.add(mesh);
  }
  group.position.set(hut.position.x, terrain.heightAt(hut.position.x, hut.position.z), hut.position.z);
  group.scale.setScalar(HUT_SCALE);
  group.rotation.y = hut.rotation ?? 0;
  const bounds = lodgeBounds(hut.type, level);
  const far = resources.farFor(hut.type, level);
  const lod: BuildingLod = createBuildingLod(group, resources.farBatch, bounds.radius, bounds.centerY, far.geometry);
  return {
    group,
    level,
    setViewpoint: lod.setViewpoint,
    dispose() {
      lod.dispose();
      group.removeFromParent();
    },
  };
}
