// Darstellung eines Lifts je Typ: Stationen, Stützen und Seile als eine feste Geometrie,
// dazu fahrende Fahrzeuge (Bügel, Sessel, Kabinen) als InstancedMesh. Liest nur, schreibt nie in den Zustand.
// Die Fahrlinie kommt aus core/geometry.ts (liftRidePath) – dieselbe wie bei den Gästen, damit beide
// deckungsgleich bleiben: Sessel und Kabinen hängen am Seil, Schlepplift-Bügel reichen vom Seil zum Gast am Boden.
// Die Fahrzeuge laufen auf der Anzeigeuhr (src/app/display-clock.ts), nicht auf der Spielzeit; den Umlauf
// rechnet core/carrier-motion.ts, damit src/skiers/view.ts die Figuren in dieselben Sessel setzen kann.
import * as THREE from 'three';
import { createGlassMaterial, createSurfaceMaterial } from '../render/surface-material';
import { vec as v } from '../render/building-kit';
import { DRAG_ROPE_HEIGHT, leftOf, LIFT_LINE_SPECS, liftRidePath, liftStations, rightOf, type RidePath, unitVec2 } from '../core/geometry';
import { STATION_SPECS, type StationKind, type StationSpec } from '../core/station-layout';
import type { Lift, LiftType, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { carrierPosition, liftCarrierSetup } from '../core/carrier-motion';
import { stationFrame } from '../core/station-frame';
import { CABLE_OFFSET } from '../core/station-layout';
import { addPylon, addStation, addStationRollers } from './lift-stations';
import { buildVehicle } from './lift-vehicles';
import { PartBuilder } from '../render/parts-render';

/** Darstellungswerte je Lifttyp. */
interface LiftLook {
  /** Abstand der Stützen entlang der Strecke (m). */
  readonly pylonSpacing: number;
  readonly pylonThickness: number;
  /** Seitlicher Versatz der beiden Seile von der Mittellinie (m); die Fahrzeuge hängen zur Mitte hin. */
  readonly cableOffset: number;
  readonly cableThickness: number;
  /** Maße der Station (Seilhöhe, Deck, Wände, Dach), aus core/station-layout.ts. */
  readonly station: StationSpec;
  readonly wallColor: number;
  readonly roofColor: number;
  readonly carrierColors: readonly number[];
}

const LOOKS: Readonly<Record<LiftType, LiftLook>> = {
  drag: {
    pylonSpacing: 60,
    pylonThickness: 0.7,
    cableOffset: CABLE_OFFSET.drag,
    cableThickness: 0.32,
    station: STATION_SPECS.drag,
    wallColor: 0x9a6a3c,
    roofColor: 0x5b6b7a,
    carrierColors: [0x3a3d42],
  },
  chair4: {
    pylonSpacing: 125,
    pylonThickness: 1.2,
    cableOffset: CABLE_OFFSET.chair4,
    cableThickness: 0.5,
    station: STATION_SPECS.chair4,
    wallColor: 0x8a5a33,
    roofColor: 0xb3392b,
    carrierColors: [0xd9483b, 0xe8b923, 0x3b7bd9],
  },
  chair6: {
    pylonSpacing: 125,
    pylonThickness: 1.4,
    cableOffset: CABLE_OFFSET.chair6,
    cableThickness: 0.55,
    station: STATION_SPECS.chair6,
    wallColor: 0x8a5a33,
    roofColor: 0x2f6fb3,
    carrierColors: [0x2f6fb3, 0xe8b923, 0xd9483b],
  },
  chair8: {
    pylonSpacing: 125,
    pylonThickness: 1.6,
    cableOffset: CABLE_OFFSET.chair8,
    cableThickness: 0.6,
    station: STATION_SPECS.chair8,
    wallColor: 0x8a5a33,
    roofColor: 0x2e8b57,
    carrierColors: [0x2e8b57, 0xe8b923, 0xf2f2f2],
  },
  gondola: {
    pylonSpacing: 180,
    pylonThickness: 1.9,
    cableOffset: CABLE_OFFSET.gondola,
    cableThickness: 0.6,
    station: STATION_SPECS.gondola,
    wallColor: 0xb8b2a6,
    roofColor: 0x4a5560,
    carrierColors: [0xd9483b, 0xf2f2f2, 0x3b7bd9],
  },
};

const COLOR_CABLE = 0x1e1e22;
const LIFT_TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];

