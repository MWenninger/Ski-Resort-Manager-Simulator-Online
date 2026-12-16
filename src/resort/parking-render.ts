// Darstellung des Parkplatzes: rechteckige Asphaltblöcke (je 100 Plätze, bei Ausbau weitere Blöcke
// auf der vom Berg abgewandten Seite, siehe core/parking.ts) mit hellem Randstein nur an den Außenkanten, weißen
// Stellplatzlinien, Autos (InstancedMesh, Anzahl nach Belegung), Laternen und Bäumen, dazu eine öffentliche Anfahrtsstraße
// von der Seite zum Parkplatz mit fahrenden Autos (Anzeigeuhr; reine Kulisse, kein Spielobjekt). Die
// Beschriftung „Parkplatz“ kommt aus parking-label.ts. Liest nur, schreibt nie in den Zustand.
import * as THREE from 'three';
import {
  GUESTS_PER_CAR,
  ROAD_WIDTH,
  PARKING_SLOT_WIDTH,
  accessRoadPoints,
  parkedCars,
  parkingBlocks,
  parkingEntrance,
  type ParkingRect,
} from '../core/parking';
import { pointAlongPolyline, polylineLength, rightOf } from '../core/geometry';
import type { ParkingLot, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { hashUnit } from '../core/hash';
import { getSettings, onSettingsChange, qualityProfile } from '../app/settings';
import { PartBuilder } from '../render/parts-render';
import { vec as v } from '../render/building-kit';
import { createSurfaceMaterial, createUnlitSurfaceMaterial, decalOffset } from '../render/surface-material';
import { ribbonGeometry, terrainGridGeometry } from '../render/ribbon-geometry';
import { carCells, carDetailFor, distanceToBox, parkingSlots, visibleInCell, type Box3Like, type CarCell, type CarDetail } from './parking-cars';

/** Höhe über dem Gelände gegen Flackern (m). */
const SURFACE_LIFT = 0.6;
const MARKING_LIFT = 0.65;
const ROAD_LIFT = 0.7;
/** Dunkler Asphalt (hebt sich vom verschneiten Tal ab), heller Randstein und weiße Linien wie in der Vorlage. */
const SURFACE_COLOR = 0x4a4f57;
const CURB_COLOR = 0x9a9ea4;
const MARKING_COLOR = 0xffffff;
/** Breite des Randsteins, der weißen Randlinie und der Stellplatzlinien (m). */
const CURB_WIDTH = 1.6;
const EDGE_LINE_WIDTH = 0.35;
const SLOT_LINE_WIDTH = 0.18;
/** Länge der Stellplatzlinien (m, in z-Richtung der Autos). */
const SLOT_LINE_LENGTH = 4.8;
const CAR_COLORS = [0xc0392b, 0x2c6fbb, 0xe8e8e8, 0x222222, 0xd4a017, 0x2e8b57, 0x7a7a85];
/** Vergrößerung der Autos gegenüber dem Entwurf (1,95 × 4,2 m): 1,0 = echte Größe (Stellplatz im Raster 5 × 6 m, Maße des Rasters in `core/parking.ts`). */
const CAR_SCALE = 1;
/** Laternenmast (Parkplatzmast 6 bis 10 m); die Bäume am Parkplatz sind größer als der Entwurf. */
const LAMP_HEIGHT = 8;
const TREE_SCALE = 1.6;
/** Rasterweite der Asphaltflächen (m), damit sie dem Gelände folgen. */
const SURFACE_CELL = 10;
/** Anfahrtsstraße (Linienzug in core/parking.ts): Abstand der Spur von der Mitte (m), Autotempo (m je Anzeigesekunde), Obergrenze der Autos. */
const ACCESS_LANE = 2.2;
const ACCESS_CAR_SPEED: readonly [number, number] = [9, 14];
const ACCESS_MAX_CARS = 40;

export interface ParkingVisual {
  /** Passt Fläche und Autos an den Zustand an (billig, wenn sich nichts ändert). */
  update(parking: ParkingLot, guestCount: number): void;
  /** Bewegt die Autos auf der Anfahrtsstraße (Anzeigeuhr); Anzahl nach dem Andrang. */
  animate(displayTime: number, arrivalsPerHour: number): void;
  /**
   * Kamerastandort (Welt) für die Detailstufe der Autos (W1L-c): je Parkblock volles Modell oder Quader. `resort/view.ts` ruft das
   * in jedem Bild mit der Kameraposition auf; ohne Aufruf sind alle Autos fern (billig).
   */
  setViewpoint(x: number, y: number, z: number): void;
  /** Entfernt Fläche und Autos (Parkplatz abgerissen); billig, wenn schon leer. */
  clear(): void;
  dispose(): void;
}

/** Auto, etwa 2 × 4,2 m: Fuß bei y = 0, Front bei +z. Weiß in den Vertexfarben = Karosseriefarbe der Instanz. */
export function buildCarGeometry(): THREE.BufferGeometry {
  const parts = new PartBuilder();
  // Karosserie: Unterbau, Motorhaube und Heck als eine gerundete Form, Kabine mit dunklen Scheiben und Dach.
  parts.rbox(v(0, 0.78, 0), v(1.95, 0.72, 4.2), 0.3, 0xffffff);
  parts.rbox(v(0, 1.4, -0.25), v(1.75, 0.62, 2.3), 0.26, 0x2a3540);
  parts.box(v(0, 1.74, -0.25), v(1.7, 0.12, 2.0), 0, 0xffffff);
  // Scheinwerfer und Rücklichter, Stoßfänger.
  for (const sx of [-1, 1]) {
    parts.box(v(sx * 0.7, 0.85, 2.12), v(0.4, 0.16, 0.06), 0, 0xfff2c0);
    parts.box(v(sx * 0.7, 0.85, -2.12), v(0.4, 0.16, 0.06), 0, 0xc0261c);
  }
  parts.box(v(0, 0.42, 2.12), v(1.9, 0.2, 0.1), 0, 0x1b1c1f);
  parts.box(v(0, 0.42, -2.12), v(1.9, 0.2, 0.1), 0, 0x1b1c1f);
  // Räder.
  for (const sx of [-1, 1]) for (const z of [1.35, -1.35]) parts.box(v(sx * 0.98, 0.38, z), v(0.26, 0.7, 0.7), 0, 0x1b1c1f);
  const geometry = parts.build();
  // Echte Größe (Faktor 1,0); größer als 1 nur, solange das Auto noch in den Stellplatz (5 × 6 m) passt.
  geometry.scale(CAR_SCALE, CAR_SCALE, CAR_SCALE);
  return geometry;
}

/** Einfacher Quader (12 Dreiecke) für ferne Autos mit den Außenmaßen des vollen Modells (Rad bis Stoßfänger, Dach); weiß = Karosseriefarbe der Instanz. */
export function buildCarBoxGeometry(full: THREE.BufferGeometry): THREE.BufferGeometry {
  full.computeBoundingBox();
  const bounds = full.boundingBox ?? new THREE.Box3();
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const parts = new PartBuilder();
  parts.box(v(center.x, center.y, center.z), v(size.x, size.y, size.z), 0, 0xffffff);
  return parts.build();
}

/** Laternen und Bäume um die Parkfläche (statisch, folgt dem Gelände). */
function buildDecor(parking: ParkingLot, terrain: Terrain): THREE.BufferGeometry {
  const parts = new PartBuilder();
  const blocks = parkingBlocks(parking);
  const occupied = (x: number, z: number): boolean => blocks.some((b) => x > b.x0 - 4 && x < b.x1 + 4 && z > b.z0 - 4 && z < b.z1 + 4);
  const inBlock = (x: number, z: number): boolean => blocks.some((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1);
  const bounds = {
    x0: Math.min(...blocks.map((b) => b.x0)),
    x1: Math.max(...blocks.map((b) => b.x1)),
    z0: Math.min(...blocks.map((b) => b.z0)),
    z1: Math.max(...blocks.map((b) => b.z1)),
  };
  const entrance = parkingEntrance(parking);
  // Laternen entlang der Außenkanten (alle ~30 m), nicht in der Zufahrt der Anfahrtsstraße.
  const lampAt = (x: number, z: number, inward: Vec2): void => {
    const y = terrain.heightAt(x, z);
    parts.tube(v(x, y, z), v(x, y + LAMP_HEIGHT, z), 0.22, 0.16, 0x3a3d42, 6);
    parts.tube(v(x, y + LAMP_HEIGHT, z), v(x + inward.x * 2.6, y + LAMP_HEIGHT + 0.5, z + inward.z * 2.6), 0.12, 0.12, 0x3a3d42, 6);
    parts.rbox(v(x + inward.x * 3, y + LAMP_HEIGHT + 0.45, z + inward.z * 3), v(1.3, 0.25, 0.6), 0.08, 0xfff2c0, Math.atan2(inward.x, inward.z), 0, 1);
  };
  const lampSpacing = 30;
  for (const b of blocks) {
    for (let x = b.x0 + lampSpacing / 2; x < b.x1; x += lampSpacing) {
      if (!inBlock(x, b.z0 - 1) && !occupied(x, b.z0 - 6)) lampAt(x, b.z0 - 1.2, { x: 0, z: 1 });
      if (!inBlock(x, b.z1 + 1)) lampAt(x, b.z1 + 1.2, { x: 0, z: -1 });
    }
    for (let z = b.z0 + lampSpacing / 2; z < b.z1; z += lampSpacing) {
      if (!inBlock(b.x0 - 1, z) && Math.abs(z - entrance.z) > 8) lampAt(b.x0 - 1.2, z, { x: 1, z: 0 });
      if (!inBlock(b.x1 + 1, z) && Math.abs(z - entrance.z) > 8) lampAt(b.x1 + 1.2, z, { x: -1, z: 0 });
    }
  }
  // Bäume (immergrüne Nadelbäume, leicht beschneit) in kleinen Grünstreifen an der Rück- und Westseite.
  const tree = (x: number, z: number, i: number): void => {
    const y = terrain.heightAt(x, z);
    const height = (6 + ((i * 37) % 5) * 0.6) * TREE_SCALE;
    parts.ellipsoid(v(x, y + 0.15, z), v(2.2 * TREE_SCALE, 0.35, 2.2 * TREE_SCALE), 0x6f8f4f, 0, 8);
    parts.tube(v(x, y, z), v(x, y + 1.6 * TREE_SCALE, z), 0.28 * TREE_SCALE, 0.2 * TREE_SCALE, 0x5b3a22, 6);
    for (let k = 0; k < 3; k++) {
      const r = (1.9 - k * 0.45) * TREE_SCALE;
      const base = y + (1.2 + k * (height / TREE_SCALE / 4)) * TREE_SCALE;
      parts.tube(v(x, base, z), v(x, base + height / 3 + 0.4, z), r, 0.1, k % 2 === 0 ? 0x2f6a3a : 0x38794a, 8);
      parts.tube(v(x, base + height / 3 - 0.1, z), v(x, base + height / 3 + 0.35, z), r * 0.25, 0.06, 0xf1f6fa, 8);
    }
  };
  let i = 0;
  for (let x = bounds.x0 + 8; x < bounds.x1; x += 24) tree(x, bounds.z1 + 4.5, i++);
  for (let z = bounds.z0 + 8; z < bounds.z1; z += 24) if (!inBlock(bounds.x0 - 4.5, z)) tree(bounds.x0 - 4.5, z, i++);
  return parts.build();
}

export function createParkingVisual(parent: THREE.Object3D, terrain: Terrain): ParkingVisual {
  const group = new THREE.Group();
  group.name = 'parking';
  parent.add(group);
  const surfaceMaterial = createSurfaceMaterial({ color: SURFACE_COLOR, side: THREE.DoubleSide, ...decalOffset(2) });
  const markingMaterial = createUnlitSurfaceMaterial({ vertexColors: true, side: THREE.DoubleSide, ...decalOffset(4) });
  const carGeometry = buildCarGeometry();
  const carBoxGeometry = buildCarBoxGeometry(carGeometry);
  const carHeight = carGeometry.boundingBox?.max.y ?? 2;
  const carMaterial = createSurfaceMaterial({ color: 0xffffff, vertexColors: true });
  const decorMaterial = createSurfaceMaterial({ vertexColors: true });
  const accessMaterial = createRoadMaterial();
  let surface: THREE.Mesh | null = null;
  let marking: THREE.Mesh | null = null;
  let decor: THREE.Mesh | null = null;
  /**
   * Autos je Parkblock (Zelle): ein Instanz-Mesh für das volle Modell (nur sichtbar, solange die Zelle nah ist, W1L-c) und die
   * Matrizen und Farben der Quader-Instanzen. Die Quader aller fernen Zellen zeichnet EIN Sammelmesh (`carsFar`, G0: ein
   * Zeichenaufruf statt einem je Parkblock).
   */
  interface CarCellMeshes {
    readonly cell: CarCell;
    readonly box: Box3Like;
    readonly near: THREE.InstancedMesh;
    /** Matrizen (16 je Auto) und Farben (3 je Auto) der Stellplätze der Zelle, Quelle für das Sammelmesh. */
    readonly matrices: Float32Array;
    readonly colors: Float32Array;
    level: CarDetail;
  }
  let carCellMeshes: CarCellMeshes[] = [];
  /** Sammelmesh der Quader aller fernen Zellen (null ohne Autos); Kennung des Inhalts in `carsFarKey`. */
  let carsFar: THREE.InstancedMesh | null = null;
  let carsFarKey = '';
  /** Letzter Kamerastandort aus `setViewpoint` (null: noch keiner, alle Autos fern). */
  let viewpoint: THREE.Vector3 | null = null;
  let nearRange = qualityProfile(getSettings().quality).carNearRange;
  const offSettings = onSettingsChange((settings) => {
    nearRange = qualityProfile(settings.quality).carNearRange;
    applyCarDetail();
  });
  let accessRoad: RoadVisual | null = null;
  let traffic: THREE.InstancedMesh | null = null;
  let trafficPath: Vec2[] = [];
  let trafficLength = 0;
  let trafficColors = false;
  /** Kennung des gezeichneten Stands: Plätze und Revision des Geländes (Terraforming baut neu). */
  let builtFor = '';
  let shownCars = -1;

  /** Setzt je Zelle Anzahl und sichtbare Stufe (billig: höchstens 20 Zellen, keine Geometrie). */
  const applyCarCells = (): void => {
    let key = '';
    for (const entry of carCellMeshes) {
      const visible = visibleInCell(entry.cell, shownCars);
      entry.near.count = visible;
      entry.near.visible = visible > 0 && entry.level === 'near';
      if (visible > 0 && entry.level === 'far') key += `${entry.cell.first}:${visible},`;
    }
    // Sammelmesh der Quader nur neu füllen, wenn sich die Menge der fernen Autos ändert (Belegung oder Stufenwechsel einer Zelle).
    if (!carsFar || key === carsFarKey) return;
    carsFarKey = key;
    const matrices = carsFar.instanceMatrix.array as Float32Array;
    const colors = carsFar.instanceColor?.array as Float32Array | undefined;
    let count = 0;
    for (const entry of carCellMeshes) {
      const visible = visibleInCell(entry.cell, shownCars);
      if (visible === 0 || entry.level !== 'far') continue;
      matrices.set(entry.matrices.subarray(0, visible * 16), count * 16);
      colors?.set(entry.colors.subarray(0, visible * 3), count * 3);
      count += visible;
    }
    carsFar.count = count;
    carsFar.visible = count > 0;
    carsFar.instanceMatrix.needsUpdate = true;
    if (carsFar.instanceColor) carsFar.instanceColor.needsUpdate = true;
  };

  /** Wählt je Zelle die Stufe nach Abstand zum Kamerastandort (ohne Standort: überall fern). */
  function applyCarDetail(): void {
    if (viewpoint) {
      for (const entry of carCellMeshes) entry.level = carDetailFor(distanceToBox(viewpoint, entry.box), nearRange, entry.level);
    }
    applyCarCells();
  }

  const removeCars = (): void => {
    for (const entry of carCellMeshes) {
      entry.near.removeFromParent();
      entry.near.dispose();
    }
    carCellMeshes = [];
    if (carsFar) {
      carsFar.removeFromParent();
      carsFar.dispose();
      carsFar = null;
    }
    carsFarKey = '';
  };

  const removeMeshes = (): void => {
    for (const mesh of [surface, marking, decor]) {
      mesh?.removeFromParent();
      mesh?.geometry.dispose();
    }
    surface = null;
    marking = null;
    decor = null;
    accessRoad?.dispose();
    accessRoad = null;
    if (traffic) {
      traffic.removeFromParent();
      traffic.dispose();
      traffic = null;
    }
  };

  const rebuild = (parking: ParkingLot): void => {
    removeMeshes();
    surface = new THREE.Mesh(surfaceGeometry(parking, terrain), surfaceMaterial);
    surface.name = 'parking-surface';
    group.add(surface);
    marking = new THREE.Mesh(markingGeometry(parking, terrain), markingMaterial);
    marking.name = 'parking-marking';
    group.add(marking);
    decor = new THREE.Mesh(buildDecor(parking, terrain), decorMaterial);
    decor.name = 'parking-decor';
    group.add(decor);

    // Öffentliche Anfahrtsstraße (nur Darstellung, kein Teil des Zustands) und ihr Verkehr.
    trafficPath = accessRoadPoints(parking);
    trafficLength = polylineLength(trafficPath);
    accessRoad = createRoadVisual({ id: 'access-road', points: trafficPath }, terrain, accessMaterial);
    group.add(accessRoad.mesh);
    traffic = new THREE.InstancedMesh(carGeometry, carMaterial, ACCESS_MAX_CARS);
    traffic.name = 'parking-traffic';
    // Kulling mit fester Kugel um die ganze Straße (die Autos bleiben auf ihr, Spur und Höhe eingerechnet).
    traffic.boundingSphere = pathSphere(trafficPath, terrain);
    traffic.count = 0;
    group.add(traffic);
    trafficColors = false;

    // Autos: je Parkblock ein Instanz-Mesh für das volle Modell mit fester Begrenzungskugel (der Sichtkegel sortiert je Zelle aus);
    // die Quader aller Zellen zeichnet ein gemeinsames Sammelmesh.
    removeCars();
    const cells = carCells(parking);
    const total = cells.reduce((sum, cell) => sum + cell.count, 0);
    const everything = new THREE.Box3();
    for (const cell of cells) {
      const near = new THREE.InstancedMesh(carGeometry, carMaterial, cell.count);
      near.name = 'parking-cars';
      let y0 = Infinity;
      let y1 = -Infinity;
      cell.slots.forEach((slot, k) => {
        const y = terrain.heightAt(slot.x, slot.z) + SURFACE_LIFT;
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
        matrix.makeTranslation(slot.x, y, slot.z);
        const hex = CAR_COLORS[(cell.first + k) % CAR_COLORS.length] ?? 0xffffff;
        near.setMatrixAt(k, matrix);
        near.setColorAt(k, color.setHex(hex));
      });
      const box: Box3Like = { x0: cell.rect.x0, x1: cell.rect.x1, y0, y1: y1 + carHeight, z0: cell.rect.z0, z1: cell.rect.z1 };
      everything.expandByPoint(position.set(box.x0, box.y0, box.z0)).expandByPoint(position.set(box.x1, box.y1, box.z1));
      near.instanceMatrix.needsUpdate = true;
      if (near.instanceColor) near.instanceColor.needsUpdate = true;
      near.boundingSphere = boxSphere(box);
      near.visible = false;
      group.add(near);
      carCellMeshes.push({
        cell,
        box,
        near,
        matrices: Float32Array.from(near.instanceMatrix.array as Float32Array),
        colors: Float32Array.from((near.instanceColor?.array as Float32Array | undefined) ?? []),
        level: 'far',
      });
    }
    if (total > 0) {
      const far = new THREE.InstancedMesh(carBoxGeometry, carMaterial, total);
      far.name = 'parking-cars-far';
      // Farben einmal anlegen (das Sammelmesh bekommt sie beim Füllen aus den Zellen).
      far.setColorAt(0, color.setHex(0xffffff));
      far.count = 0;
      far.visible = false;
      // Feste Kugel um alle Zellen: ein Aufruf, kein Culling je Zelle.
      far.boundingSphere = everything.getBoundingSphere(new THREE.Sphere());
      far.boundingSphere.radius += 1;
      group.add(far);
      carsFar = far;
    }
    // Nach dem Neuaufbau sofort die Stufe zum letzten Standort wählen (sonst bis zum nächsten `setViewpoint` alle fern).
    if (viewpoint) applyCarDetail();
    builtFor = `${parking.capacity}:${terrain.revision}`;
    shownCars = -1;
  };

  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const unit = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);

  const api: ParkingVisual = {
    update(parking, guestCount) {
      if (builtFor !== `${parking.capacity}:${terrain.revision}`) rebuild(parking);
      const count = Math.min(parkedCars(guestCount), parking.capacity);
      if (count !== shownCars) {
        shownCars = count;
        applyCarCells();
      }
    },
    setViewpoint(x, y, z) {
      if (!viewpoint) viewpoint = new THREE.Vector3();
      viewpoint.set(x, y, z);
      applyCarDetail();
    },
    animate(displayTime, arrivalsPerHour) {
      if (!traffic || trafficLength <= 0) return;
      // Anzahl der Autos auf der Straße folgt dem Andrang (Autos je Stunde geteilt durch einen festen Faktor).
      const wanted = Math.max(0, Math.min(ACCESS_MAX_CARS, Math.round(arrivalsPerHour / GUESTS_PER_CAR / 25)));
      traffic.count = wanted;
      const [minSpeed, maxSpeed] = ACCESS_CAR_SPEED;
      for (let i = 0; i < wanted; i++) {
        const key = `access#${i}`;
        const inbound = i % 2 === 0;
        const speed = minSpeed + (maxSpeed - minSpeed) * hashUnit(key, 'speed');
        const total = Math.max(0, displayTime) * speed + hashUnit(key, 'start') * trafficLength;
        const along = total - Math.floor(total / trafficLength) * trafficLength;
        // Eingehend: vom Straßenende zum Parkplatz (Weg nimmt ab); ausgehend: vom Parkplatz weg.
        const distance = inbound ? trafficLength - along : along;
        const { point, direction } = pointAlongPolyline(trafficPath, distance);
        const dx = inbound ? -direction.x : direction.x;
        const dz = inbound ? -direction.z : direction.z;
        // Rechtsverkehr: Spur rechts der Fahrtrichtung.
        const right = rightOf({ x: dx, z: dz });
        const x = point.x + right.x * ACCESS_LANE;
        const z = point.z + right.z * ACCESS_LANE;
        position.set(x, terrain.heightAt(x, z) + ROAD_LIFT, z);
        rotation.setFromAxisAngle(up, Math.atan2(dx, dz));
        matrix.compose(position, rotation, unit);
        traffic.setMatrixAt(i, matrix);
      }
      traffic.instanceMatrix.needsUpdate = true;
      if (!trafficColors) {
        // Farben nur einmal je Neuaufbau setzen (alle möglichen Autos), danach nur noch Positionen.
        for (let i = 0; i < ACCESS_MAX_CARS; i++) traffic.setColorAt(i, color.setHex(CAR_COLORS[(i * 3) % CAR_COLORS.length] ?? 0xffffff));
        if (traffic.instanceColor) traffic.instanceColor.needsUpdate = true;
        trafficColors = true;
      }
    },
    clear() {
      if (!surface && carCellMeshes.length === 0) return;
      removeMeshes();
      removeCars();
      builtFor = '';
      shownCars = -1;
    },
    dispose() {
      offSettings();
      removeMeshes();
      removeCars();
      carGeometry.dispose();
      carBoxGeometry.dispose();
      carMaterial.dispose();
      decorMaterial.dispose();
      accessMaterial.dispose();
      surfaceMaterial.dispose();
      markingMaterial.dispose();
      group.removeFromParent();
    },
  };
  return api;
}

/** Kugel um einen Quader. */
function boxSphere(box: Box3Like): THREE.Sphere {
  const center = new THREE.Vector3((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, (box.z0 + box.z1) / 2);
  return new THREE.Sphere(center, Math.hypot(box.x1 - box.x0, box.y1 - box.y0, box.z1 - box.z0) / 2 + 0.5);
}

/** Kugel um die Fahrlinie der Anfahrtsstraße samt Spur, Autolänge und Geländehöhe (feste Reserve), für das Culling des Verkehrs. */
function pathSphere(points: readonly Vec2[], terrain: Terrain): THREE.Sphere {
  const box = new THREE.Box3();
  for (const p of points) {
    const y = terrain.heightAt(p.x, p.z);
    box.expandByPoint(new THREE.Vector3(p.x, y, p.z));
  }
  const sphere = new THREE.Sphere();
  box.getBoundingSphere(sphere);
  // Reserve: Spurabstand, Autolänge, Höhenversatz zwischen Stützpunkten (die Autos folgen dem Gelände zwischen ihnen).
  sphere.radius += ACCESS_LANE + 6 + ROAD_LIFT + 2 + 4;
  return sphere;
}

/** Asphaltflächen der Blöcke als Raster (folgt dem Gelände). */
function surfaceGeometry(parking: ParkingLot, terrain: Terrain): THREE.BufferGeometry {
  return terrainGridGeometry(parkingBlocks(parking), SURFACE_CELL, terrain, SURFACE_LIFT);
}

/**
 * Markierung: heller Randstein mit weißer Randlinie nur an den Außenkanten der Fläche (nicht an den Nähten zwischen
 * zwei Blöcken) und weiße Stellplatzlinien (je Stellplatz links und rechts, in Fahrtrichtung der Autos), alles dem
 * Gelände folgend, knapp über der Fläche.
 */
function markingGeometry(parking: ParkingLot, terrain: Terrain): THREE.BufferGeometry {
  const blocks = parkingBlocks(parking);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const color = new THREE.Color(CURB_COLOR);
  const vertex = (x: number, z: number): number => {
    positions.push(x, terrain.heightAt(x, z) + MARKING_LIFT, z);
    colors.push(color.r, color.g, color.b);
    return positions.length / 3 - 1;
  };
  const quad = (a: number, b: number, c: number, d: number): void => {
    indices.push(a, b, c, c, b, d);
  };
  const covered = (x: number, z: number): boolean => blocks.some((b) => x > b.x0 + 0.01 && x < b.x1 - 0.01 && z > b.z0 + 0.01 && z < b.z1 - 0.01);
  // Streifen entlang einer Kante: von `from` nach `to` (Länge in m), `inward` ist die Richtung nach innen, Breite von `offset` bis `offset + width`.
  const strip = (b: ParkingRect, edge: 'north' | 'south' | 'west' | 'east', offset: number, width: number): void => {
    const horizontal = edge === 'north' || edge === 'south';
    const length = horizontal ? b.x1 - b.x0 : b.z1 - b.z0;
    const steps = Math.max(1, Math.ceil(length / 10));
    let prevA = -1;
    let prevB = -1;
    for (let s = 0; s <= steps; s++) {
      const t = (length * s) / steps;
      let x0: number;
      let z0: number;
      let x1: number;
      let z1: number;
      if (edge === 'north') {
        x0 = x1 = b.x0 + t;
        z0 = b.z0 + offset;
        z1 = b.z0 + offset + width;
      } else if (edge === 'south') {
        x0 = x1 = b.x0 + t;
        z0 = b.z1 - offset;
        z1 = b.z1 - offset - width;
      } else if (edge === 'west') {
        z0 = z1 = b.z0 + t;
        x0 = b.x0 + offset;
        x1 = b.x0 + offset + width;
      } else {
        z0 = z1 = b.z0 + t;
        x0 = b.x1 - offset;
        x1 = b.x1 - offset - width;
      }
      const a = vertex(x0, z0);
      const c = vertex(x1, z1);
      if (s > 0) quad(prevA, prevB, a, c);
      prevA = a;
      prevB = c;
    }
  };
  for (const b of blocks) {
    const midX = (b.x0 + b.x1) / 2;
    const midZ = (b.z0 + b.z1) / 2;
    const edges: ['north' | 'south' | 'west' | 'east', boolean][] = [
      ['north', !covered(midX, b.z0 - 1)],
      ['south', !covered(midX, b.z1 + 1)],
      ['west', !covered(b.x0 - 1, midZ)],
      ['east', !covered(b.x1 + 1, midZ)],
    ];
    for (const [edge, free] of edges) {
      if (!free) continue;
      color.setHex(CURB_COLOR);
      strip(b, edge, 0, CURB_WIDTH);
      color.setHex(MARKING_COLOR);
      strip(b, edge, CURB_WIDTH, EDGE_LINE_WIDTH);
    }
  }
  // Stellplatzlinien: je Stellplatz eine Linie an der linken und rechten Kante (Autos stehen in z-Richtung).
  color.setHex(MARKING_COLOR);
  for (const slot of parkingSlots(parking)) {
    for (const side of [-1, 1]) {
      const x = slot.x + (side * PARKING_SLOT_WIDTH) / 2;
      const a = vertex(x - SLOT_LINE_WIDTH / 2, slot.z - SLOT_LINE_LENGTH / 2);
      const b = vertex(x + SLOT_LINE_WIDTH / 2, slot.z - SLOT_LINE_LENGTH / 2);
      const c = vertex(x - SLOT_LINE_WIDTH / 2, slot.z + SLOT_LINE_LENGTH / 2);
      const d = vertex(x + SLOT_LINE_WIDTH / 2, slot.z + SLOT_LINE_LENGTH / 2);
      quad(a, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

interface RoadVisual {
  readonly mesh: THREE.Mesh;
  dispose(): void;
}

function createRoadMaterial(): THREE.MeshLambertMaterial {
  return createSurfaceMaterial({ color: 0x3b3d40, side: THREE.DoubleSide, ...decalOffset(3) });
}

/** Dunkelgraues Band entlang der Straße, folgt dem Gelände. */
function createRoadVisual(road: { id: string; points: readonly Vec2[] }, terrain: Terrain, material: THREE.MeshLambertMaterial): RoadVisual {
  const half = ROAD_WIDTH / 2;
  const geometry = ribbonGeometry({ points: road.points, terrain, lift: ROAD_LIFT, offsets: [-half, half], quads: [[0, 1]] });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = road.id;
  return {
    mesh,
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
    },
  };
}
