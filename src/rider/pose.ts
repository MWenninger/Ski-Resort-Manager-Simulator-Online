// Haltung der Fahrerfigur (rein): aus dem Fahrerzustand die Zielwerte der Pose, ihre Glättung über die Zeit, Stockeinsatz am
// Schwungwechsel und Kurvenlage mit Hüftknick. Die Darstellung (`rider-render.ts`) setzt daraus Gelenke und Bein-IK.
// Alle Werte liegen in 0..1 (Lehnwinkel in rad). Ohne Speicherbedarf je Bild: Ziel und Speicher hält der Aufrufer.
import { clamp, smoothstep } from '../core/math';
import { riderSpeed, type RiderState } from './physics';

/** Zielwerte der Pose. */
export interface PoseTargets {
  /** Beugung der Knie: 0 = fast gestreckt (Stand), 1 = tiefe Hocke. */
  crouch: number;
  /** Vorlage des Oberkörpers (rad): 0 aufrecht, ~1,1 flach in der Hocke. */
  lean: number;
  /** Bremsen: 1 = Ski parallel quergestellt (Schleuderbremse). */
  brake: number;
  /** Sitzen (Lift): 1 = sitzend. */
  sit: number;
  /** Stockschieben: 1 = die Arme pendeln im Takt von `RiderState.pushPhase` (Gewicht der Schiebepose). */
  push: number;
  /** Sturz: 1 = liegt seitlich im Schnee; der Weg zurück auf 0 ist das Aufstehen (steuerbar, ausgelöst ab Welle 5). */
  fall: number;
}

/** Pose im Stand: fast aufrecht. */
export const STAND_POSE: Readonly<PoseTargets> = { crouch: 0, lean: 0.05, brake: 0, sit: 0, push: 0, fall: 0 };
/** Pose beim Fahren: leicht in den Knien. */
export const RIDE_POSE: Readonly<PoseTargets> = { crouch: 0.35, lean: 0.35, brake: 0, sit: 0, push: 0, fall: 0 };
/** Pose in der Hocke (W). */
export const TUCK_POSE: Readonly<PoseTargets> = { crouch: 1, lean: 1.1, brake: 0, sit: 0, push: 0, fall: 0 };
/** Pose in der Luft. */
export const AIR_POSE: Readonly<PoseTargets> = { crouch: 0.6, lean: 0.4, brake: 0, sit: 0, push: 0, fall: 0 };
/** Pose beim Bremsen (parallel quergestellt): leichte Hocke, Oberkörper eher aufrecht, Gewicht zurück. */
export const BRAKE_POSE: Readonly<PoseTargets> = { crouch: 0.5, lean: 0.15, brake: 1, sit: 0, push: 0, fall: 0 };
/** Pose beim Stockschieben (W unter PUSH_MAX_SPEED): Knie leicht gebeugt, Oberkörper vorgelehnt; die Arme bewegt `jointAngles` nach `pushPhase`. */
export const PUSH_POSE: Readonly<PoseTargets> = { crouch: 0.3, lean: 0.5, brake: 0, sit: 0, push: 1, fall: 0 };
/** Pose sitzend (Sessel, Gondel). */
export const SIT_POSE: Readonly<PoseTargets> = { crouch: 0.2, lean: 0.05, brake: 0, sit: 1, push: 0, fall: 0 };
/** Pose nach einem Sturz: seitlich im Schnee, Knie gebeugt. */
export const FALL_POSE: Readonly<PoseTargets> = { crouch: 0.7, lean: 0.25, brake: 0, sit: 0, push: 0, fall: 1 };

/** Tempo (m/s), ab dem beim Bremsen die Ski quer rutschen (weich zwischen den Grenzen); darunter kehrt die Pose zur ruhigen Bremsstellung zurück. */
export const BRAKE_TURN_FROM = 1.5;
export const BRAKE_TURN_FULL = 3;
/** Zeitkonstante (s), mit der die Ski beim Wechsel der Drehseite überblenden, und beim Zu- und Abdrehen mit dem Tempo. */
export const BRAKE_SIDE_TAU = 0.18;
export const BRAKE_TURN_TAU = 0.15;
/** Kantwinkel ab dem die gehaltene Lenkung die Drehseite bestimmt bzw. als zuletzt gefahrene Kurve gemerkt wird (rad). */
export const BRAKE_STEER_EDGE = 0.05;