/** Gemeinsame Ressourcen aller Lifte, einmal pro Sitzung. */
export interface LiftResources {
  readonly staticMaterial: THREE.MeshLambertMaterial;
  readonly carrierMaterial: THREE.MeshLambertMaterial;
  /** Durchscheinendes Glas der Fahrzeuge (Fenster, Hauben). */
  readonly glassMaterial: THREE.MeshLambertMaterial;
  /** Fahrzeug je Lifttyp; Ursprung am Seil, Blick in +z, das Fahrzeug hängt direkt unter seinem Seilstrang. */
  readonly carrierGeometry: Readonly<Record<LiftType, THREE.BufferGeometry>>;
  /** Glasteile je Lifttyp (nicht jedes Fahrzeug hat welche). */
  readonly glassGeometry: Readonly<Partial<Record<LiftType, THREE.BufferGeometry>>>;
  dispose(): void;
}

export function createLiftResources(): LiftResources {
  const staticMaterial = createSurfaceMaterial({ vertexColors: true });
  // Fahrzeuge sind rund und weich schattiert (keine Kanten wie bei Stationen und Stützen).
  const carrierMaterial = createSurfaceMaterial({ vertexColors: true });
  const glassMaterial = createGlassMaterial(0.38);
  const carrierGeometry = {} as Record<LiftType, THREE.BufferGeometry>;
  const glassGeometry: Partial<Record<LiftType, THREE.BufferGeometry>> = {};
  for (const type of LIFT_TYPES) {
    const vehicle = buildVehicle(type, 0);
    carrierGeometry[type] = vehicle.solid;
    if (vehicle.glass) glassGeometry[type] = vehicle.glass;
  }
  return {
    staticMaterial,
    carrierMaterial,
    glassMaterial,
    carrierGeometry,
    glassGeometry,
    dispose: () => {
      staticMaterial.dispose();
      carrierMaterial.dispose();
      glassMaterial.dispose();
      for (const type of LIFT_TYPES) {
        carrierGeometry[type].dispose();
        glassGeometry[type]?.dispose();
      }
    },
  };
}

export interface LiftVisual {
  readonly group: THREE.Group;
  /** Fahrzeuge auf die Anzeigezeit `displayTime` setzen (Anzeige-Spielsekunden, siehe src/app/display-clock.ts). */
  update(displayTime: number): void;
  dispose(): void;
}

/** Waagerechte Fahrtrichtung (Einheitsvektor) von a nach b. */
function direction(a: Vec2, b: Vec2): Vec2 {
  return unitVec2(b.x - a.x, b.z - a.z);
}

/** Fahrtrichtung an jedem Punkt der Fahrlinie: Richtung des Abschnitts, an Ecken gemittelt. */
function pointDirections(path: RidePath): Vec2[] {
  return path.points.map((p, i) => {
    const prev = path.points[i - 1];
    const next = path.points[i + 1];
    const a = prev ? direction(prev, p) : null;
    const b = next ? direction(p, next) : null;
    if (a && b) return unitVec2(a.x + b.x, a.z + b.z);
    return a ?? b ?? { x: 0, z: 1 };
  });
}

/** Die beiden Seilstränge als Punktfolgen (Bergfahrt `up`, Talfahrt `down`). */
interface CableLines {
  readonly up: readonly THREE.Vector3[];
  readonly down: readonly THREE.Vector3[];
}

/** Feste Teile eines Lifts: undurchsichtige (Stationen, Seile, Stützen) und Glas der Stationen. */
interface StaticParts {
  readonly parts: PartBuilder;
  readonly stationGlass: PartBuilder;
}

