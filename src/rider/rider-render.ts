// Fahrerfigur des Fahrmodus (Zeichendatei, Paket F2, neu in W4a/W4b): ein Skifahrer in der dritten Person, ~1,8 m groß.
// Ursprung an den Füßen (Ski-Unterseite), Blick und Fahrtrichtung in +z (lokal +x ist links).
// Modell (G-F, `rider-figure-render.ts`): Figur mit Helm, Brille, Jacke (Reißverschluss, Passe, Kragen), Hose, Handschuhen, Schuhen,
// Stöcken und taillierten Ski; je Stufe ein `SkinnedMesh` mit starren Gewichten auf einem gemeinsamen Skelett (nah ≤ 4.400, mittel
// ≤ 800 Dreiecke, je ein Zeichenaufruf, Wechsel über `THREE.LOD`). Je Bild bewegen sich nur die 15 Knochen, keine Geometrie wird
// neu gebaut. Bewegung im Schwung (`pose.ts`: Hoch-Tief, Kopf in die Kurve, Innenski vor, Knie nach innen, Stockeinsatz mit Ausholen).
// Pose: Zielwerte und Glättung in `pose.ts`; die Wurzel folgt Richtung und Längsneigung des Hangs, bleibt quer aber waagerecht
// (der Fahrer steht im Schwerefeld). Jeder Ski liegt für sich auf der gezeichneten Fläche (`rider-ik.ts`: Proben an seinen Enden und
// Kanten, Aufkanten um die Kante im Schnee), die Hüfte setzt sich darüber und kippt zur Kurveninnenseite, die Beine reichen per
// Zwei-Glieder-IK zu den Knöcheln (Mangel A6: vorher rollte die Figur um die Mitte und der tiefere Ski sank bis 15 cm ein).
// Ein mattes Material aus `render/surface-material.ts` (mit dem Atmosphäre-Baustein), Details in Eckpunktfarben. Reine Darstellung.
import * as THREE from 'three';
import { smoothToward } from '../app/display-clock';
import { clamp, clamp01, smoothstep } from '../core/math';
import { createSurfaceMaterial } from '../render/surface-material';
import { riderSpeed, type RiderState } from './physics';
import {
  approach,
  BRAKE_SIDE_TAU,
  BRAKE_STEER_EDGE,
  BRAKE_TURN_FROM,
  BRAKE_TURN_FULL,
  BRAKE_TURN_TAU,
  createLeanAngles,
  createPlantState,
  createPose,
  createTurnMotion,
  leanAngles,
  plantMotion,
  plantProgress,
  poseTargets,
  smoothPose,
  turnMotion,
  updatePlant,
  type PlantMotion,
  type PoseTargets,
} from './pose';
import {
  ANKLE_HEIGHT,
  FOREARM,
  HEAD_Y,
  HIP_X,
  RIDER_FIGURE_SCALE,
  SEATED_HIP_HEIGHT,
  SHIN,
  SHOULDER_X,
  SHOULDER_Y,
  SKI_X,
  THIGH,
  UPPER_ARM,
} from './rider-dims';
import { BONE, BONE_COUNT, buildMidGeometry, buildNearGeometry, paintJacket, triangleCount } from './rider-figure-render';
import { ankleOf, createSkiFrame, hipReachLimit, placeSkiFlat, placeSkiOnGround, solveLeg, type SkiFrame } from './rider-ik';
import type { HeightSampler, Vec3 } from './surface';

export { RIDER_FIGURE_SCALE, SEATED_HIP_HEIGHT, SKI_THICKNESS } from './rider-dims';

/** Ab diesem Kameraabstand (m) zeichnet die mittlere Stufe (die Verfolgerkamera bleibt unter ~16 m). */
export const RIDER_MID_DISTANCE = 30;

/** Zeitkonstanten der Glättung (s). */
const NORMAL_TAU = 0.08;
const EDGE_TAU = 0.06;

/** Größter Beugewinkel des Oberschenkels (rad, nach vorn) bei crouch = 0 und 1. */
const THIGH_FLEX_STAND = 0.25;
const THIGH_FLEX_TUCK = 1.0;
/**
 * Parallele Bremse (Schleuderbremse, „Hockey-Stop“): beide Ski drehen gemeinsam um die Hochachse quer zur Fahrt (rad, ~75°). Das Becken
 * dreht halb so weit mit, der Oberkörper dreht um `BRAKE_TORSO_COUNTER` des Beckenwinkels dagegen und schaut weiter bergab, der Kopf
 * hält den Blick in Fahrtrichtung. Die Ski stehen dabei hintereinander (Bindungen quer zu den Ski um `BRAKE_STANCE` weiter auseinander)
 * und sind zur Fahrtrichtung hin aufgekantet (`BRAKE_EDGE`, rad); das Gewicht rutscht um `BRAKE_HIP_BACK` (m) zurück.
 */
const WEDGE_ANGLE = 1.3;
const WEDGE_SPREAD = 0;
export const BRAKE_PELVIS_SHARE = 0.5;
export const BRAKE_TORSO_COUNTER = 0.9;
const BRAKE_EDGE = 0.45;
const BRAKE_STANCE = 0.03;
const BRAKE_HIP_BACK = 0.06;
/** Beinlänge, mit der die IK höchstens rechnet (knapp unter gestreckt, damit das Knie nie durchschlägt). */
const LEG_REACH = (THIGH + SHIN) * 0.985;
/** Kürzeste Körperachse Knöchel → Hüfte (m). */
const MIN_HIP_LENGTH = 0.2;
/** Körperachse beim Sturz (m, liegt dann mit `FALL_ROLL` seitlich). */
const FALL_HIP_LENGTH = 0.4;
/** Hüfte in der Hocke etwas nach hinten (m je crouch). */
const HIP_BACK = 0.05;