/** Tempo (m/s), ab dem aus dem Stand die Fahrpose wird (zwischen 0,5 und 3 m/s weich). */
const RIDE_FROM = 0.5;
const RIDE_FULL = 3;

const TUCK_SLOW: Readonly<PoseTargets> = { crouch: 0.5, lean: 0.6, brake: 0, sit: 0, push: 0, fall: 0 };

export function createPose(from: Readonly<PoseTargets> = STAND_POSE): PoseTargets {
  return { ...from };
}

function copyPose(out: PoseTargets, a: Readonly<PoseTargets>): PoseTargets {
  out.crouch = a.crouch;
  out.lean = a.lean;
  out.brake = a.brake;
  out.sit = a.sit;
  out.push = a.push;
  out.fall = a.fall;
  return out;
}

function mixInto(out: PoseTargets, a: Readonly<PoseTargets>, b: Readonly<PoseTargets>, t: number): PoseTargets {
  out.crouch = a.crouch + (b.crouch - a.crouch) * t;
  out.lean = a.lean + (b.lean - a.lean) * t;
  out.brake = a.brake + (b.brake - a.brake) * t;
  out.sit = a.sit + (b.sit - a.sit) * t;
  out.push = a.push + (b.push - a.push) * t;
  out.fall = a.fall + (b.fall - a.fall) * t;
  return out;
}

/**
 * Zielpose zum Fahrerzustand (Vorrang: sitzend, Sturz, Luft, Bremsen, Schieben, Hocke, Fahren/Stand); `seated` setzt die
 * sitzende Pose, `fallen` die Sturzpose. Schreibt in `out` (ohne `out` ein neues Objekt).
 */
export function poseTargets(state: RiderState, seated = false, fallen = false, out: PoseTargets = createPose()): PoseTargets {
  if (seated) return copyPose(out, SIT_POSE);
  if (fallen) return copyPose(out, FALL_POSE);
  if (!state.grounded) return copyPose(out, AIR_POSE);
  const speed = riderSpeed(state);
  const moving = smoothstep(RIDE_FROM, RIDE_FULL, speed);
  if (state.braking) return mixInto(out, STAND_POSE, BRAKE_POSE, Math.max(0.3, moving));
  if (state.pushing) return copyPose(out, PUSH_POSE);
  if (state.tuck) return mixInto(out, TUCK_SLOW, TUCK_POSE, moving);
  return mixInto(out, STAND_POSE, RIDE_POSE, moving);
}

// --- Glättung ---

/** Zeitkonstante der Posenwechsel (s). */
export const POSE_TAU = 0.12;
/** Zeitkonstante beim Hinfallen (schnell) und beim Aufstehen (langsamer, s). */
export const FALL_TAU = 0.1;
export const RISE_TAU = 0.35;

/** Exponentielle Glättung: nach `tau` Sekunden sind rund 63 % des Abstands geschafft (unabhängig von der Bildrate). */
export function approach(current: number, target: number, dt: number, tau: number): number {
  if (!(dt > 0)) return current;
  return target + (current - target) * Math.exp(-dt / tau);
}

/** Geht mit `pose` über `dt` Sekunden auf `target` zu (Sturz schnell, Aufstehen langsamer). */
export function smoothPose(pose: PoseTargets, target: Readonly<PoseTargets>, dt: number): PoseTargets {
  pose.crouch = approach(pose.crouch, target.crouch, dt, POSE_TAU);
  pose.lean = approach(pose.lean, target.lean, dt, POSE_TAU);
  pose.brake = approach(pose.brake, target.brake, dt, POSE_TAU);
  pose.sit = approach(pose.sit, target.sit, dt, POSE_TAU);
  pose.push = approach(pose.push, target.push, dt, POSE_TAU);
  pose.fall = approach(pose.fall, target.fall, dt, target.fall > pose.fall ? FALL_TAU : RISE_TAU);
  return pose;
}

// --- Stockeinsatz ---

/** Dauer eines Stockeinsatzes (s), kleinstes Tempo (m/s) und Kantwinkel (rad), ab dem ein Schwung als begonnen gilt. */
export const PLANT_DURATION = 0.4;
export const PLANT_MIN_SPEED = 4;
export const PLANT_EDGE = 0.12;