/** Eine Station samt Anstell-Zone (Tal, Mitte) bzw. Ausstiegsrampe (Berg). */
function addLiftStation(lift: Lift, terrain: Terrain, look: LiftLook, parts: PartBuilder, stationGlass: PartBuilder, which: StationKind | 'top'): void {
  const { center: at, dir } = stationFrame(lift, which);
  const { width, length, houseOffset, cableHeight } = look.station;
  // Das Gebäude steht seitlich zum Talfahrt-Strang hin versetzt (nur Schlepplift); Seil und Scheibe bleiben auf der Fahrlinie.
  const toHouse = leftOf(dir);
  const house: Vec2 = { x: at.x + toHouse.x * houseOffset, z: at.z + toHouse.z * houseOffset };
  const houseHeight = terrain.heightAt(house.x, house.z);
  let lowest = houseHeight;
  for (const sx of [-1, 1]) {
    for (const sd of [-1, 1]) {
      const x = house.x + dir.z * sx * (width / 2) + dir.x * sd * (length / 2);
      const z = house.z - dir.x * sx * (width / 2) + dir.z * sd * (length / 2);
      lowest = Math.min(lowest, terrain.heightAt(x, z));
    }
  }
  // Seilhöhe in Stationsmitte (absolut): dieselbe Höhe wie der Anfang der Fahrlinie (liftRidePath, bzw. Förderseil des Schlepplifts).
  const cableY = terrain.heightAt(at.x, at.z) + cableHeight;
  // Tal- und Mittelstation bekommen die Anstell-Zone, die Bergstation die Ausstiegsrampe.
  const groundAt = (x: number, z: number): number => terrain.heightAt(x, z);
  const queue = which !== 'top' ? { type: lift.type, which, groundAt } : null;
  const exit = which === 'top' ? { type: lift.type, groundAt } : null;
  addStation(parts, stationGlass, at, dir, houseHeight, lowest, cableY, { ...look.station, cableOffset: look.cableOffset }, look.roofColor, queue, exit);
}

/** Stützen: konischer Mast auf Betonfundament mit Leiter, Traverse und Rollenbatterien. */
function addPylons(parts: PartBuilder, terrain: Terrain, look: LiftLook, path: RidePath, pointDirs: readonly Vec2[], followsTerrain: boolean, ropeLift: number): void {
  const pylon = (x: number, cableY: number, z: number, dir: Vec2): void => {
    addPylon(parts, { x, z }, dir, terrain.heightAt(x, z), cableY, { thickness: look.pylonThickness, cableOffset: look.cableOffset });
  };
  if (followsTerrain) {
    // Schlepplift: Stützen an Stichproben der Fahrlinie, etwa alle pylonSpacing Meter.
    let lastAlong = 0;
    for (let i = 1; i < path.points.length - 1; i++) {
      const along = path.cumulative[i] ?? 0;
      if (along - lastAlong < look.pylonSpacing || path.length - along < look.pylonSpacing / 2) continue;
      lastAlong = along;
      const p = path.points[i];
      if (p) pylon(p.x, p.y + ropeLift, p.z, pointDirs[i] ?? { x: 0, z: 1 });
    }
    return;
  }
  // Seilbahn: In den Stationen läuft das Seil waagerecht bis zum Aus-/Einfahrtspunkt an der Hallenstirn (`stationExits`); dort hält eine Rollenbatterie am Hallenende das Seil, keine Stütze. Je freiem Abschnitt
  // (Ausfahrt → Einfahrt) entweder die vom Spiel gesetzten Stützen (Seil nicht gerade, siehe liftRidePath) oder, bei
  // geradem Seil, Stützen in regelmäßigem Abstand.
  for (const index of path.stationExits) {
    const p = path.points[index];
    if (!p) continue;
    // Hallenende: die Stationsmitte ist der Nachbarpunkt (vor der Einfahrt bzw. hinter der Ausfahrt).
    const center = path.stationExits.indexOf(index) % 2 === 0 ? path.points[index - 1] : path.points[index + 1];
    if (!center) continue;
    addStationRollers(parts, p, pointDirs[index] ?? { x: 0, z: 1 }, p.y, terrain.heightAt(center.x, center.z) + look.station.wall, {
      thickness: look.pylonThickness,
      cableOffset: look.cableOffset,
    });
  }
  for (let section = 0; section + 1 < path.stationExits.length; section += 2) {
    const from = path.stationExits[section] ?? 0;
    const to = path.stationExits[section + 1] ?? path.points.length - 1;
    if (to - from > 1) {
      // Zwischenpunkte der Fahrlinie sind die gesetzten Stützen; Seilhöhe und Stützenhöhe folgen dem Profil.
      for (let i = from + 1; i < to; i++) {
        const p = path.points[i];
        if (p) pylon(p.x, p.y, p.z, pointDirs[i] ?? { x: 0, z: 1 });
      }
      continue;
    }
    const a = path.points[from];
    const b = path.points[to];
    if (!a || !b) continue;
    const dir = direction(a, b);
    const count = Math.max(0, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / look.pylonSpacing) - 1);
    for (let k = 1; k <= count; k++) {
      const t = k / (count + 1);
      pylon(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t, dir);
    }
  }
}

