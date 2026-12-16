// Darstellung der Pistenausstattung (plan-update-ipad.md): zwei Zeichenaufrufe für alles.
// - Markierungsstangen: ein InstancedMesh (Instanzfarbe = Pistenfarbe), nur die Stangen im Umkreis der Kamera, nach Stufe
//   (`GEAR_LIMITS`); ohne Schatten, ohne Kollision (Stangen biegen sich).
// - Schilder, Wegweiser, Polster, Netze: ein einziges Netz mit einem Textur-Atlas (Schrift einmal per Canvas gezeichnet, kein
//   Bild-Asset). Es ist unsichtbar, solange nichts davon im Umkreis der Kamera liegt (Strategieansicht aus der Höhe: nichts).
// Reine Darstellung aus dem Zustand; die Regeln stehen in `piste-gear.ts`, Zahlenfelder in `piste-gear-geometry.ts`.
import * as THREE from 'three';
import { onSettingsChange, getSettings, type Quality } from '../app/settings';
import { createSurfaceMaterial } from '../render/surface-material';
import type { Terrain } from '../core/terrain';
import { gearSignature, GEAR_LIMITS, pisteGear, type GearState, type PisteGear } from './piste-gear';
import { atlasLayout, CELL_HEIGHT, CELL_WIDTH, type AtlasCell, type AtlasLayout } from './piste-gear-atlas';
import { buildGearMesh, buildPoleMesh, linearRgb, shiftAnchors, type GearMeshData } from './piste-gear-geometry';
import { pisteName } from '../core/names';
import { PISTE_COLORS } from '../core/piste-colors';

/** Höhe der gezeichneten Bodenfläche an (x, z) (wie `GroundHeight` in `piste-render.ts`). */
type GroundHeight = (x: number, z: number) => number;