/** Hüfthöhe über der Skiunterseite bei Kniebeugung `crouch` (0..1) im Stehen. */
export function hipHeight(crouch: number): number {
  const flex = THIGH_FLEX_STAND + (THIGH_FLEX_TUCK - THIGH_FLEX_STAND) * clamp01(crouch);
  return THIGH * Math.cos(flex) + SHIN * Math.cos(flex) + ANKLE_HEIGHT;
}

/**
 * Stockschieben (Doppelstockschub), Zyklus nach `pushPhase` p (0..1): bei p = 0 sind die Arme hinten (Ende des Schubs), dann
 * schwingen sie nach vorn (Rückführung, Stockspitzen angehoben), bei p = 0,5 setzen die Hände die Stöcke vorn in den Schnee, dann
 * drücken die Arme nach hinten-unten, der Oberkörper klappt dabei nach vorn (Stockspitzen bleiben im Schnee, bis die Arme hinten sind).
 * Winkel wie in `JointAngles`: Arm vorwärts positiv, Stock von der Senkrechten nach hinten positiv.
 */
const PUSH_ARM_MID = 0.3;
const PUSH_ARM_SWING = 0.6;
const PUSH_ELBOW_MID = 0.35;
const PUSH_ELBOW_SWING = 0.1;
const PUSH_POLE_PLANT = 0.5;
const PUSH_POLE_BACK = 0.25;
/** Stockspitzen in der Rückführung zusätzlich nach hinten kippen, damit sie über dem Schnee bleiben. */
const PUSH_POLE_LIFT = 0.2;
/** Zusätzliche Vorlage des Oberkörpers am Ende des Schubs (rad). */
const PUSH_CRUNCH = 0.15;

interface Stroke {
  upper: number;
  elbow: number;
  pole: number;
  crunch: number;
}

function strokeInto(out: Stroke, phase: number): Stroke {
  const u = 2 * Math.PI * (((phase % 1) + 1) % 1);
  // reach: 1 = Arme vorn (Stöcke gesetzt), −1 = Arme hinten. Wächst bei u ∈ (0, π) (Rückführung), fällt danach (Schub).
  const reach = -Math.cos(u);
  const recovery = Math.max(0, Math.sin(u));
  out.upper = PUSH_ARM_MID + PUSH_ARM_SWING * reach;
  out.elbow = PUSH_ELBOW_MID - PUSH_ELBOW_SWING * reach;
  out.pole = PUSH_POLE_PLANT + PUSH_POLE_BACK * (1 - reach) + PUSH_POLE_LIFT * recovery;
  out.crunch = PUSH_CRUNCH * (1 - reach) * 0.5;
  return out;
}

/** Arm-, Ellbogen-, Stock- und Rumpfwerte des Schiebezyklus bei Takt `phase` (rein, testbar). */
export function pushStroke(phase: number): { upper: number; elbow: number; pole: number; crunch: number } {
  return strokeInto({ upper: 0, elbow: 0, pole: 0, crunch: 0 }, phase);
}

/**
 * Oberarm vor (rad, im Raum) und Ellbogenbeugung in Stand und Fahrt (Vorbild 2026-12-15: Arme locker seitlich, Hände etwa auf
 * Hüfthöhe neben und leicht vor dem Körper; vorher 0,45/1,0 mit den Händen weit vorn und Stöcken quer vor den Beinen).
 */
const ARM_FORWARD = 0.22;
const ELBOW_BEND = 0.6;
/** Arme seitlich vom Körper weg (rad) in Stand und Fahrt (an der weiten Jacke vorbei) bzw. in der Hocke (Hände zusammen vor dem Gesicht). */
const ARM_ABDUCT = 0.27;
const ARM_ABDUCT_TUCK = 0.06;
/** Neigung der Stöcke gegen die Senkrechte nach hinten (rad) in Stand/Fahrt und zusätzlich in der Hocke (unter den Armen). */
const POLE_BACK = 0.95;
const POLE_BACK_TUCK = 0.4;
/**
 * Stöcke an der Hand um die Längsachse des Unterarms gedreht (rad, positiv = Spitze nach außen): zusammen mit dem Abspreizen der Arme
 * zeigen die Spitzen schräg nach hinten außen neben die Ski, nie vor den Körper. In Hocke, Sitzen und Schieben weniger.
 */
export const POLE_SPLAY = 0.1;
/** Beim Stockeinsatz dreht die Hand den Stock so weit nach innen (rad), damit die Spitze nahe dem Abdruck (`pole-marks.ts`) einsticht. */
const PLANT_SPLAY_IN = 0.35;

/** Gelenkwinkel (rad) einer Pose; `abs` = absolute Neigung, damit Stöcke unabhängig von den Armen schräg nach hinten zeigen. */
export interface JointAngles {
  /** Oberschenkel um die Querachse (negativ = Knie vor) und Unterschenkel relativ dazu (Sitzen: Vorwärtsrechnung der Beine). */
  thigh: number;
  shin: number;
  hipHeight: number;
  /** Oberkörper nach vorn (positiv). */
  torsoLean: number;
  /** Kopf gegen den Oberkörper (hebt den Blick bei vorgelehntem Rumpf). */
  headTilt: number;
  /** Oberarm relativ zum Rumpf (der Rumpf-Lehnwinkel ist schon abgezogen, die Arme zeigen im Raum nach vorn), Unterarm relativ zum Oberarm (beide negativ = nach vorn) und Stock relativ zum Unterarm. */
  upperArm: number;
  forearm: number;
  pole: number;
  /** Stock nach außen gedreht (rad, Betrag; die Seite setzt `applyPose`). */
  poleSplay: number;
  /** Parallelbremse bei vollem Tempo, Drehseite rechts: gemeinsame Drehung beider Ski um die Hochachse (negativ = Spitzen nach rechts); die Figur skaliert mit Seite und Tempo. */
  wedge: number;
  /** Parallelbremse: Bindungen rücken je Seite um so viel nach außen (m); die Beine kippen um `splay` (rad) nach außen. */
  spread: number;
  splay: number;
}