/** Stationen, Seile und Stützen eines Lifts als feste Geometrie (noch nicht gebaut). */
function buildStaticParts(lift: Lift, terrain: Terrain, look: LiftLook, path: RidePath, pointDirs: readonly Vec2[], lines: CableLines, ropeLift: number): StaticParts {
  const parts = new PartBuilder();
  const stationGlass = new PartBuilder();
  const stations = liftStations(lift);
  stations.forEach((_, i) => {
    addLiftStation(lift, terrain, look, parts, stationGlass, i === 0 ? 'bottom' : i === stations.length - 1 ? 'top' : 'middle');
  });
  for (let i = 1; i < lines.up.length; i++) {
    const a0 = lines.up[i - 1];
    const a1 = lines.up[i];
    const b0 = lines.down[i - 1];
    const b1 = lines.down[i];
    if (a0 && a1) parts.beam(a0, a1, look.cableThickness, COLOR_CABLE);
    if (b0 && b1) parts.beam(b0, b1, look.cableThickness, COLOR_CABLE);
  }
  addPylons(parts, terrain, look, path, pointDirs, LIFT_LINE_SPECS[lift.type].followsTerrain, ropeLift);
  return { parts, stationGlass };
}

/** Fahrzeuge eines Lifts: Instanzen samt Fortschreibung auf die Anzeigezeit. */
interface Carriers {
  /** Zur Gruppe hinzuzufügen (Reihenfolge: Fahrzeuge, dann Glas). */
  readonly objects: readonly THREE.Object3D[];
  update(displayTime: number): void;
  dispose(): void;
}

