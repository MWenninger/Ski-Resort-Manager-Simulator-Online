// Kamera-Gestell: ein Zielpunkt auf dem Gelände, Abstand, Drehung (Yaw) und Neigung.
// Reine Mathematik ohne three und DOM, damit testbar.
//
// Konvention: yaw = 0 bedeutet, die Kamera steht auf der +z-Seite des Ziels (Blick Richtung -z,
// also von vorne auf den Berg). Wächst yaw, wandert die Kamera Richtung +x um das Ziel.
import { clamp, lerp } from '../core/math';
import type { Vec3 } from '../core/state';
import type { Terrain } from '../core/terrain';

export interface RigState {
  /** Zielpunkt waagerecht (die Höhe ergibt sich aus dem Gelände). */
  x: number;
  z: number;
  /** Abstand Kamera–Ziel in Metern. */
  distance: number;
  /** Drehung um die Hochachse in Radiant. */
  yaw: number;
  /** Zusätzliche Neigung auf die vom Zoom abhängige Grundneigung, in Radiant (Tasten T/F, Ziehen mit Shift/Alt). */
  pitchBias: number;
}

export interface CameraPose {
  position: Vec3;
  target: Vec3;
  /** Tatsächlicher Neigungswinkel (Blick nach unten) in Radiant, vor der Höhenkorrektur. */
  pitch: number;
}

/**
 * Kleinster Abstand zum Ziel (Maßstab: 1,8-m-Gäste und kleine Hallen sollen sich bildfüllend heranholen lassen).
 * Mit near 4 der Hauptkamera (app/session.ts) bleibt der nächste sichtbare Boden (Kamera mindestens `MIN_CLEARANCE`
 * über dem Gelände, Neigung mindestens `PITCH_MIN`) weit hinter der Nahebene.
 */
export const MIN_DISTANCE = 30;
/**
 * Bezugsabstand der Zoomkurve für die Grundneigung: dort ist die Neigung `PITCH_NEAR`. Bewusst nicht `MIN_DISTANCE`:
 * Die Neigungskurve der Abstände ab 60 m bleibt wie vor dem Maßstab; darunter (30–60 m) bleibt es bei `PITCH_NEAR`.
 */
export const PITCH_NEAR_DISTANCE = 60;
/** Mindesthöhe der Kamera über dem Gelände unter ihr. */
export const MIN_CLEARANCE = 10;
/** Neigung (Blick nach unten) bei maximalem Heranzoomen und bei maximalem Wegzoomen. */
export const PITCH_NEAR = (28 * Math.PI) / 180;
export const PITCH_FAR = (58 * Math.PI) / 180;
/** Erlaubter Gesamt-Neigungsbereich. */
export const PITCH_MIN = (12 * Math.PI) / 180;
export const PITCH_MAX = (80 * Math.PI) / 180;
/** Grenze für die Zusatzneigung. */
export const PITCH_BIAS_LIMIT = (25 * Math.PI) / 180;

/**
 * Größter Abstand: etwas mehr als die Tiefe der Karte (4.000 m), damit der ganze Berg sicher ins Bild passt. Die Breite
 * (6.000 m mit den Erweiterungen) bestimmt den Abstand bewusst nicht: Die Bedienung (Zoomkurve, Neigung) soll sich gegenüber
 * der Karte vor der Erweiterung nicht ändern; das Bild ist breiter als hoch und zeigt die ganze Breite trotzdem.
 */
export function maxDistance(terrain: Terrain): number {
  return terrain.depth * 1.4;
}

/** 0 (ab `PITCH_NEAR_DISTANCE` und näher) bis 1 (ganz weit weg), logarithmisch, weil Zoom multiplikativ wirkt. */
export function zoomFraction(terrain: Terrain, distance: number): number {
  const lo = Math.log(PITCH_NEAR_DISTANCE);
  const hi = Math.log(maxDistance(terrain));
  return clamp((Math.log(distance) - lo) / (hi - lo), 0, 1);
}

/** Grundneigung: nah flach, weit weg steil. */
export function basePitch(terrain: Terrain, distance: number): number {
  const f = zoomFraction(terrain, distance);
  return PITCH_NEAR + (PITCH_FAR - PITCH_NEAR) * f;
}

/** Gesamtneigung aus Zoom und Zusatzneigung. */
export function pitchOf(terrain: Terrain, rig: RigState): number {
  return clamp(basePitch(terrain, rig.distance) + rig.pitchBias, PITCH_MIN, PITCH_MAX);
}

/** Start: Blick von vorne (+z) auf die Mitte des Berghangs, ganzer Berg grob im Bild. */
export function defaultRig(terrain: Terrain): RigState {
  return {
    x: 0,
    z: -terrain.depth * 0.2,
    distance: clamp(terrain.depth * 1.15, MIN_DISTANCE, maxDistance(terrain)),
    yaw: 0,
    pitchBias: 0,
  };
}