/** Gedächtnis des Stockeinsatzes: Richtung des laufenden Schwungs und Fortschritt des Einsatzes. */
export interface PlantState {
  /** Richtung des laufenden Schwungs: 1 = rechts (Kante > 0), −1 = links, 0 = gerade. */
  turn: number;
  /** Seite des Stocks: 1 = links (lokal +x), −1 = rechts. */
  side: number;
  /** Sekunden seit dem Einsatz (≥ PLANT_DURATION = keiner). */
  time: number;
  /** Stärke 0..1 (Bogen über die Dauer). */
  amount: number;
}

export function createPlantState(): PlantState {
  return { turn: 0, side: 1, time: PLANT_DURATION, amount: 0 };
}

/**
 * Stockeinsatz am Schwungwechsel: wechselt der Kantwinkel deutlich die Richtung (oder beginnt ein Schwung aus der Geraden) bei
 * genug Tempo, setzt der Fahrer den Stock auf der neuen Kurveninnenseite. `allowed` = false (Hocke, Schieben, Bremsen, Luft, Lift,
 * Sturz) unterdrückt neue Einsätze.
 */
export function updatePlant(plant: PlantState, edge: number, speed: number, dt: number, allowed: boolean): PlantState {
  const turn = edge > PLANT_EDGE ? 1 : edge < -PLANT_EDGE ? -1 : plant.turn;
  if (turn !== plant.turn && turn !== 0) {
    if (allowed && speed >= PLANT_MIN_SPEED) {
      plant.time = 0;
      // Rechtsschwung: rechter Stock (Kurveninnenseite).
      plant.side = turn > 0 ? -1 : 1;
    }
    plant.turn = turn;
  } else if (dt > 0) {
    plant.time = Math.min(PLANT_DURATION, plant.time + dt);
  }
  if (!allowed) plant.time = PLANT_DURATION;
  plant.amount = plant.time < PLANT_DURATION ? Math.sin((Math.PI * plant.time) / PLANT_DURATION) : 0;
  return plant;
}

// --- Kurvenlage und Hüftknick ---

/** Anteil des Hüftknicks an der Kurvenlage bei vollem Tempo und Tempobereich (m/s), in dem er einsetzt. */
export const ANGULATION_SHARE = 0.4;
const ANGULATION_FROM = 3;
const ANGULATION_FULL = 14;
/** Größter Kantwinkel der Ski gegen die Fläche (rad); mehr sähe aus wie ein Sturz. */
export const SKI_MAX_EDGE = 0.8;
/** Seitliche Lage der Figur beim Sturz (rad, nach links). */
export const FALL_ROLL = -1.15;

export interface LeanAngles {
  /** Neigung der Körperachse von den Füßen zur Hüfte (rad, > 0 = nach rechts, wie `RiderState.edge`). */
  incline: number;
  /** Hüftknick: so viel weniger neigt sich der Oberkörper als die Beine (rad, gleiches Vorzeichen wie `incline`). */
  angulation: number;
  /** Kantwinkel der Ski gegen die Fläche (rad). */
  skiEdge: number;
}

export function createLeanAngles(): LeanAngles {
  return { incline: 0, angulation: 0, skiEdge: 0 };
}

/**
 * Kurvenlage aus dem Kantwinkel der Physik (`edge` = atan(v·ω/g), also schon aus Drehrate und Tempo), Hüftknick als
 * tempoabhängiger Anteil davon; Sitzen hebt beides auf, ein Sturz legt die Figur zur Seite.
 */
export function leanAngles(edge: number, speed: number, pose: Readonly<PoseTargets>, out: LeanAngles = createLeanAngles()): LeanAngles {
  const active = (1 - clamp(pose.sit, 0, 1)) * (1 - clamp(pose.fall, 0, 1));
  const lean = edge * active;
  const angulation = lean * ANGULATION_SHARE * smoothstep(ANGULATION_FROM, ANGULATION_FULL, speed);
  out.incline = lean + FALL_ROLL * clamp(pose.fall, 0, 1) * (1 - clamp(pose.sit, 0, 1));
  out.angulation = angulation;
  out.skiEdge = clamp(lean + angulation * 0.5, -SKI_MAX_EDGE, SKI_MAX_EDGE);
  return out;
}
