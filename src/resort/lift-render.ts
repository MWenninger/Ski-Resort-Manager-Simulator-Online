// Darstellung eines Lifts je Typ: Stationen, Stützen und Seile als eine feste Geometrie,
// dazu fahrende Fahrzeuge (Bügel, Sessel, Kabinen) als InstancedMesh. Liest nur, schreibt nie in den Zustand.
// Die Fahrlinie kommt aus core/geometry.ts (liftRidePath) – dieselbe wie bei den Gästen, damit beide
// deckungsgleich bleiben: Sessel und Kabinen hängen am Seil, Schlepplift-Bügel reichen vom Seil zum Gast am Boden.
// Die Fahrzeuge laufen auf der Anzeigeuhr (src/app/display-clock.ts), nicht auf der Spielzeit; den Umlauf
// rechnet core/carrier-motion.ts, damit src/skiers/view.ts die Figuren in dieselben Sessel setzen kann.
import * as THREE from 'three';
import { createGlassMaterial, createSurfaceMaterial } from '../render/surface-material';
import { vec as v } from '../render/building-kit';
import { DRAG_ROPE_HEIGHT, leftOf, LIFT_LINE_SPECS, liftRidePath, liftStations, rightOf, type RidePath } from '../core/geometry';
import { STATION_SPECS, type StationKind, type StationSpec } from '../core/station-layout';
import type { Lift, LiftType, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { carrierPosition, liftCarrierSetup } from '../core/carrier-motion';
import { stationFrame } from '../core/station-frame';
import { PYLON_SPACING, PYLON_THICKNESS } from '../core/pylon-dims';
import { liftPylonSpots, pointDirections, type PylonSpot } from '../core/pylon-spots';
import { CABLE_OFFSET } from '../core/station-layout';
import { addPylon, addStation, addStationRollers } from './lift-stations';
import { hallFootprint, hallSections, stationBend } from './station-bend';
import { buildVehicle, buildVehicleLod } from './lift-vehicles';
import { liftDetail, pylonSections, type LiftDetail, type LiftDetailRanges } from './lift-lod';
import { PartBuilder } from '../render/parts-render';
import { GUEST_HEIGHT_M, GUEST_MIN_PX, VEHICLE_K_MAX, referenceDistanceFromProjection, scaleByDistance } from '../render/scale-by-distance';
import { appendCable, buildCableGeometry, createCableData, createCableMaterial, createCableMesh, createCableUniforms, type CableUniforms } from './cable-render';

/** Darstellungswerte je Lifttyp. */
interface LiftLook {
  /** Abstand der Stützen entlang der Strecke (m). */
  readonly pylonSpacing: number;
  /** Durchmesser des Stützenmastes am Fuß (m), siehe pylon-render.ts. */
  readonly pylonThickness: number;
  /** Seitlicher Versatz der beiden Seile von der Mittellinie (m); die Fahrzeuge hängen zur Mitte hin. */
  readonly cableOffset: number;
  /** Echter Seildurchmesser (m); auf dem Bildschirm mindestens `CABLE_MIN_PX` breit (cable-render.ts). */
  readonly cableThickness: number;
  /** Maße der Station (Seilhöhe, Deck, Wände, Dach), aus core/station-layout.ts. */
  readonly station: StationSpec;
  readonly wallColor: number;
  readonly roofColor: number;
  readonly carrierColors: readonly number[];
}

const LOOKS: Readonly<Record<LiftType, LiftLook>> = {
  drag: {
    pylonSpacing: PYLON_SPACING.drag,
    pylonThickness: PYLON_THICKNESS.drag,
    cableOffset: CABLE_OFFSET.drag,
    cableThickness: 0.04,
    station: STATION_SPECS.drag,
    wallColor: 0x9a6a3c,
    roofColor: 0x5b6b7a,
    carrierColors: [0x3a3d42],
  },
  chair4: {
    pylonSpacing: PYLON_SPACING.chair4,
    pylonThickness: PYLON_THICKNESS.chair4,
    cableOffset: CABLE_OFFSET.chair4,
    cableThickness: 0.05,
    station: STATION_SPECS.chair4,
    wallColor: 0x8a5a33,
    roofColor: 0xb3392b,
    carrierColors: [0xd9483b, 0xe8b923, 0x3b7bd9],
  },
  chair6: {
    pylonSpacing: PYLON_SPACING.chair6,
    pylonThickness: PYLON_THICKNESS.chair6,
    cableOffset: CABLE_OFFSET.chair6,
    cableThickness: 0.05,
    station: STATION_SPECS.chair6,
    wallColor: 0x8a5a33,
    roofColor: 0x2f6fb3,
    carrierColors: [0x2f6fb3, 0xe8b923, 0xd9483b],
  },
  chair8: {
    pylonSpacing: PYLON_SPACING.chair8,
    pylonThickness: PYLON_THICKNESS.chair8,
    cableOffset: CABLE_OFFSET.chair8,
    cableThickness: 0.06,
    station: STATION_SPECS.chair8,
    wallColor: 0x8a5a33,
    roofColor: 0x2e8b57,
    carrierColors: [0x2e8b57, 0xe8b923, 0xf2f2f2],
  },
  gondola: {
    pylonSpacing: PYLON_SPACING.gondola,
    pylonThickness: PYLON_THICKNESS.gondola,
    cableOffset: CABLE_OFFSET.gondola,
    cableThickness: 0.06,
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
  /** Seile: Mindestbreite auf dem Bildschirm per Shader (cable-render.ts). */
  readonly cableMaterial: THREE.MeshLambertMaterial;
  readonly cableUniforms: CableUniforms;
  /** Durchscheinendes Glas der Fahrzeuge (Fenster, Hauben). */
  readonly glassMaterial: THREE.MeshLambertMaterial;
  /** Fahrzeug je Lifttyp; Ursprung am Seil, Blick in +z, das Fahrzeug hängt direkt unter seinem Seilstrang. */
  readonly carrierGeometry: Readonly<Record<LiftType, THREE.BufferGeometry>>;
  /** Glasteile je Lifttyp (nicht jedes Fahrzeug hat welche); auch für die mittlere Stufe. */
  readonly glassGeometry: Readonly<Partial<Record<LiftType, THREE.BufferGeometry>>>;
  /** Vereinfachte Fahrzeuge je Lifttyp (W1L-b): mittel und fern; fehlt eines, wird es in dieser Stufe weggelassen. */
  readonly carrierLodGeometry: Readonly<Record<'mid' | 'far', Readonly<Partial<Record<LiftType, THREE.BufferGeometry>>>>>;
  dispose(): void;
}

export function createLiftResources(): LiftResources {
  const staticMaterial = createSurfaceMaterial({ vertexColors: true });
  // Fahrzeuge sind rund und weich schattiert (keine Kanten wie bei Stationen und Stützen).
  const carrierMaterial = createSurfaceMaterial({ vertexColors: true });
  const glassMaterial = createGlassMaterial(0.38);
  const cableUniforms = createCableUniforms();
  const cableMaterial = createCableMaterial(cableUniforms);
  const carrierGeometry = {} as Record<LiftType, THREE.BufferGeometry>;
  const glassGeometry: Partial<Record<LiftType, THREE.BufferGeometry>> = {};
  const carrierLodGeometry: Record<'mid' | 'far', Partial<Record<LiftType, THREE.BufferGeometry>>> = { mid: {}, far: {} };
  for (const type of LIFT_TYPES) {
    const vehicle = buildVehicle(type, 0);
    carrierGeometry[type] = vehicle.solid;
    if (vehicle.glass) glassGeometry[type] = vehicle.glass;
    for (const detail of ['mid', 'far'] as const) {
      const geometry = buildVehicleLod(type, 0, detail);
      if (geometry) carrierLodGeometry[detail][type] = geometry;
    }
  }
  return {
    staticMaterial,
    carrierMaterial,
    glassMaterial,
    cableMaterial,
    cableUniforms,
    carrierGeometry,
    glassGeometry,
    carrierLodGeometry,
    dispose: () => {
      staticMaterial.dispose();
      carrierMaterial.dispose();
      glassMaterial.dispose();
      cableMaterial.dispose();
      for (const type of LIFT_TYPES) {
        carrierGeometry[type].dispose();
        glassGeometry[type]?.dispose();
        carrierLodGeometry.mid[type]?.dispose();
        carrierLodGeometry.far[type]?.dispose();
      }
    },
  };
}

/**
 * Kamera- und Bildangaben für die optische Vergrößerung der Fahrzeuge mit dem Abstand (Plan Maßstab, `scale-by-distance.ts`):
 * Sessel und Gondeln wachsen wie die Gäste ab dem Referenzabstand (Gast 1,8 m = `GUEST_MIN_PX` hoch) bis `VEHICLE_K_MAX`,
 * und zwar um den Seilanker (den Ursprung des Fahrzeugs). Sitzende Gäste müssen mit demselben Faktor und Anker skaliert werden.
 */
export interface VehicleView {
  readonly cameraPosition: THREE.Vector3;
  /** `camera.projectionMatrix.elements[5]` (= 1 / tan(fov/2)). */
  readonly projectionScaleY: number;
  /** Höhe der Bildfläche in CSS-Pixeln. */
  readonly viewportHeightPx: number;
  /**
   * Reichweiten der Detailstufen (W1L-b, aus dem Qualitätsprofil `liftNearRange`/`liftMidRange`); fehlen sie, bleibt alles
   * im vollen Modell. Gilt für Fahrzeuge (Abstand zum Seilanker) und Stützenabschnitte (Abstand zur nächsten Stütze am Seil).
   */
  readonly detail?: LiftDetailRanges;
  /** Ich-Sicht: Fahrzeuge in echter Größe (keine Vergrößerung mit dem Abstand). */
  readonly realScale?: boolean;
}

/** Faktor der optischen Vergrößerung eines Fahrzeugs im Abstand `distance` vom Seilanker. */
export function vehicleScale(distance: number, view: Pick<VehicleView, 'projectionScaleY' | 'viewportHeightPx' | 'realScale'>): number {
  if (view.realScale === true) return 1;
  const d0 = referenceDistanceFromProjection(GUEST_HEIGHT_M, view.viewportHeightPx, view.projectionScaleY, GUEST_MIN_PX);
  return scaleByDistance(distance, d0, VEHICLE_K_MAX);
}

export interface LiftVisual {
  readonly group: THREE.Group;
  /**
   * Fahrzeuge auf die Anzeigezeit `displayTime` setzen (Anzeige-Spielsekunden, siehe src/app/display-clock.ts). Mit `view`
   * wachsen Sessel und Gondeln mit dem Kameraabstand (Schlepplift-Bügel nicht: die Gäste stehen am Boden).
   */
  update(displayTime: number, view?: VehicleView): void;
  dispose(): void;
}

/** Die beiden Seilstränge als Punktfolgen (Bergfahrt `up`, Talfahrt `down`). */
interface CableLines {
  readonly up: readonly THREE.Vector3[];
  readonly down: readonly THREE.Vector3[];
}

/** Feste Teile eines Lifts: undurchsichtige (Stationen samt Rollenbatterien am Hallenende), Glas der Stationen, Stützen. */
interface StaticParts {
  readonly parts: PartBuilder;
  /** Stützen, je Detailstufe gezeichnet (W1L-b). */
  readonly pylons: readonly PylonSpot[];
  readonly stationGlass: PartBuilder;
  /** Seile als eigene Geometrie (Mindestbreite im Shader). */
  readonly cables: THREE.BufferGeometry;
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
  // Mittelstation mit Knick: Die Halle steht in zwei Hälften je Seilabschnitt (station-bend.ts); der Sockel reicht bis zum
  // tiefsten Punkt unter beiden Hälften.
  const bend = which === 'middle' ? stationBend(lift) : null;
  if (bend) {
    for (const point of hallFootprint(hallSections(house, dir, width, length, 0, bend), width)) lowest = Math.min(lowest, terrain.heightAt(point.x, point.z));
  }
  // Seilhöhe in Stationsmitte (absolut): dieselbe Höhe wie der Anfang der Fahrlinie (liftRidePath, bzw. Förderseil des Schlepplifts).
  const cableY = terrain.heightAt(at.x, at.z) + cableHeight;
  // Tal- und Mittelstation bekommen die Anstell-Zone, die Bergstation die Ausstiegsrampe.
  const groundAt = (x: number, z: number): number => terrain.heightAt(x, z);
  const queue = which !== 'top' ? { type: lift.type, which, groundAt } : null;
  const exit = which === 'top' ? { type: lift.type, groundAt } : null;
  addStation(parts, stationGlass, at, dir, houseHeight, lowest, cableY, { ...look.station, cableOffset: look.cableOffset }, look.roofColor, queue, exit, bend);
}

/**
 * Stützen (konischer Mast auf Betonfundament mit Leiter, Traverse und Rollenbatterien): Die Standorte kommen aus der gemeinsamen
 * Liste `liftPylonSpots` (core/pylon-spots.ts, dieselbe wie die Hindernisse des Fahrmodus); die Rollenbatterien am Hallenende
 * der Stationen (Paket Q1b: dort hält ein Querträger das Seil, keine Stütze) gehören zur Station und kommen direkt in `parts`.
 */
function addPylons(parts: PartBuilder, terrain: Terrain, look: LiftLook, path: RidePath, pointDirs: readonly Vec2[], followsTerrain: boolean, type: LiftType): PylonSpot[] {
  if (!followsTerrain) {
    // Seilbahn: In den Stationen läuft das Seil waagerecht bis zum Aus-/Einfahrtspunkt an der Hallenstirn (`stationExits`).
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
  }
  return liftPylonSpots(path, type, pointDirs);
}

/** Stützen eines Abschnitts in allen drei Detailstufen (je ein Mesh, sichtbar ist genau eines). */
interface PylonSection {
  /** Seilpunkte der Stützen (Abstand zur Kamera wählt die Stufe). */
  readonly anchors: readonly THREE.Vector3[];
  readonly meshes: Readonly<Record<LiftDetail, THREE.Mesh>>;
  detail: LiftDetail;
}

/** Stützen eines Lifts: Abschnitte mit Detailstufen (W1L-b), dazu ganze Lifte in einem Mesh je ferner Stufe. */
interface Pylons {
  readonly objects: readonly THREE.Object3D[];
  update(view?: VehicleView): void;
  dispose(): void;
}

const DETAILS: readonly LiftDetail[] = ['near', 'mid', 'far'];

/**
 * Stützen in Abschnitten (`pylonSections`, je bis zu drei Stützen) mit je einem Mesh pro Detailstufe; je Bild wird die Stufe
 * aus dem Abstand der Kamera zur nächsten Stütze des Abschnitts gewählt und nur dieses Mesh gezeigt. Nur die nahe Stufe wirft
 * Schatten (`userData.noShadow` an den übrigen, ausgewertet in view.ts). Gewöhnliche Meshes: Frustum-Culling je Abschnitt.
 * W8a: Steht kein Abschnitt eines Lifts in der nahen Stufe, zeigt ein einziges Mesh über alle Stützen des Lifts (`lodAll`, mittel,
 * sobald ein Abschnitt mittel ist, sonst fern) statt eines Meshes je Abschnitt; so kostet ein ferner Lift einen Zeichenaufruf für alle Stützen
 * (G0: auch bei gemischten Stufen, vorher nur bei einheitlicher).
 */
function createPylonSections(spots: readonly PylonSpot[], terrain: Terrain, look: LiftLook, material: THREE.Material): Pylons {
  const dims = { thickness: look.pylonThickness, cableOffset: look.cableOffset };
  const sections: PylonSection[] = pylonSections(spots).map((indices) => {
    const members = indices.map((i) => spots[i]).filter((spot): spot is PylonSpot => spot !== undefined);
    const meshes = {} as Record<LiftDetail, THREE.Mesh>;
    for (const detail of DETAILS) {
      const builder = new PartBuilder();
      for (const spot of members) addPylon(builder, spot, spot.dir, terrain.heightAt(spot.x, spot.z), spot.cableY, dims, detail);
      const mesh = new THREE.Mesh(builder.build(), material);
      mesh.name = `pylons-${detail}`;
      mesh.visible = detail === 'near';
      if (detail !== 'near') mesh.userData.noShadow = true;
      meshes[detail] = mesh;
    }
    return { anchors: members.map((spot) => v(spot.x, spot.cableY, spot.z)), meshes, detail: 'near' };
  });
  // Sammelmeshes über den ganzen Lift für die mittlere und die ferne Stufe (nur sichtbar, wenn alle Abschnitte in dieser Stufe stehen).
  const lodAll: Partial<Record<LiftDetail, THREE.Mesh>> = {};
  if (sections.length > 1) {
    for (const detail of ['mid', 'far'] as const) {
      const builder = new PartBuilder();
      for (const spot of spots) addPylon(builder, spot, spot.dir, terrain.heightAt(spot.x, spot.z), spot.cableY, dims, detail);
      const mesh = new THREE.Mesh(builder.build(), material);
      mesh.name = `pylons-${detail}`;
      mesh.visible = false;
      mesh.userData.noShadow = true;
      lodAll[detail] = mesh;
    }
  }
  const collective = Object.values(lodAll);
  const objects = [...sections.flatMap((section) => DETAILS.map((detail) => section.meshes[detail])), ...collective];
  return {
    objects,
    update(view) {
      for (const section of sections) {
        let nearest = Infinity;
        if (view?.detail) for (const anchor of section.anchors) nearest = Math.min(nearest, anchor.distanceTo(view.cameraPosition));
        const detail = liftDetail(nearest, view?.detail);
        section.detail = detail;
      }
      // Steht kein Abschnitt in der nahen Stufe, zeigt ein Mesh alle Stützen des Lifts, auch bei gemischten Stufen: sobald ein Abschnitt
      // mittel ist, in der mittleren (die fernen Abschnitte bekommen dann etwas mehr Detail, wenige Dreiecke), sonst in der fernen.
      const noNear = sections.length > 0 && sections.every((section) => section.detail !== 'near');
      const all = noNear ? lodAll[sections.some((section) => section.detail === 'mid') ? 'mid' : 'far'] : undefined;
      for (const mesh of collective) mesh.visible = mesh === all;
      for (const section of sections) {
        for (const detail of DETAILS) section.meshes[detail].visible = !all && detail === section.detail;
      }
    },
    dispose() {
      for (const section of sections) for (const detail of DETAILS) section.meshes[detail].geometry.dispose();
      for (const mesh of collective) mesh.geometry.dispose();
    },
  };
}

/** Stationen, Seile und Stützen eines Lifts als feste Geometrie (noch nicht gebaut). */
function buildStaticParts(lift: Lift, terrain: Terrain, look: LiftLook, path: RidePath, pointDirs: readonly Vec2[], lines: CableLines): StaticParts {
  const parts = new PartBuilder();
  const stationGlass = new PartBuilder();
  const stations = liftStations(lift);
  stations.forEach((_, i) => {
    addLiftStation(lift, terrain, look, parts, stationGlass, i === 0 ? 'bottom' : i === stations.length - 1 ? 'top' : 'middle');
  });
  const cableData = createCableData();
  appendCable(lines.up, look.cableThickness, COLOR_CABLE, cableData);
  appendCable(lines.down, look.cableThickness, COLOR_CABLE, cableData);
  const pylons = addPylons(parts, terrain, look, path, pointDirs, LIFT_LINE_SPECS[lift.type].followsTerrain, lift.type);
  return { parts, stationGlass, pylons, cables: buildCableGeometry(cableData) };
}

/** Fahrzeuge eines Lifts: Instanzen samt Fortschreibung auf die Anzeigezeit. */
interface Carriers {
  /** Zur Gruppe hinzuzufügen (Reihenfolge: Fahrzeuge, dann Glas). */
  readonly objects: readonly THREE.Object3D[];
  update(displayTime: number, view?: VehicleView): void;
  dispose(): void;
}

function createCarriers(lift: Lift, path: RidePath, look: LiftLook, resources: LiftResources, pointDirs: readonly Vec2[], lines: CableLines, ropeLift: number): Carriers {
  const { up, down } = lines;
  // Kuppelbare Lifte fahren in Tal-, Mittel- und Bergstation langsam vor (carrier-motion.ts).
  const { length, layout } = liftCarrierSetup(lift, path);
  const { count } = layout;
  // Farbe je Fahrzeug (nicht je Platz in einer Stufe): beim Wechsel der Stufe behält ein Fahrzeug seine Farbe.
  const colors = new Float32Array(count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < count; i++) color.set(look.carrierColors[i % look.carrierColors.length] ?? 0xffffff).toArray(colors, i * 3);

  // Feste Begrenzungskugel um die ganze Fahrlinie (W1L-b): die Fahrzeuge wandern, bleiben aber am Seil; Rand = größtes
  // Fahrzeug mal der höchsten optischen Vergrößerung plus Wendekreis. So dürfen die Instanzen am Frustum-Culling teilnehmen.
  const carrierGeometry = resources.carrierGeometry[lift.type];
  if (!carrierGeometry.boundingSphere) carrierGeometry.computeBoundingSphere();
  const vehicleSphere = carrierGeometry.boundingSphere ?? new THREE.Sphere();
  const reach = (vehicleSphere.center.length() + vehicleSphere.radius) * VEHICLE_K_MAX + look.cableOffset + 1;
  const bounds = new THREE.Box3().setFromPoints([...up, ...down]).expandByScalar(reach).getBoundingSphere(new THREE.Sphere());

  /** Je Detailstufe ein InstancedMesh (fest) und ggf. eines fürs Glas; jedes mit Platz für alle Fahrzeuge. */
  interface Tier {
    readonly solid: THREE.InstancedMesh | null;
    readonly glass: THREE.InstancedMesh | null;
    used: number;
  }
  const objects: THREE.Object3D[] = [];
  const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, name: string, detail: LiftDetail): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    mesh.boundingSphere = bounds.clone();
    // Nur die nahe Stufe wirft Schatten (view.ts liest `noShadow`); Glas wirft nie Schatten.
    if (detail !== 'near' || material === resources.glassMaterial) mesh.userData.noShadow = true;
    objects.push(mesh);
    return mesh;
  };
  const makeTier = (detail: LiftDetail, solidGeometry: THREE.BufferGeometry | undefined, glassGeometry: THREE.BufferGeometry | undefined): Tier => {
    const solid = solidGeometry ? instanced(solidGeometry, resources.carrierMaterial, `carriers-${detail}`, detail) : null;
    if (solid) solid.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    const glass = solid && glassGeometry ? instanced(glassGeometry, resources.glassMaterial, `carrier-glass-${detail}`, detail) : null;
    if (glass) glass.renderOrder = 1;
    return { solid, glass, used: 0 };
  };
  const glassSource = resources.glassGeometry[lift.type];
  const tiers: Readonly<Record<LiftDetail, Tier>> = {
    near: makeTier('near', carrierGeometry, glassSource),
    // Mittlere Stufe ohne Glas: spart einen Zeichenaufruf je Lift, die Hauben sind ab `liftNearRange` kaum zu erkennen.
    mid: makeTier('mid', resources.carrierLodGeometry.mid[lift.type], undefined),
    far: makeTier('far', resources.carrierLodGeometry.far[lift.type], undefined),
  };
  const tierList = [tiers.near, tiers.mid, tiers.far];

  const axis = v(0, 1, 0);
  const quatUp = pointDirs.map((d) => new THREE.Quaternion().setFromAxisAngle(axis, Math.atan2(d.x, d.z)));
  const quatDown = pointDirs.map((d) => new THREE.Quaternion().setFromAxisAngle(axis, Math.atan2(d.x, d.z) + Math.PI));
  const position = new THREE.Vector3();
  const turnQuat = new THREE.Quaternion();
  const unit = new THREE.Vector3(1, 1, 1);
  const scale = new THREE.Vector3(1, 1, 1);
  // Nur hängende Fahrzeuge wachsen mit dem Abstand (um den Seilanker); der Schlepplift-Bügel reicht zu Gästen am Boden.
  const scalable = !LIFT_LINE_SPECS[lift.type].followsTerrain;
  const scaleFor = (view: VehicleView | undefined, distance: number): THREE.Vector3 => {
    if (!view || !scalable) return unit;
    const k = vehicleScale(distance, view);
    return scale.set(k, k, k);
  };
  /** Fahrzeug `i` mit der fertigen Matrix in die nächste freie Stelle seiner Stufe schreiben. */
  const place = (i: number, view: VehicleView | undefined, distance: number): void => {
    const tier = tiers[view ? liftDetail(distance, view.detail) : 'near'];
    if (!tier.solid) return;
    const slot = tier.used++;
    matrix.toArray(tier.solid.instanceMatrix.array, slot * 16);
    const target = tier.solid.instanceColor?.array;
    if (target) {
      target[slot * 3] = colors[i * 3] ?? 1;
      target[slot * 3 + 1] = colors[i * 3 + 1] ?? 1;
      target[slot * 3 + 2] = colors[i * 3 + 2] ?? 1;
    }
    if (tier.glass) matrix.toArray(tier.glass.instanceMatrix.array, slot * 16);
  };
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

  const update = (displayTime: number, view?: VehicleView): void => {
    for (const tier of tierList) tier.used = 0;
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
        const distance = view ? position.distanceTo(view.cameraPosition) : 0;
        matrix.compose(position, turnQuat, scaleFor(view, distance));
        place(i, view, distance);
        continue;
      }
      const { index, t } = locate(along);
      const line = goingUp ? up : down;
      const a = line[index];
      const b = line[index + 1] ?? a;
      if (!a || !b) continue;
      position.lerpVectors(a, b, t);
      const quat = (goingUp ? quatUp : quatDown)[index];
      const distance = view ? position.distanceTo(view.cameraPosition) : 0;
      if (quat) matrix.compose(position, quat, scaleFor(view, distance));
      place(i, view, distance);
    }
    for (const tier of tierList) {
      for (const mesh of [tier.solid, tier.glass]) {
        if (!mesh) continue;
        mesh.count = tier.used;
        mesh.visible = tier.used > 0;
        if (tier.used === 0) continue;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  };
  return {
    objects,
    update,
    dispose: () => {
      for (const tier of tierList) {
        tier.solid?.dispose();
        tier.glass?.dispose();
      }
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

  const { parts, stationGlass, pylons: pylonSpots, cables } = buildStaticParts(lift, terrain, look, path, pointDirs, lines);
  const staticGeometry = parts.build();
  group.add(new THREE.Mesh(staticGeometry, resources.staticMaterial));
  const cableMesh = createCableMesh(cables, resources.cableMaterial, resources.cableUniforms);
  // Seile und Stationsglas werfen keinen Schatten: dünn bzw. durchsichtig, spart Schattenwerfer je Lift.
  cableMesh.userData.noShadow = true;
  group.add(cableMesh);
  const stationGlassGeometry = stationGlass.build();
  const stationGlassMesh = new THREE.Mesh(stationGlassGeometry, resources.glassMaterial);
  stationGlassMesh.renderOrder = 1;
  stationGlassMesh.userData.noShadow = true;
  group.add(stationGlassMesh);

  // Stützen in Abschnitten mit Detailstufen (W1L-b), hinter Station, Seilen und Stationsglas.
  const pylons = createPylonSections(pylonSpots, terrain, look, resources.staticMaterial);
  for (const object of pylons.objects) group.add(object);

  const carriers = createCarriers(lift, path, look, resources, pointDirs, lines, ropeLift);
  for (const object of carriers.objects) group.add(object);
  carriers.update(0);

  return {
    group,
    update: (displayTime, view) => {
      pylons.update(view);
      carriers.update(displayTime, view);
    },
    dispose: () => {
      group.removeFromParent();
      staticGeometry.dispose();
      cables.dispose();
      stationGlassGeometry.dispose();
      pylons.dispose();
      carriers.dispose();
    },
  };
}