function createJointAngles(): JointAngles {
  return { thigh: 0, shin: 0, hipHeight: 0, torsoLean: 0, headTilt: 0, upperArm: 0, forearm: 0, pole: 0, poleSplay: 0, wedge: 0, spread: 0, splay: 0 };
}

const strokeScratch: Stroke = { upper: 0, elbow: 0, pole: 0, crunch: 0 };

/** Gelenkwinkel zu geglätteten Zielwerten (rein, testbar); schreibt in `out`. */
export function jointAngles(pose: Readonly<PoseTargets>, pushPhase = 0, out: JointAngles = createJointAngles()): JointAngles {
  const sit = clamp01(pose.sit);
  const push = clamp01(pose.push) * (1 - sit);
  const stroke = strokeInto(strokeScratch, pushPhase);
  const flex = THIGH_FLEX_STAND + (THIGH_FLEX_TUCK - THIGH_FLEX_STAND) * clamp01(pose.crouch);
  const standingHip = hipHeight(pose.crouch);
  const tuckness = clamp01(pose.lean / 1.1);
  // Arme: locker seitlich, Hände auf Hüfthöhe (Stand und Fahrt), bis eng nach vorn (Hocke); Stöcke zeigen schräg nach hinten außen.
  const upperStand = ARM_FORWARD + (1 - ARM_FORWARD) * tuckness;
  const elbowStand = ELBOW_BEND - (ELBOW_BEND - 0.55) * tuckness;
  const poleAbsolute = POLE_BACK + POLE_BACK_TUCK * tuckness;
  const upperBase = upperStand + (0.7 - upperStand) * sit;
  const elbowBase = elbowStand + (0.7 - elbowStand) * sit;
  const poleBase = poleAbsolute + (0.3 - poleAbsolute) * sit;
  // Stockschieben überblendet die Armhaltung mit dem Schiebezyklus.
  const upper = upperBase + (stroke.upper - upperBase) * push;
  const elbow = elbowBase + (stroke.elbow - elbowBase) * push;
  const poleAbs = poleBase + (stroke.pole - poleBase) * push;
  const torsoLean = pose.lean * (1 - sit) + 0.05 * sit + stroke.crunch * push;
  const hip = standingHip + (SEATED_HIP_HEIGHT - standingHip) * sit;
  const spread = WEDGE_SPREAD * clamp01(pose.brake) * (1 - sit);
  out.thigh = -flex + (-1.5 + flex) * sit;
  out.shin = 2 * flex + (1.5 - 2 * flex) * sit;
  out.hipHeight = hip;
  out.torsoLean = torsoLean;
  out.headTilt = -0.8 * torsoLean;
  out.upperArm = -upper - torsoLean;
  out.forearm = -elbow;
  out.pole = poleAbs + upper + elbow;
  out.poleSplay = POLE_SPLAY * (1 - tuckness) * (1 - sit) * (1 - 0.5 * push);
  out.wedge = -WEDGE_ANGLE * clamp01(pose.brake);
  out.spread = spread;
  out.splay = Math.atan2(spread, Math.max(0.2, hip - ANKLE_HEIGHT));
  return out;
}

/** Dreiecke der Figur je Stufe (nah: Fahrmodus, mittel: weit weg). */
export function riderTriangleCount(level: 'near' | 'mid' = 'near'): number {
  const built = level === 'near' ? buildNearGeometry() : buildMidGeometry();
  const count = triangleCount(built.geometry);
  built.geometry.dispose();
  return count;
}

export interface RiderFigure {
  /** Wurzel in der Szene; nur im Fahrmodus sichtbar machen. */
  readonly group: THREE.Group;
  /** Ski-Knochen (links, rechts): Ursprung auf der Lauffläche unter der Bindung, Achsen links/oben/vorn (für Tests und Messlauf). */
  readonly skis: readonly [THREE.Object3D, THREE.Object3D];
  /** Knochen für Tests: Becken, Rumpf, Oberschenkel und Unterschenkel (links, rechts). */
  readonly bones: {
    readonly pelvis: THREE.Object3D;
    readonly torso: THREE.Object3D;
    /** Kopf (Halsansatz, lokal +y nach oben, +z nach vorn): Ich-Sicht hängt die Kamera daran. */
    readonly head: THREE.Object3D;
    readonly thighs: readonly [THREE.Object3D, THREE.Object3D];
    readonly shins: readonly [THREE.Object3D, THREE.Object3D];
  };
  /** Jacke umfärben (0xRRGGBB). */
  setJacketColor(hex: number): void;
  /** Sturz (true) bzw. Aufstehen (false) als Pose-Eingabe; das Auslösen kommt aus der Fahrphysik (Welle 5). */
  setFallen(fallen: boolean): void;
  /**
   * Figur auf den Fahrerzustand setzen: Position, Richtung der Ski, Neigung am Hang (`normal` = Flächennormale), Kurvenlage und
   * Pose, alles über `dt` Sekunden geglättet. `seated` = sitzende Pose. `ground` = Höhe der gezeichneten Fläche: nur beim
   * freien Fahren am Boden mitgeben; dann liegt jeder Ski für sich auf der Fläche (ohne: Ski flach in der Ebene der Füße).
   */
  update(state: RiderState, normal: Vec3, dt: number, seated?: boolean, ground?: HeightSampler | null): void;
  /** Takt des Stockschubs (0..1), mit dem die Figur gerade zeichnet; hält beim Auslaufen den letzten Wert (für Tests). */
  readonly pushPhase: number;
  /** Setzt die geglätteten Werte hart auf den Zustand (beim Einstieg, damit nichts einschwingt). */
  snap(state: RiderState, normal: Vec3, seated?: boolean, ground?: HeightSampler | null): void;
  /** Aktuelle, geglättete Pose (für Tests). */
  readonly pose: Readonly<PoseTargets>;
  dispose(): void;
}