function createCarriers(lift: Lift, path: RidePath, look: LiftLook, resources: LiftResources, pointDirs: readonly Vec2[], lines: CableLines, ropeLift: number): Carriers {
  const { up, down } = lines;
  // Kuppelbare Lifte fahren in Tal-, Mittel- und Bergstation langsam vor (carrier-motion.ts).
  const { length, layout } = liftCarrierSetup(lift, path);
  const { count } = layout;
  const carriers = new THREE.InstancedMesh(resources.carrierGeometry[lift.type], resources.carrierMaterial, count);
  carriers.frustumCulled = false;
  const color = new THREE.Color();
  for (let i = 0; i < count; i++) {
    carriers.setColorAt(i, color.set(look.carrierColors[i % look.carrierColors.length] ?? 0xffffff));
  }
  const objects: THREE.Object3D[] = [carriers];
  const glassSource = resources.glassGeometry[lift.type];
  const glass = glassSource ? new THREE.InstancedMesh(glassSource, resources.glassMaterial, count) : null;
  if (glass) {
    glass.frustumCulled = false;
    glass.renderOrder = 1;
    objects.push(glass);
  }

  const axis = v(0, 1, 0);
  const quatUp = pointDirs.map((d) => new THREE.Quaternion().setFromAxisAngle(axis, Math.atan2(d.x, d.z)));
  const quatDown = pointDirs.map((d) => new THREE.Quaternion().setFromAxisAngle(axis, Math.atan2(d.x, d.z) + Math.PI));
  const position = new THREE.Vector3();
  const turnQuat = new THREE.Quaternion();
  const unit = new THREE.Vector3(1, 1, 1);
  const matrix = new THREE.Matrix4();
  const last = path.points.length - 1;

  /** Abschnitt (Index des Anfangspunkts) und Anteil darin für eine Strecke `along` ab der Talstation. */
  const locate = (along: number): { index: number; t: number } => {
    let lo = 0;
    let hi = last;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((path.cumulative[mid] ?? Infinity) <= along) lo = mid;
      else hi = mid - 1;
    }
    const index = Math.min(lo, Math.max(0, last - 1));
    const start = path.cumulative[index] ?? 0;
    const segment = (path.cumulative[index + 1] ?? start) - start;
    return { index, t: segment > 0 ? Math.min(1, Math.max(0, (along - start) / segment)) : 0 };
  };

  const update = (displayTime: number): void => {
    for (let i = 0; i < count; i++) {
      const { along, goingUp, turning } = carrierPosition(displayTime, lift.speed, layout, length, i);
      if (turning) {
        // Wendekurve in der Station: Halbkreis um das Seilende vom einen Strang zum anderen.
        const top = turning.end === 'top';
        const end = top ? last : 0;
        const c = path.points[end];
        const d = pointDirs[end] ?? { x: 0, z: 1 };
        if (!c) continue;
        const phi = turning.t * Math.PI;
        const off = look.cableOffset;
        const right = rightOf(d);
        const sign = top ? 1 : -1;
        const lateral = off * Math.cos(phi) * sign;
        const forward = off * Math.sin(phi) * sign;
        position.set(c.x + right.x * lateral + d.x * forward, c.y + ropeLift, c.z + right.z * lateral + d.z * forward);
        const hx = sign * (d.x * Math.cos(phi) - right.x * Math.sin(phi));
        const hz = sign * (d.z * Math.cos(phi) - right.z * Math.sin(phi));
        turnQuat.setFromAxisAngle(axis, Math.atan2(hx, hz));
        matrix.compose(position, turnQuat, unit);
        carriers.setMatrixAt(i, matrix);
        glass?.setMatrixAt(i, matrix);
        continue;
      }
      const { index, t } = locate(along);
      const line = goingUp ? up : down;
      const a = line[index];
      const b = line[index + 1] ?? a;
      if (!a || !b) continue;
      position.lerpVectors(a, b, t);
      const quat = (goingUp ? quatUp : quatDown)[index];
      if (quat) matrix.compose(position, quat, unit);
      carriers.setMatrixAt(i, matrix);
      glass?.setMatrixAt(i, matrix);
    }
    carriers.instanceMatrix.needsUpdate = true;
    if (glass) glass.instanceMatrix.needsUpdate = true;
  };
  return {
    objects,
    update,
    dispose: () => {
      carriers.dispose();
      glass?.dispose();
    },
  };
}

export function createLiftVisual(lift: Lift, terrain: Terrain, resources: LiftResources): LiftVisual {
  const group = new THREE.Group();
  group.name = lift.id;
  const look = LOOKS[lift.type];
  const path: RidePath = liftRidePath(terrain, lift);
  const ropeLift = LIFT_LINE_SPECS[lift.type].followsTerrain ? DRAG_ROPE_HEIGHT : 0;
  const pointDirs = pointDirections(path);

  // Seile im Rechtsverkehr: Bergfahrt rechts (Seite +1), Talfahrt links (Seite -1), jeweils in Fahrtrichtung der Bergfahrt gesehen.
  const sideLine = (side: 1 | -1): THREE.Vector3[] =>
    path.points.map((p, i) => {
      const d = pointDirs[i] ?? { x: 0, z: 1 };
      const right = rightOf(d);
      return v(p.x + right.x * look.cableOffset * side, p.y + ropeLift, p.z + right.z * look.cableOffset * side);
    });
  const lines: CableLines = { up: sideLine(1), down: sideLine(-1) };

  const { parts, stationGlass } = buildStaticParts(lift, terrain, look, path, pointDirs, lines, ropeLift);
  const staticGeometry = parts.build();
  group.add(new THREE.Mesh(staticGeometry, resources.staticMaterial));
  const stationGlassGeometry = stationGlass.build();
  const stationGlassMesh = new THREE.Mesh(stationGlassGeometry, resources.glassMaterial);
  stationGlassMesh.renderOrder = 1;
  group.add(stationGlassMesh);

  const carriers = createCarriers(lift, path, look, resources, pointDirs, lines, ropeLift);
  for (const object of carriers.objects) group.add(object);
  carriers.update(0);

  return {
    group,
    update: carriers.update,
    dispose: () => {
      group.removeFromParent();
      staticGeometry.dispose();
      stationGlassGeometry.dispose();
      carriers.dispose();
    },
  };
}