/** Rechteck in Weltkoordinaten (m), in dem sich die Bodenfläche geändert hat. */
interface Region {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

/** Erst wenn sich die Kamera so weit (m) bewegt hat, wird die Auswahl der Stangen neu getroffen. */
const REFRESH_DISTANCE = 20;
/** Höchste Zahl Stangen, für die Platz im Instanzfeld ist (Obergrenze aller Stufen). */
const POLE_CAPACITY = 512;
const NET_RED = '#d8281e';

export interface PisteGearView {
  /** Wurzelknoten (ein Kind des Resort-Knotens). */
  readonly group: THREE.Group;
  /** Gleicht mit dem Zustand ab; baut nur neu, wenn sich Pisten, Lifte oder das Gelände geändert haben. */
  sync(state: GearState): void;
  /** Je Bild: Auswahl der Stangen und Sichtbarkeit nach der Kameraposition. */
  update(cameraX: number, cameraY: number, cameraZ: number): void;
  /** Die gezeichnete Bodenfläche hat sich in den Bereichen geändert: Höhen neu setzen. */
  resample(regions: readonly Region[]): void;
  /** Anzahl der gezeichneten Stangen und ob das Sammelnetz gezeichnet wird (Tests, Messungen). */
  stats(): { poles: number; staticVisible: boolean; anchors: number; atlasHeight: number };
  dispose(): void;
}

/** Schrift und Rahmen eines Bretts in die Zelle `cell` des Atlas zeichnen. */
function paintCell(ctx: CanvasRenderingContext2D, cell: AtlasCell): void {
  const { px, py } = cell;
  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, CELL_WIDTH, CELL_HEIGHT);
  ctx.clip();
  if (cell.kind === 'solid') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(px, py, CELL_WIDTH, CELL_HEIGHT);
    ctx.restore();
    return;
  }
  if (cell.kind === 'net') {
    // Maschen: drei Querstreifen und zwölf Längsstreifen, dazwischen durchsichtig (Alpha-Test).
    ctx.fillStyle = NET_RED;
    for (const y of [0, 28, 56]) ctx.fillRect(px, py + y, CELL_WIDTH, 8);
    const columns = 12;
    for (let i = 0; i < columns; i++) ctx.fillRect(px + (i + 0.5) * (CELL_WIDTH / columns) - 3.5, py, 7, CELL_HEIGHT);
    ctx.restore();
    return;
  }
  const hex = cell.color ?? 0x888888;
  ctx.fillStyle = `#${hex.toString(16).padStart(6, '0')}`;
  ctx.fillRect(px, py, CELL_WIDTH, CELL_HEIGHT);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.strokeRect(px + 3, py + 3, CELL_WIDTH - 6, CELL_HEIGHT - 6);
  const label = cell.label ?? '';
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  const arrow = cell.kind === 'arrowLeft' || cell.kind === 'arrowRight';
  // Text füllt die Zelle (Schild) bzw. den Teil neben dem Pfeil (Wegweiser).
  const textWidth = arrow ? CELL_WIDTH - 82 : CELL_WIDTH - 24;
  let size = 40;
  ctx.font = `bold ${size}px system-ui, sans-serif`;
  while (size > 14 && ctx.measureText(label).width > textWidth) {
    size -= 2;
    ctx.font = `bold ${size}px system-ui, sans-serif`;
  }
  const midY = py + CELL_HEIGHT / 2 + 1;
  if (!arrow) {
    ctx.textAlign = 'center';
    ctx.fillText(label, px + CELL_WIDTH / 2, midY);
  } else if (cell.kind === 'arrowRight') {
    ctx.textAlign = 'left';
    ctx.fillText(label, px + 16, midY);
    ctx.beginPath();
    ctx.moveTo(px + CELL_WIDTH - 62, py + 12);
    ctx.lineTo(px + CELL_WIDTH - 14, midY);
    ctx.lineTo(px + CELL_WIDTH - 62, py + CELL_HEIGHT - 12);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.textAlign = 'right';
    ctx.fillText(label, px + CELL_WIDTH - 16, midY);
    ctx.beginPath();
    ctx.moveTo(px + 62, py + 12);
    ctx.lineTo(px + 14, midY);
    ctx.lineTo(px + 62, py + CELL_HEIGHT - 12);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Zeichnet den Atlas auf eine Leinwand und macht eine Textur daraus; ohne DOM (Tests, Node) null. */
function createAtlasTexture(layout: AtlasLayout): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  for (const cell of layout.cells) paintCell(ctx, cell);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

export function createPisteGearView(parent: THREE.Object3D, terrain: Terrain, ground: GroundHeight): PisteGearView {
  const group = new THREE.Group();
  group.name = 'gear';
  parent.add(group);

  let quality: Quality = getSettings().quality;
  const offSettings = onSettingsChange((settings) => {
    if (settings.quality === quality) return;
    quality = settings.quality;
    dirty = true;
  });

  // Stangen: ein Urbild, so viele Instanzen wie gerade im Umkreis (höchstens `POLE_CAPACITY`).
  const poleData = buildPoleMesh();
  const poleGeometry = new THREE.BufferGeometry();
  poleGeometry.setAttribute('position', new THREE.BufferAttribute(poleData.positions, 3));
  poleGeometry.setAttribute('normal', new THREE.BufferAttribute(poleData.normals, 3));
  poleGeometry.setAttribute('color', new THREE.BufferAttribute(poleData.colors, 3));
  poleGeometry.setIndex(new THREE.BufferAttribute(poleData.indices, 1));
  const poleMaterial = createSurfaceMaterial({ vertexColors: true });
  const poles = new THREE.InstancedMesh(poleGeometry, poleMaterial, POLE_CAPACITY);
  poles.name = 'gear-poles';
  poles.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(POLE_CAPACITY * 3), 3);
  poles.frustumCulled = false;
  poles.castShadow = false;
  poles.receiveShadow = false;
  poles.count = 0;
  poles.visible = false;
  // Einheitsmatrix mit Verschiebung: nur die Verschiebung wird je Auswahl neu geschrieben.
  const matrices = poles.instanceMatrix.array as Float32Array;
  for (let i = 0; i < POLE_CAPACITY; i++) {
    matrices[i * 16] = 1;
    matrices[i * 16 + 5] = 1;
    matrices[i * 16 + 10] = 1;
    matrices[i * 16 + 15] = 1;
  }
  group.add(poles);

  // Sammelnetz: Textur-Atlas und Scheitelpunktfarben; die Geometrie wird bei Änderungen neu angelegt.
  const staticMaterial = createSurfaceMaterial({ vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.35 });
  const staticMesh = new THREE.Mesh(new THREE.BufferGeometry(), staticMaterial);
  staticMesh.name = 'gear-static';
  staticMesh.castShadow = false;
  staticMesh.receiveShadow = true;
  staticMesh.visible = false;
  group.add(staticMesh);

  let gear: PisteGear | null = null;
  let meshData: GearMeshData | null = null;
  let texture: THREE.CanvasTexture | null = null;
  let atlasHeight = 0;
  let signature = '';
  let poleX = new Float32Array(0);
  let poleZ = new Float32Array(0);
  let poleRgb = new Float32Array(0);
  let enabled = true;
  /** Auswahl und Sichtbarkeit müssen beim nächsten `update` neu getroffen werden. */
  let dirty = true;
  let viewX = Number.NaN;
  let viewY = 0;
  let viewZ = 0;
  let lastQuality: Quality | null = null;

  const disposeMesh = (): void => {
    staticMesh.geometry.dispose();
    texture?.dispose();
    texture = null;
  };

  const rebuild = (state: GearState, sig: string): void => {
    signature = sig;
    gear = pisteGear(state, terrain, sig);
    // Stangen als flache Felder.
    poleX = new Float32Array(gear.poles.length);
    poleZ = new Float32Array(gear.poles.length);
    poleRgb = new Float32Array(gear.poles.length * 3);
    gear.poles.forEach((pole, i) => {
      poleX[i] = pole.x;
      poleZ[i] = pole.z;
      const [r, g, b] = linearRgb(pole.color);
      poleRgb[i * 3] = r;
      poleRgb[i * 3 + 1] = g;
      poleRgb[i * 3 + 2] = b;
    });
    // Atlas und Sammelnetz.
    const layout = atlasLayout(state.pistes.map((piste) => ({ id: piste.id, label: pisteName(piste), color: PISTE_COLORS[piste.difficulty] })));
    meshData = buildGearMesh(gear, layout, ground);
    disposeMesh();
    texture = createAtlasTexture(layout);
    atlasHeight = layout.height;
    staticMaterial.map = texture;
    staticMaterial.needsUpdate = true;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs, 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(meshData.colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
    geometry.computeBoundingSphere();
    staticMesh.geometry = geometry;
    dirty = true;
  };

  /** Sind Anker (Schilder, Polster, Netze …) im Umkreis `range` (m, auch in der Höhe über dem Boden)? */
  const anyAnchorWithin = (x: number, z: number, height: number, range: number): boolean => {
    if (!meshData) return false;
    const r2 = range * range - height * height;
    if (r2 <= 0) return false;
    for (const anchor of meshData.anchors) {
      const dx = anchor.x - x;
      const dz = anchor.z - z;
      if (dx * dx + dz * dz <= r2) return true;
    }
    return false;
  };

  const selectPoles = (x: number, z: number, height: number, range: number, cap: number): void => {
    const r2 = range * range - height * height;
    const chosen: number[] = [];
    const dist: number[] = [];
    if (range > 0 && cap > 0 && r2 > 0) {
      for (let i = 0; i < poleX.length; i++) {
        const dx = (poleX[i] as number) - x;
        const dz = (poleZ[i] as number) - z;
        const d2 = dx * dx + dz * dz;
        if (d2 > r2) continue;
        chosen.push(i);
        dist.push(d2);
      }
    }
    let order = chosen;
    if (chosen.length > cap) {
      order = chosen.map((_, k) => k).sort((a, b) => (dist[a] as number) - (dist[b] as number)).slice(0, cap).map((k) => chosen[k] as number);
    }
    const colors = poles.instanceColor?.array as Float32Array;
    order.forEach((index, k) => {
      const px = poleX[index] as number;
      const pz = poleZ[index] as number;
      matrices[k * 16 + 12] = px;
      matrices[k * 16 + 13] = ground(px, pz);
      matrices[k * 16 + 14] = pz;
      colors[k * 3] = poleRgb[index * 3] as number;
      colors[k * 3 + 1] = poleRgb[index * 3 + 1] as number;
      colors[k * 3 + 2] = poleRgb[index * 3 + 2] as number;
    });
    poles.count = order.length;
    poles.visible = order.length > 0;
    poles.instanceMatrix.needsUpdate = true;
    if (poles.instanceColor) poles.instanceColor.needsUpdate = true;
  };

  // Entwicklung: Ausstattung für Vorher/Nachher-Messungen aus- und einschalten.
  const hookWindow = typeof window === 'undefined' ? null : (window as unknown as { __pisteGear?: unknown });
  if (import.meta.env.DEV && hookWindow) {
    hookWindow.__pisteGear = {
      setEnabled: (on: boolean): void => {
        enabled = on;
        group.visible = on;
        dirty = true;
      },
      stats: () => view.stats(),
      gear: () => gear,
    };
  }

  const view: PisteGearView = {
    group,
    sync(state) {
      const sig = gearSignature(state, terrain);
      if (sig === signature && gear) return;
      rebuild(state, sig);
    },
    update(cameraX, cameraY, cameraZ) {
      if (!gear || !enabled) return;
      const moved = Number.isNaN(viewX) || Math.hypot(cameraX - viewX, cameraZ - viewZ) > REFRESH_DISTANCE || Math.abs(cameraY - viewY) > 8;
      if (!moved && !dirty && lastQuality === quality) return;
      dirty = false;
      lastQuality = quality;
      viewX = cameraX;
      viewY = cameraY;
      viewZ = cameraZ;
      const limits = GEAR_LIMITS[quality];
      // Höhe der Kamera über dem Boden: aus der Vogelperspektive (Strategieansicht) bleibt der Umkreis leer.
      const height = Math.max(0, cameraY - ground(cameraX, cameraZ));
      selectPoles(cameraX, cameraZ, height, limits.poleRange, Math.min(limits.poleCap, POLE_CAPACITY));
      staticMesh.visible = anyAnchorWithin(cameraX, cameraZ, height, limits.staticRange);
    },
    resample(regions) {
      if (!meshData) return;
      if (shiftAnchors(meshData, ground, regions)) {
        const position = staticMesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
        if (position) position.needsUpdate = true;
      }
      dirty = true;
    },
    stats() {
      return { poles: poles.count, staticVisible: staticMesh.visible, anchors: meshData?.anchors.length ?? 0, atlasHeight };
    },
    dispose() {
      offSettings();
      if (import.meta.env.DEV && hookWindow) delete hookWindow.__pisteGear;
      disposeMesh();
      poleGeometry.dispose();
      poleMaterial.dispose();
      poles.dispose();
      staticMaterial.dispose();
      group.removeFromParent();
    },
  };
  return view;
}