/**
 * Das Ziel darf so weit (Anteil der Kartentiefe) über den Kartenrand hinaus: Dann lässt sich auch der Rand selbst
 * (z. B. der Parkplatz im Tal) über die Werkzeugleiste und in die Bildmitte schieben, in jeder Drehung.
 */
export const EDGE_MARGIN_FRACTION = 0.25;

/** Größter Betrag von x und z des Ziels (m): halbe Karte plus Rand (Rand gleich für beide Achsen: Anteil der Tiefe). */
export function targetLimit(terrain: Terrain): { x: number; z: number } {
  const margin = terrain.depth * EDGE_MARGIN_FRACTION;
  return { x: terrain.width / 2 + margin, z: terrain.depth / 2 + margin };
}

/** Senkrechte Bildlage eines Punkts von −1 (unterer Bildrand) bis 1 (oberer Bildrand); NaN, wenn er hinter der Kamera liegt. */
export function screenYOf(terrain: Terrain, rig: RigState, point: Vec3, fovDegrees: number): number {
  const pose = cameraPose(terrain, rig);
  const p = pose.position;
  const fx = pose.target.x - p.x;
  const fy = pose.target.y - p.y;
  const fz = pose.target.z - p.z;
  const fl = Math.hypot(fx, fy, fz) || 1;
  const f = { x: fx / fl, y: fy / fl, z: fz / fl };
  // Rechts = Blick × Hochachse, oben = rechts × Blick (wie lookAt mit Hochachse +y).
  const rx = -f.z;
  const rz = f.x;
  const rl = Math.hypot(rx, rz) || 1;
  const r = { x: rx / rl, z: rz / rl };
  const up = { x: -r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y };
  const v = { x: point.x - p.x, y: point.y - p.y, z: point.z - p.z };
  const depth = v.x * f.x + v.y * f.y + v.z * f.z;
  if (depth <= 0) return Number.NaN;
  const y = v.x * up.x + v.y * up.y + v.z * up.z;
  return y / depth / Math.tan((fovDegrees * Math.PI) / 360);
}

/**
 * Bildlage des Fokus (Parkplatz) in der Startansicht: im unteren Fünftel, aber über der Werkzeugleiste
 * (die bei 800 px Höhe etwa bei −0,84 beginnt); darüber bleibt möglichst viel Berg im Bild.
 */
export const START_FOCUS_SCREEN_Y = -0.6;

/**
 * Startansicht: Abstand und Blickrichtung wie defaultRig, das Ziel aber so verschoben, dass `focus`
 * (der Parkplatz bzw. der Ankunftsort) bei START_FOCUS_SCREEN_Y im Bild liegt. Ohne Fokus: defaultRig.
 */
export function startRig(terrain: Terrain, focus: { x: number; z: number } | null, fovDegrees: number): RigState {
  const base = clampRig(terrain, defaultRig(terrain));
  if (!focus) return base;
  const point: Vec3 = { x: focus.x, y: terrain.heightAt(focus.x, focus.z), z: focus.z };
  const horizontal = Math.cos(pitchOf(terrain, base)) * base.distance;
  const at = (z: number): RigState => clampRig(terrain, { ...base, x: focus.x, z });
  // Ziel auf dem Fokus: Fokus in der Bildmitte. Ziel weiter Richtung −z: Fokus wandert nach unten.
  let near = focus.z;
  let far = focus.z - horizontal * 0.9;
  for (let i = 0; i < 40; i++) {
    const mid = (near + far) / 2;
    const y = screenYOf(terrain, at(mid), point, fovDegrees);
    if (Number.isNaN(y) || y < START_FOCUS_SCREEN_Y) far = mid;
    else near = mid;
  }
  return at((near + far) / 2);
}

/** Hält ein Gestell in den erlaubten Grenzen (Ziel auf der Karte plus Rand, Zoom und Neigung begrenzt). */
export function clampRig(terrain: Terrain, rig: RigState): RigState {
  const limit = targetLimit(terrain);
  return {
    x: clamp(rig.x, -limit.x, limit.x),
    z: clamp(rig.z, -limit.z, limit.z),
    distance: clamp(rig.distance, MIN_DISTANCE, maxDistance(terrain)),
    yaw: rig.yaw,
    pitchBias: clamp(rig.pitchBias, -PITCH_BIAS_LIMIT, PITCH_BIAS_LIMIT),
  };
}

