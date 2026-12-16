// Kleinteile der Liftstationen im Nahbereich (plan-update-ipad.md): drei Zeichenaufrufe für alle Lifte zusammen.
// - Umlenkscheiben: ein InstancedMesh mit dem Speichenstern aller Tal- und Bergstationen, die Drehung rechnet die CPU je Bild aus der
//   Anzeigeuhr (Pause = Stillstand). Die feste Scheibe der Station bleibt unverändert, der Stern dreht sich darüber und darunter.
// - Liftwart hinter der Schalteröffnung der Talstation (bei Schleppliften im Häuschen) und alles, was Licht braucht: ein Sammelnetz mit
//   Lambert-Material (Figur), ein zweites unbeleuchtetes für die grünen Leuchten an den Drehkreuzen sowie Lampe und Bildschirm im Schalter.
// Sichtbar nur, wenn ein Anker (Station) im Umkreis der Kamera liegt (Reichweite `detail-limits.ts`); auf „niedrig“ gar nichts.
// Die Geometrie wird nur bei Änderung der Lifte oder des Geländes neu gebaut. Reine Darstellung aus dem Zustand, ohne Kollision (Kleinteile).
import * as THREE from 'three';
import { getSettings, onSettingsChange, qualityProfile, type Quality } from '../app/settings';
import { MIN_PLINTH, STATION_SPECS } from '../core/station-layout';
import { stationFrame, toWorld } from '../core/station-frame';
import type { Lift, Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { PartBuilder } from '../render/parts-render';
import { vec as v } from '../render/building-kit';
import { createSurfaceMaterial, createUnlitSurfaceMaterial } from '../render/surface-material';
import { anyAnchorWithin, detailRange } from './detail-limits';
import { GATE_LIGHT_RISE, GATE_LIGHT_SIZE, TECH_BAY_SILL, TECH_COUNTER_DEPTH, TECH_ROOM_FLOOR, gateLightSpots, operatorSpot, techBay, techRoomHeight, wheelAngle, wheelSpots } from './station-detail';

const GATE_GREEN = 0x39e06a;
const LAMP_WARM = 0xfff1b8;
const SCREEN_BLUE = 0x9cd2ff;
const SPOKE = 0xe8b923;
const SPOKE_MARK = 0xc43b32;
const SPOKE_BOLT = 0x4a4f56;
const SKIN = 0xe3b698;
const JACKET = 0xd9531e;
const TROUSERS = 0x2a3550;
const CAP = 0x1f3d7a;

/** Eine Umlenkscheibe in der Welt: Mitte (x, y, z), Radius und Seilgeschwindigkeit. */
interface WheelRecord {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly speed: number;
}

export interface StationDetailView {
  /** Gleicht mit dem Zustand ab; baut nur neu, wenn sich Lifte (Lage, Typ, Seilgeschwindigkeit) oder das Gelände geändert haben. */
  sync(lifts: readonly Lift[]): void;
  /** Je Bild: Anzeigezeit (Spielsekunden der Anzeigeuhr) und Kameraposition; stellt Sichtbarkeit und Drehwinkel ein. */
  update(displayTime: number, cameraX: number, cameraY: number, cameraZ: number): void;
  /** Für Tests und Messungen: sichtbare Netze und Zahl der gezeichneten Scheiben. */
  stats(): { solidVisible: boolean; glowVisible: boolean; wheels: number; wheelsTotal: number; anchors: number };
  dispose(): void;
}

/** Speichenstern der Umlenkscheibe im Einheitsradius (Skalierung je Instanz: Radius, 1, Radius), Mitte auf der Scheibe. */
function buildWheelGeometry(): THREE.BufferGeometry {
  const builder = new PartBuilder();
  // Höhe: reicht über beide Scheiben hinaus (Oberkante der Nabenplatte +0,19, Unterkante −0,125), damit nichts flimmert.
  const height = 0.42;
  const centerY = 0.045;
  for (let i = 0; i < 3; i++) builder.box(v(0, centerY, 0), v(1.76, height, 0.11), (i * Math.PI) / 3, SPOKE);
  // Markierung: ein roter Block an einem Speichenende (sonst sähe man die Drehung nicht), dunkle Bolzen an den übrigen Enden.
  builder.box(v(0.88, centerY, 0), v(0.16, height + 0.02, 0.2), 0, SPOKE_MARK);
  for (let i = 1; i < 3; i++) {
    const yaw = (i * Math.PI) / 3;
    for (const s of [-1, 1]) builder.box(v(s * 0.88 * Math.cos(yaw), centerY, -s * 0.88 * Math.sin(yaw)), v(0.12, height + 0.02, 0.12), 0, SPOKE_BOLT);
  }
  builder.box(v(-0.88, centerY, 0), v(0.12, height + 0.02, 0.12), 0, SPOKE_BOLT);
  return builder.build();
}

/** Liftwart (einfache Figur aus Kästen und Ellipsoiden, ≈ 250 Dreiecke) am Punkt `at` auf dem Boden, Blick in Richtung `forward` (waagerecht). */
function addOperator(solid: PartBuilder, at: THREE.Vector3, forward: Vec2): void {
  const yaw = Math.atan2(forward.x, forward.z);
  // Seitenrichtung (links, wenn man in Blickrichtung schaut): (forward.z, −forward.x) wie `at3`.
  const side = { x: forward.z, z: -forward.x };
  const p = (lateral: number, y: number, ahead: number): THREE.Vector3 => v(at.x + side.x * lateral + forward.x * ahead, at.y + y, at.z + side.z * lateral + forward.z * ahead);
  for (const s of [-1, 1]) solid.box(p(s * 0.1, 0.45, 0), v(0.17, 0.9, 0.2), yaw, TROUSERS);
  solid.box(p(0, 1.2, 0), v(0.46, 0.62, 0.28), yaw, JACKET);
  for (const s of [-1, 1]) {
    solid.tube(p(s * 0.27, 1.45, 0), p(s * 0.2, 1.08, 0.36), 0.055, 0.05, JACKET, 5);
    solid.box(p(s * 0.2, 1.05, 0.38), v(0.09, 0.09, 0.1), yaw, SKIN);
  }
  solid.ellipsoid(p(0, 1.68, 0.02), v(0.1, 0.12, 0.11), SKIN, yaw, 8);
  solid.ellipsoid(p(0, 1.77, 0), v(0.115, 0.09, 0.12), CAP, yaw, 8);
}

export function createStationDetailView(parent: THREE.Object3D, terrain: Terrain): StationDetailView {
  const group = new THREE.Group();
  group.name = 'lift-detail';
  parent.add(group);

  let quality: Quality = getSettings().quality;
  let range = detailRange(quality, qualityProfile(quality).buildingNearRange);
  const offSettings = onSettingsChange((settings) => {
    quality = settings.quality;
    range = detailRange(quality, qualityProfile(quality).buildingNearRange);
  });

  const solidMaterial = createSurfaceMaterial({ vertexColors: true });
  const glowMaterial = createUnlitSurfaceMaterial({ vertexColors: true });
  const solidMesh = new THREE.Mesh(new THREE.BufferGeometry(), solidMaterial);
  solidMesh.name = 'lift-detail-solid';
  const glowMesh = new THREE.Mesh(new THREE.BufferGeometry(), glowMaterial);
  glowMesh.name = 'lift-detail-glow';
  for (const mesh of [solidMesh, glowMesh]) {
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.noShadow = true;
    mesh.visible = false;
    group.add(mesh);
  }

  const wheelGeometry = buildWheelGeometry();
  let wheels: THREE.InstancedMesh | null = null;
  let records: WheelRecord[] = [];
  /** Ankerpunkte (x, z, flach) der Stationen für die Sichtbarkeit. */
  let anchors: number[] = [];
  let hasSolid = false;
  let hasGlow = false;
  let signature = '';
  const matrix = new THREE.Matrix4();

  const clearGeometry = (): void => {
    solidMesh.geometry.dispose();
    glowMesh.geometry.dispose();
    solidMesh.geometry = new THREE.BufferGeometry();
    glowMesh.geometry = new THREE.BufferGeometry();
    if (wheels) {
      group.remove(wheels);
      wheels.dispose();
      wheels = null;
    }
  };

  const rebuild = (lifts: readonly Lift[]): void => {
    clearGeometry();
    const solid = new PartBuilder();
    const glow = new PartBuilder();
    let solidParts = 0;
    let glowParts = 0;
    records = [];
    anchors = [];
    for (const lift of lifts) {
      const spec = STATION_SPECS[lift.type];
      for (const spot of wheelSpots(lift)) {
        const y = terrain.heightAt(spot.center.x, spot.center.z) + spot.riseAboveGround;
        records.push({ x: spot.center.x, y, z: spot.center.z, radius: spot.radius, speed: lift.speed });
        anchors.push(spot.center.x, spot.center.z);
      }
      // Leuchten an den Drehkreuzen der Tal- und Mittelstation (die Zone hat nur Seilbahnen).
      for (const which of lift.middle ? (['bottom', 'middle'] as const) : (['bottom'] as const)) {
        const frame = stationFrame(lift, which);
        const ground = terrain.heightAt(frame.center.x, frame.center.z);
        const deck = ground + Math.max(spec.deck, MIN_PLINTH);
        const yaw = Math.atan2(frame.dir.x, frame.dir.z);
        for (const spot of gateLightSpots(lift.type, which)) {
          const at = toWorld(frame, spot.side, spot.along);
          glow.box(v(at.x, deck + GATE_LIGHT_RISE, at.z), v(GATE_LIGHT_SIZE, 0.1, GATE_LIGHT_SIZE), yaw, GATE_GREEN);
          glowParts++;
        }
        if (which === 'middle') anchors.push(frame.center.x, frame.center.z);
      }
      // Liftwart an der Talstation.
      const bottomFrame = stationFrame(lift, 'bottom');
      const spot = operatorSpot(lift.type);
      const position = toWorld(bottomFrame, spot.side, spot.along);
      const bay = techBay(lift.type);
      if (spot.place === 'bay' && bay) {
        const ground = terrain.heightAt(bottomFrame.center.x, bottomFrame.center.z);
        addOperator(solid, v(position.x, ground + TECH_ROOM_FLOOR, position.z), bottomFrame.right);
        solidParts++;
        // Lampe unter der Decke des Raums und Bildschirm auf dem Tresen (leuchten, auch tagsüber).
        const rise = Math.max(spec.deck, MIN_PLINTH);
        const yaw = Math.atan2(bottomFrame.dir.x, bottomFrame.dir.z);
        const lamp = toWorld(bottomFrame, bay.roomSide, bay.alongMid);
        glow.box(v(lamp.x, ground + techRoomHeight(rise) - 0.08, lamp.z), v(0.5, 0.05, 0.25), yaw, LAMP_WARM);
        const screen = toWorld(bottomFrame, bay.outerSide - 0.15 - TECH_COUNTER_DEPTH / 2, bay.alongMid + 0.25);
        glow.box(v(screen.x, ground + TECH_ROOM_FLOOR + TECH_BAY_SILL + 0.17, screen.z), v(0.32, 0.22, 0.04), yaw, SCREEN_BLUE);
        glowParts += 2;
      } else if (spot.place === 'house') {
        const ground = terrain.heightAt(position.x, position.z);
        addOperator(solid, v(position.x, ground + MIN_PLINTH, position.z), bottomFrame.right);
        solidParts++;
      }
      anchors.push(bottomFrame.center.x, bottomFrame.center.z);
    }
    hasSolid = solidParts > 0;
    hasGlow = glowParts > 0;
    if (hasSolid) solidMesh.geometry = solid.build();
    if (hasGlow) glowMesh.geometry = glow.build();
    for (const mesh of [solidMesh, glowMesh]) mesh.geometry.computeBoundingSphere();
    if (records.length > 0) {
      wheels = new THREE.InstancedMesh(wheelGeometry, solidMaterial, records.length);
      wheels.name = 'lift-wheels';
      wheels.frustumCulled = false;
      wheels.castShadow = false;
      wheels.receiveShadow = false;
      wheels.userData.noShadow = true;
      wheels.count = 0;
      wheels.visible = false;
      group.add(wheels);
    }
  };

  const signatureOf = (lifts: readonly Lift[]): string =>
    `${terrain.revision}|${lifts.map((l) => `${l.id}:${l.type}:${l.speed}:${l.bottom.x},${l.bottom.z}:${l.top.x},${l.top.z}:${l.middle ? `${l.middle.x},${l.middle.z}` : '-'}`).join(';')}`;

  return {
    sync(lifts) {
      const sig = signatureOf(lifts);
      if (sig === signature) return;
      signature = sig;
      rebuild(lifts);
    },
    update(displayTime, cameraX, cameraY, cameraZ) {
      const height = Math.max(0, cameraY - terrain.heightAt(cameraX, cameraZ));
      const near = range > 0 && anyAnchorWithin(anchors, cameraX, cameraZ, height, range);
      solidMesh.visible = near && hasSolid;
      glowMesh.visible = near && hasGlow;
      if (!wheels) return;
      if (!near) {
        wheels.visible = false;
        wheels.count = 0;
        return;
      }
      const r2 = range * range - height * height;
      const array = wheels.instanceMatrix.array as Float32Array;
      let used = 0;
      for (const wheel of records) {
        const dx = wheel.x - cameraX;
        const dz = wheel.z - cameraZ;
        if (dx * dx + dz * dz > r2) continue;
        const angle = wheelAngle(displayTime, wheel.speed, wheel.radius);
        const c = Math.cos(angle) * wheel.radius;
        const s = Math.sin(angle) * wheel.radius;
        // Drehung um +y (x' = x·cos + z·sin, z' = −x·sin + z·cos), Skalierung (r, 1, r), Verschiebung zur Mitte der Scheibe.
        matrix.set(c, 0, s, wheel.x, 0, 1, 0, wheel.y, -s, 0, c, wheel.z, 0, 0, 0, 1);
        matrix.toArray(array, used * 16);
        used++;
      }
      wheels.count = used;
      wheels.visible = used > 0;
      if (used > 0) wheels.instanceMatrix.needsUpdate = true;
    },
    stats() {
      return { solidVisible: solidMesh.visible, glowVisible: glowMesh.visible, wheels: wheels?.visible ? wheels.count : 0, wheelsTotal: records.length, anchors: anchors.length / 2 };
    },
    dispose() {
      offSettings();
      clearGeometry();
      wheelGeometry.dispose();
      solidMaterial.dispose();
      glowMaterial.dispose();
      group.removeFromParent();
    },
  };
}