function makeSkinned(geometry: THREE.BufferGeometry, material: THREE.Material, skeleton: THREE.Skeleton, name: string): THREE.SkinnedMesh {
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.bind(skeleton, new THREE.Matrix4());
  // Großzügige Hülle um die ganze Figur (auch liegend): die Hülle der Ruhepose passt nicht zu jeder Pose.
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0.1), 2.2);
  return mesh;
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Tiefenversatz der Figur zur Kamera, als Faktor wie `polygonOffsetFactor`: stärker als jede Pistenebene (`PISTE_OFFSET_BASE` + 7 = 9)
 * und die Spuren (10). Die Piste liegt 1 cm über dem Boden und wird mit Versatz gezeichnet; ohne diesen Zusatz deckte sie den flachen
 * Mittelteil der Ski zu (in der Ich-Sicht sah man nur die hochgebogenen Spitzen, 2.5.47).
 *
 * Inzwischen nicht mehr als `polygonOffset` des Materials: der verschiebt jedes Dreieck nach seiner eigenen Tiefen-Steigung, flach
 * gesehene innere Teile (Becken unter der Jacke, Kragen im Rumpf, Gelenkkugeln) sprangen so vor die Außenhaut und zeichneten dunkle
 * Zacken an Saum, Rücken und Ärmeln. Jetzt rückt der Vertex-Shader die Figur entlang der Sehstrahlen um `riderDepthPull` Meter zur
 * Kamera (das Bild bleibt gleich); die Weite entspricht dem alten Versatz der Ski: Faktor × Tiefenänderung je Bildpunkt einer Fläche
 * mit der Bodennormale am Fahrer. Nach oben nimmt der Versatz sanft ab (`RIDER_PULL_TOP`, höchstens auf `RIDER_PULL_TOP_SHARE`; der
 * Oberkörper steht weit über der Piste und braucht ihn nicht, so scheint die Figur nicht durch Bäume oder Stangen vor ihr): so flach,
 * dass die Reihenfolge innerhalb der Figur erhalten bleibt (Abnahme je Meter Höhe höchstens 0,75 × Versatz / `uRiderPullTop`).
 */
export const RIDER_DEPTH_OFFSET = 12;
/** Kleinster Versatz (m) und kleinster Sinus des Blickwinkels zur Fläche (begrenzt den Versatz bei streifendem Blick). */
const RIDER_PULL_MIN = 0.005;
const RIDER_PULL_MIN_SINE = 0.05;
/** Höhe (Entwurfsmaß, mindestens; bei großem Versatz der Versatz selbst), über die der Versatz auf `RIDER_PULL_TOP_SHARE` abnimmt. */
const RIDER_PULL_TOP = 1.1;
const RIDER_PULL_TOP_SHARE = 0.25;

/**
 * Versatz (m) der Figur zur Kamera: `RIDER_DEPTH_OFFSET` × Tiefenänderung je Bildpunkt (Höhe `viewportHeight`) einer Fläche mit der
 * Normale `normal` am Punkt `target`, gesehen von der Kamera an `eye` mit der Projektion `projectionYY` (= 1/tan(fov/2), Element [5]).
 * Höchstens die halbe Entfernung (rein, testbar).
 */
export function riderDepthPull(eye: Vec3, target: Vec3, normal: Vec3, projectionYY: number, viewportHeight: number): number {
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const dz = target.z - eye.z;
  const distance = Math.hypot(dx, dy, dz);
  if (!(distance > 1e-6) || !(projectionYY > 0) || !(viewportHeight > 0)) return RIDER_PULL_MIN;
  const nLength = Math.hypot(normal.x, normal.y, normal.z) || 1;
  const sine = Math.max(RIDER_PULL_MIN_SINE, Math.abs(dx * normal.x + dy * normal.y + dz * normal.z) / (distance * nLength));
  const cotangent = Math.sqrt(Math.max(0, 1 - sine * sine)) / sine;
  const perPixel = (2 * distance) / (projectionYY * viewportHeight);
  return Math.min(0.5 * distance, RIDER_PULL_MIN + RIDER_DEPTH_OFFSET * perPixel * cotangent);
}