/** Kameraposition und Zielpunkt; die Kamera bleibt mindestens MIN_CLEARANCE über dem Gelände. */
export function cameraPose(terrain: Terrain, rig: RigState): CameraPose {
  const pitch = pitchOf(terrain, rig);
  const horizontal = Math.cos(pitch) * rig.distance;
  const target: Vec3 = { x: rig.x, y: terrain.heightAt(rig.x, rig.z), z: rig.z };
  const px = rig.x + Math.sin(rig.yaw) * horizontal;
  const pz = rig.z + Math.cos(rig.yaw) * horizontal;
  const py = target.y + Math.sin(pitch) * rig.distance;
  // Höhe über dem Gelände unter der Kamera und entlang des letzten Stücks zum Ziel prüfen.
  let minY = terrain.heightAt(px, pz) + MIN_CLEARANCE;
  for (const f of [0.25, 0.5, 0.75]) {
    const sx = px + (target.x - px) * f;
    const sz = pz + (target.z - pz) * f;
    const sy = py + (target.y - py) * f;
    // Zwischenpunkt auf dem Sichtstrahl darf nicht im Berg liegen; die Kamera wird dann angehoben.
    const over = terrain.heightAt(sx, sz) + MIN_CLEARANCE * 0.5 - sy;
    if (over > 0) minY = Math.max(minY, py + over / (1 - f));
  }
  return { position: { x: px, y: Math.max(py, minY), z: pz }, target, pitch };
}

/** Waagerechte Einheitsvektoren (vorwärts = von der Kamera weg, rechts) für die aktuelle Drehung. */
export function groundAxes(yaw: number): { forward: { x: number; z: number }; right: { x: number; z: number } } {
  return {
    forward: { x: -Math.sin(yaw), z: -Math.cos(yaw) },
    right: { x: Math.cos(yaw), z: -Math.sin(yaw) },
  };
}

/** Verschiebegeschwindigkeit in Metern pro Sekunde: wächst mit dem Zoom. */
export function panSpeed(rig: RigState): number {
  return rig.distance * 0.5;
}

/** Ziel in Kamerarichtung verschieben (right/forward in Metern). */
export function panRig(rig: RigState, right: number, forward: number): RigState {
  const axes = groundAxes(rig.yaw);
  return {
    ...rig,
    x: rig.x + axes.right.x * right + axes.forward.x * forward,
    z: rig.z + axes.right.z * right + axes.forward.z * forward,
  };
}

/**
 * Verschieben durch Ziehen mit der Maus: Die Welt „klebt“ am Zeiger.
 * dxPixels/dyPixels = Mausbewegung, viewportHeight in Pixeln, fovDegrees = senkrechter Bildwinkel.
 */
export function dragPanRig(
  terrain: Terrain,
  rig: RigState,
  dxPixels: number,
  dyPixels: number,
  viewportHeight: number,
  fovDegrees: number,
): RigState {
  const metersPerPixel = (2 * rig.distance * Math.tan((fovDegrees * Math.PI) / 360)) / Math.max(1, viewportHeight);
  const pitch = pitchOf(terrain, rig);
  return panRig(rig, -dxPixels * metersPerPixel, (dyPixels * metersPerPixel) / Math.max(0.3, Math.sin(pitch)));
}

/**
 * Zoomen um den Faktor `factor` (> 1 = wegzoomen). Mit `anchor` (Geländepunkt unter dem Mauszeiger)
 * bleibt dieser Punkt ungefähr an derselben Bildposition.
 */
export function zoomRig(terrain: Terrain, rig: RigState, factor: number, anchor: { x: number; z: number } | null): RigState {
  const distance = clamp(rig.distance * factor, MIN_DISTANCE, maxDistance(terrain));
  const real = distance / rig.distance;
  let { x, z } = rig;
  if (anchor) {
    x += (anchor.x - x) * (1 - real);
    z += (anchor.z - z) * (1 - real);
  }
  return clampRig(terrain, { ...rig, x, z, distance });
}

/**
 * Glättet das aktuelle Gestell zum Ziel-Gestell hin (exponentiell, unabhängig von der Bildrate).
 * Der Abstand wird logarithmisch geglättet, damit sich Zoom gleichmäßig anfühlt.
 */
export function smoothRig(current: RigState, goal: RigState, dt: number, rate = 10): RigState {
  const f = 1 - Math.exp(-Math.max(0, dt) * rate);
  const snap = (a: number, b: number): number => (Math.abs(b - a) < 1e-4 ? b : a);
  const next: RigState = {
    x: current.x + (goal.x - current.x) * f,
    z: current.z + (goal.z - current.z) * f,
    distance: Math.exp(Math.log(current.distance) + (Math.log(goal.distance) - Math.log(current.distance)) * f),
    yaw: lerp(current.yaw, goal.yaw, f),
    pitchBias: lerp(current.pitchBias, goal.pitchBias, f),
  };
  return {
    x: snap(next.x, goal.x),
    z: snap(next.z, goal.z),
    distance: Math.abs(next.distance - goal.distance) < 1e-3 ? goal.distance : next.distance,
    yaw: snap(next.yaw, goal.yaw),
    pitchBias: snap(next.pitchBias, goal.pitchBias),
  };
}