/** Material der Figur: mattes Lambert mit Eckpunktfarben und Dunst; der Vertex-Shader rückt die Figur um `pull` Meter zur Kamera. */
function createRiderMaterial(pull: { value: number }, pullTop: { value: number }): THREE.MeshLambertMaterial {
  const material = createSurfaceMaterial({ vertexColors: true });
  const atmosphere = material.onBeforeCompile;
  const atmosphereKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    atmosphere.call(material, shader, renderer);
    shader.uniforms.uRiderPull = pull;
    shader.uniforms.uRiderPullTop = pullTop;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uRiderPull;\nuniform float uRiderPullTop;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
float riderRay = length( mvPosition.xyz );
float riderPull = uRiderPull * clamp( 1.0 - transformed.y / uRiderPullTop, ${RIDER_PULL_TOP_SHARE.toFixed(2)}, 1.0 );
gl_Position = projectionMatrix * vec4( mvPosition.xyz * ( ( riderRay - min( riderPull, 0.5 * riderRay ) ) / max( riderRay, 1e-6 ) ), 1.0 );`,
      );
  };
  material.customProgramCacheKey = () => `${atmosphereKey}|rider-pull`;
  return material;
}

/** Baut die Figur; `jacketHex` ist die Jackenfarbe. Der Aufrufer fügt `group` der Szene hinzu und ruft am Ende `dispose`. */
export function createRiderFigure(jacketHex: number): RiderFigure {
  const near = buildNearGeometry();
  const mid = buildMidGeometry();
  paintJacket(near, jacketHex);
  paintJacket(mid, jacketHex);
  const pull = { value: RIDER_PULL_MIN };
  const pullTop = { value: RIDER_PULL_TOP };
  const material = createRiderMaterial(pull, pullTop);

  const group = new THREE.Group();
  group.name = 'rider';
  group.scale.setScalar(RIDER_FIGURE_SCALE);

  // Skelett: Oberkörper als Kette, Beine und Ski flach unter der Wurzel (sie werden aus der IK im Raum der Figur gesetzt).
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < BONE_COUNT; i++) bones.push(new THREE.Bone());
  const bone = (index: number): THREE.Bone => bones[index]!;
  const pelvis = bone(BONE.pelvis);
  const torso = bone(BONE.torso);
  const head = bone(BONE.head);
  group.add(pelvis);
  pelvis.add(torso);
  torso.add(head);
  head.position.set(0, HEAD_Y, 0.02);
  interface Side {
    sign: number;
    shoulder: THREE.Bone;
    elbow: THREE.Bone;
    hand: THREE.Bone;
    thigh: THREE.Bone;
    shin: THREE.Bone;
    ski: THREE.Bone;
    stand: SkiFrame;
    seat: SkiFrame;
    frame: SkiFrame;
    ankle: Vec3;
    hip: Vec3;
    knee: Vec3;
    offset: Vec3;
    hint: Vec3;
  }
  const sides: Side[] = [];
  for (const sign of [1, -1]) {
    const L = sign === 1;
    const shoulder = bone(L ? BONE.upperArmL : BONE.upperArmR);
    const elbow = bone(L ? BONE.forearmL : BONE.forearmR);
    const hand = bone(L ? BONE.handL : BONE.handR);
    torso.add(shoulder);
    shoulder.add(elbow);
    elbow.add(hand);
    shoulder.position.set(sign * SHOULDER_X, SHOULDER_Y, 0);
    elbow.position.set(0, -UPPER_ARM, 0);
    hand.position.set(0, -FOREARM, 0);
    const thigh = bone(L ? BONE.thighL : BONE.thighR);
    const shin = bone(L ? BONE.shinL : BONE.shinR);
    const ski = bone(L ? BONE.skiL : BONE.skiR);
    group.add(thigh, shin, ski);
    sides.push({
      sign,
      shoulder,
      elbow,
      hand,
      thigh,
      shin,
      ski,
      stand: createSkiFrame(),
      seat: createSkiFrame(),
      frame: createSkiFrame(),
      ankle: { x: 0, y: 0, z: 0 },
      hip: { x: 0, y: 0, z: 0 },
      knee: { x: 0, y: 0, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
      hint: { x: 0, y: 0, z: 1 },
    });
  }
  const identities = bones.map(() => new THREE.Matrix4());
  const skeleton = new THREE.Skeleton(bones, identities);
  const nearMesh = makeSkinned(near.geometry, material, skeleton, 'rider-near');
  const midMesh = makeSkinned(mid.geometry, material, skeleton, 'rider-mid');
  const lod = new THREE.LOD();
  lod.addLevel(nearMesh, 0);
  lod.addLevel(midMesh, RIDER_MID_DISTANCE, 0.1);
  midMesh.visible = false;
  group.add(lod);

  // Geglättete Werte und Gedächtnis.
  const pose = createPose();
  const target = createPose();
  const plant = createPlantState();
  const angles = createJointAngles();
  const lean = createLeanAngles();
  const motion = createTurnMotion();
  const plantArm: PlantMotion = { shoulder: 0, elbow: 0, wrist: 0, abduct: 0 };
  // Pose mit der Schwungbewegung (Hoch-Tief) für die Gelenkwinkel; die geglättete Grundpose bleibt unberührt.
  const moved = createPose();
  let fallen = false;
  // Takt der Schiebebewegung: die Physik setzt `pushPhase` außerhalb des Schiebens auf 0, die Figur behält beim Ausblenden der
  // Schiebepose den letzten Takt, damit die Arme nicht zurückspringen.
  let pushPhase = 0;
  let edge = 0;
  let speed = 0;
  // Bremsseite: +1 = Ski drehen mit den Spitzen nach rechts, −1 links. `brakeDir` ist die gewählte Seite (Lenkung > letzte Kurve > rechts),
  // `brakeSide` ihre weich überblendete Form, `lastTurn` die zuletzt gefahrene Kurvenrichtung, `turnAmount` das Tempo-Tor (0..1).
  let brakeDir = 1;
  let brakeSide = 1;
  let lastTurn = 0;
  let turnAmount = 0;
  const smoothNormal = new THREE.Vector3(0, 1, 0);
  // Versatz zur Kamera je Bild aus Kamera, Bildhöhe und Bodennormale (für beide Stufen, gemeinsames Material).
  const bufferSize = new THREE.Vector2();
  const eyeScratch: Vec3 = { x: 0, y: 0, z: 0 };
  const updatePull = (renderer: THREE.WebGLRenderer, _scene: THREE.Scene, camera: THREE.Camera): void => {
    const target = renderer.getRenderTarget();
    const height = target ? target.height : renderer.getDrawingBufferSize(bufferSize).y;
    const m = camera.matrixWorld.elements;
    eyeScratch.x = m[12]!;
    eyeScratch.y = m[13]!;
    eyeScratch.z = m[14]!;
    pull.value = riderDepthPull(eyeScratch, group.position, smoothNormal, camera.projectionMatrix.elements[5]!, height);
    pullTop.value = Math.max(RIDER_PULL_TOP, pull.value / RIDER_FIGURE_SCALE);
  };
  nearMesh.onBeforeRender = updatePull;
  midMesh.onBeforeRender = updatePull;

  // Wurzel: Achsen (links waagerecht, oben, vorn auf dem Hang) für die Umrechnung Welt ↔ Figur.
  const basis = new THREE.Matrix4();
  const xAxis = new THREE.Vector3();
  const yAxis = new THREE.Vector3();
  const zAxis = new THREE.Vector3();
  const scratch = new THREE.Vector3();
  let heightAt: HeightSampler | null = null;

  /** Höhe der gezeichneten Fläche an der Stelle (x, z) im Raum der Figur (ein Nachschritt gleicht die Neigung der Wurzel aus). */
  const groundLocal = (lx: number, lz: number): number => {
    const sample = heightAt!;
    const s = RIDER_FIGURE_SCALE;
    const p = group.position;
    let h = 0;
    for (let pass = 0; pass < 2; pass++) {
      const wx = p.x + s * (xAxis.x * lx + yAxis.x * h + zAxis.x * lz);
      const wy = p.y + s * (xAxis.y * lx + yAxis.y * h + zAxis.y * lz);
      const wz = p.z + s * (xAxis.z * lx + yAxis.z * h + zAxis.z * lz);
      h += ((sample(wx, wz) - wy) * yAxis.y) / s;
    }
    return h;
  };

  const orient = (state: RiderState, normal: Vec3): void => {
    group.position.set(state.x, state.y, state.z);
    const n = scratch.set(normal.x, normal.y, normal.z).normalize();
    // Vorwärts: waagerechte Richtung, auf die Fläche gehoben; links waagerecht (quer bleibt die Figur im Lot).
    const hx = Math.cos(state.heading);
    const hz = Math.sin(state.heading);
    const sy = -(n.x * hx + n.z * hz) / Math.max(n.y, 1e-3);
    zAxis.set(hx, sy, hz).normalize();
    xAxis.crossVectors(UP, zAxis).normalize();
    yAxis.crossVectors(zAxis, xAxis).normalize();
    basis.makeBasis(xAxis, yAxis, zAxis);
    group.quaternion.setFromRotationMatrix(basis);
  };

  const m4 = new THREE.Matrix4();
  const vx = new THREE.Vector3();
  const vy = new THREE.Vector3();
  const vz = new THREE.Vector3();
  const mid3: Vec3 = { x: 0, y: 0, z: 0 };
  const axis: Vec3 = { x: 0, y: 1, z: 0 };

  /** Knochen auf Ursprung und Achsen setzen (Achsen orthonormal, x = y × z). */
  const setBone = (target: THREE.Object3D, px: number, py: number, pz: number): void => {
    target.position.set(px, py, pz);
    m4.makeBasis(vx, vy, vz);
    target.quaternion.setFromRotationMatrix(m4);
  };

  /** Glied von `a` nach `b` (Knochen-y zeigt von b nach a), Knie/Vorderseite nach `hint`. */
  const setLimb = (target: THREE.Object3D, a: Vec3, b: Vec3, hint: Vec3): void => {
    vy.set(a.x - b.x, a.y - b.y, a.z - b.z).normalize();
    vz.set(hint.x, hint.y, hint.z);
    vz.addScaledVector(vy, -vz.dot(vy));
    if (vz.lengthSq() < 1e-9) vz.set(0, 0, 1);
    vz.normalize();
    vx.crossVectors(vy, vz);
    setBone(target, a.x, a.y, a.z);
  };

  const lerp = (o: Vec3, p: Vec3, q: Vec3, t: number): void => {
    o.x = p.x + (q.x - p.x) * t;
    o.y = p.y + (q.y - p.y) * t;
    o.z = p.z + (q.z - p.z) * t;
  };
  /** Überblendet zwei Ski-Lagen (Stehen ↔ Sitzen) und richtet die Achsen wieder rechtwinklig aus. */
  const blendFrame = (out: SkiFrame, a: SkiFrame, b: SkiFrame, t: number): void => {
    lerp(out.origin, a.origin, b.origin, t);
    lerp(out.forward, a.forward, b.forward, t);
    lerp(out.up, a.up, b.up, t);
    vz.set(out.forward.x, out.forward.y, out.forward.z).normalize();
    vy.set(out.up.x, out.up.y, out.up.z);
    vy.addScaledVector(vz, -vy.dot(vz)).normalize();
    vx.crossVectors(vy, vz);
    out.forward.x = vz.x;
    out.forward.y = vz.y;
    out.forward.z = vz.z;
    out.up.x = vy.x;
    out.up.y = vy.y;
    out.up.z = vy.z;
    out.left.x = vx.x;
    out.left.y = vx.y;
    out.left.z = vx.z;
  };

  /** Wählt Seite und Tempo-Tor der Bremse; `instant` setzt die geglätteten Werte hart (Einstieg). */
  const trackBrake = (state: RiderState, dt: number, instant: boolean): void => {
    const held = Math.abs(state.edge) > BRAKE_STEER_EDGE ? Math.sign(state.edge) : 0;
    if (!state.braking) {
      if (held !== 0) lastTurn = held;
      brakeDir = lastTurn !== 0 ? lastTurn : 1;
    } else if (held !== 0) {
      brakeDir = held;
    }
    // Ohne Bremspose wird die Seite hart gesetzt, damit die Ski beim Bremsbeginn nicht erst durch die Mitte schwenken.
    if (instant || pose.brake < 0.05) brakeSide = brakeDir;
    else brakeSide = approach(brakeSide, brakeDir, dt, BRAKE_SIDE_TAU);
    const gate = smoothstep(BRAKE_TURN_FROM, BRAKE_TURN_FULL, speed);
    turnAmount = instant ? gate : approach(turnAmount, gate, dt, BRAKE_TURN_TAU);
  };

  const applyPose = (ground: HeightSampler | null): void => {
    turnMotion(edge, speed, plant.amount, pose, motion);
    plantMotion(plantProgress(plant), plantArm);
    Object.assign(moved, pose);
    moved.crouch = clamp01(pose.crouch + motion.crouch);
    jointAngles(moved, pushPhase, angles);
    leanAngles(edge, speed, pose, lean);
    const sit = clamp01(pose.sit);
    const fall = clamp01(pose.fall);
    // Schleuderbremse: Stärke 0..1 (Bremspose × Tempo-Tor), Winkel der Ski, des Beckens und des Oberkörpers.
    const brakeAmount = clamp01(pose.brake) * turnAmount * (1 - sit) * (1 - fall);
    const skiYaw = angles.wedge * brakeSide * turnAmount * (1 - sit) * (1 - fall);
    const pelvisYaw = skiYaw * BRAKE_PELVIS_SHARE;
    const torsoYaw = -pelvisYaw * BRAKE_TORSO_COUNTER;
    const headYaw = -(pelvisYaw + torsoYaw);
    const skiEdge = lean.skiEdge * (1 - brakeAmount) + brakeSide * BRAKE_EDGE * brakeAmount;
    const yawCos = Math.cos(skiYaw);
    const yawSin = Math.sin(skiYaw);
    heightAt = ground;
    const onGround = ground !== null && sit < 1;

    // 1. Ski stehend: auf der Fläche oder flach in der Ebene der Füße; sitzend: unter den Füßen hängend (Vorwärtsrechnung).
    const tSit = angles.thigh;
    const tShin = angles.thigh + angles.shin;
    for (const side of sides) {
      // Die Bindungen liegen auf der Querachse der Ski (bei Querstellung also hintereinander): Drehung um die Hochachse.
      const spacing = side.sign * (SKI_X + angles.spread + BRAKE_STANCE * brakeAmount);
      // Innenski läuft voraus (Rechtsschwung: rechter Ski, Seite −1).
      const lead = side.sign === -Math.sign(motion.lead) ? Math.abs(motion.lead) : 0;
      const x = spacing * yawCos + lead * yawSin;
      const z = -spacing * yawSin + lead * yawCos;
      const yaw = skiYaw;
      if (onGround) placeSkiOnGround(side.stand, groundLocal, x, z, yaw, skiEdge);
      else placeSkiFlat(side.stand, x, z, yaw);
      if (sit > 0) {
        const ax = side.sign * HIP_X;
        const ay = SEATED_HIP_HEIGHT - Math.cos(tSit) * THIGH - Math.cos(tShin) * SHIN;
        const az = -Math.sin(tSit) * THIGH - Math.sin(tShin) * SHIN;
        placeSkiFlat(side.seat, ax, az, 0);
        side.seat.origin.y = ay - ANKLE_HEIGHT;
        blendFrame(side.frame, side.stand, side.seat, sit);
      } else {
        blendFrame(side.frame, side.stand, side.stand, 0);
      }
      ankleOf(side.ankle, side.frame, ANKLE_HEIGHT);
    }

    // 2. Becken: über der Mitte der Knöchel, Körperachse zur Kurveninnenseite geneigt; so tief, dass beide Beine reichen.
    const pelvisRoll = (lean.incline - 0.5 * lean.angulation) * (1 - sit);
    const incline = lean.incline * (1 - sit);
    const [left, right] = sides as [Side, Side];
    mid3.x = (left.ankle.x + right.ankle.x) / 2;
    mid3.y = (left.ankle.y + right.ankle.y) / 2;
    mid3.z = (left.ankle.z + right.ankle.z) / 2;
    axis.x = -Math.sin(incline);
    axis.y = Math.cos(incline);
    axis.z = 0;
    const cr = Math.cos(pelvisRoll);
    const sr = Math.sin(pelvisRoll);
    let length = angles.hipHeight - ANKLE_HEIGHT;
    length += (FALL_HIP_LENGTH - length) * fall;
    const pelvisCos = Math.cos(pelvisYaw);
    const pelvisSin = Math.sin(pelvisYaw);
    for (const side of sides) {
      const ox = side.sign * HIP_X * cr;
      side.offset.x = ox * pelvisCos;
      side.offset.y = side.sign * HIP_X * sr;
      side.offset.z = -ox * pelvisSin;
      length = Math.min(length, hipReachLimit(mid3, axis, side.offset, side.ankle, LEG_REACH));
    }
    length = Math.max(MIN_HIP_LENGTH * (1 - sit), length);
    let px = mid3.x + axis.x * length;
    let py = mid3.y + axis.y * length;
    let pz = mid3.z + axis.z * length - (HIP_BACK * clamp01(pose.crouch) + BRAKE_HIP_BACK * brakeAmount) * (1 - sit);
    if (sit > 0) {
      px += (0 - px) * sit;
      py += (SEATED_HIP_HEIGHT - py) * sit;
      pz += (0 - pz) * sit;
    }
    pelvis.position.set(px, py, pz);
    pelvis.rotation.set(0, pelvisYaw, pelvisRoll);

    // 3. Oberkörper: Vorlage, Hüftknick (aufrechter als die Beine), Kopf hält den Blick waagerecht.
    const torsoRoll = -0.5 * lean.angulation * (1 - sit);
    torso.rotation.set(angles.torsoLean, torsoYaw, torsoRoll, 'ZXY');
    head.rotation.set(angles.headTilt, headYaw + motion.headYaw, -0.6 * (pelvisRoll + torsoRoll) * (1 - fall), 'ZXY');

    // 4. Arme: ruhig vorn und etwas seitlich, Stockeinsatz auf der Kurveninnenseite (ausholen, Spitze vor, vorbeiziehen), beim
    //    Sturz zur Seite gestreckt; in der Hocke eng zusammen.
    const tuckness = clamp01(pose.lean / 1.1);
    const abduct = (ARM_ABDUCT + (ARM_ABDUCT_TUCK - ARM_ABDUCT) * tuckness) * (1 - sit) + 0.1 * sit;
    for (const side of sides) {
      const own = side.sign === plant.side ? 1 : 0;
      side.shoulder.rotation.set(angles.upperArm + plantArm.shoulder * own, 0, side.sign * (abduct + plantArm.abduct * own + 0.6 * fall));
      side.elbow.rotation.x = angles.forearm + plantArm.elbow * own;
      side.hand.rotation.set(angles.pole + plantArm.wrist * own, 0, side.sign * (angles.poleSplay - PLANT_SPLAY_IN * plant.amount * own));
    }

    // 5. Beine: Zwei-Glieder-IK von den Hüftgelenken zu den Knöcheln, das Knie zeigt über die Skispitze.
    for (const side of sides) {
      side.hip.x = px + side.offset.x;
      side.hip.y = py + side.offset.y;
      side.hip.z = pz + side.offset.z;
      side.hint.x = side.frame.forward.x - motion.kneeIn;
      side.hint.y = side.frame.forward.y;
      side.hint.z = side.frame.forward.z + 1;
      solveLeg(side.knee, side.hip, side.ankle, side.hint, THIGH, SHIN);
      setLimb(side.thigh, side.hip, side.knee, side.hint);
      setLimb(side.shin, side.knee, side.ankle, side.hint);
      const f = side.frame;
      vx.set(f.left.x, f.left.y, f.left.z);
      vy.set(f.up.x, f.up.y, f.up.z);
      vz.set(f.forward.x, f.forward.y, f.forward.z);
      setBone(side.ski, f.origin.x, f.origin.y, f.origin.z);
    }
    heightAt = null;
  };

  const plantAllowed = (state: RiderState, seated: boolean): boolean =>
    !seated && !fallen && state.grounded && !state.tuck && !state.pushing && !state.braking;

  return {
    group,
    skis: [sides[0]!.ski, sides[1]!.ski],
    bones: {
      pelvis,
      torso,
      head,
      thighs: [sides[0]!.thigh, sides[1]!.thigh],
      shins: [sides[0]!.shin, sides[1]!.shin],
    },
    pose,
    get pushPhase() {
      return pushPhase;
    },
    setJacketColor(hex) {
      paintJacket(near, hex);
      paintJacket(mid, hex);
    },
    setFallen(value) {
      fallen = value;
    },
    update(state, normal, dt, seated = false, ground = null) {
      poseTargets(state, seated, fallen, target);
      smoothPose(pose, target, dt);
      if (state.pushing) pushPhase = state.pushPhase;
      speed = riderSpeed(state);
      trackBrake(state, dt, false);
      updatePlant(plant, seated ? 0 : state.edge, speed, dt, plantAllowed(state, seated));
      // Normale glätten (die gezeichnete Fläche ist dreieckig, ihre Normale springt an den Kanten).
      const k = 1 - Math.exp(-Math.max(0, dt) / NORMAL_TAU);
      smoothNormal.lerp(scratch.set(normal.x, normal.y, normal.z), k);
      edge = smoothToward(edge, clamp(seated ? 0 : state.edge, -1.2, 1.2), dt, EDGE_TAU);
      orient(state, smoothNormal);
      applyPose(seated ? null : ground);
    },
    snap(state, normal, seated = false, ground = null) {
      poseTargets(state, seated, fallen, target);
      Object.assign(pose, target);
      pushPhase = state.pushing ? state.pushPhase : 0;
      speed = riderSpeed(state);
      trackBrake(state, 0, true);
      Object.assign(plant, createPlantState());
      smoothNormal.set(normal.x, normal.y, normal.z);
      edge = seated ? 0 : state.edge;
      orient(state, normal);
      applyPose(seated ? null : ground);
    },
    dispose() {
      group.removeFromParent();
      near.geometry.dispose();
      mid.geometry.dispose();
      skeleton.dispose();
      material.dispose();
    },
  };
}
