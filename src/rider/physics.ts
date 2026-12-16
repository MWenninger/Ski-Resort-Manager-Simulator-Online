// Fahrphysik des Fahrmodus (rein, ohne three/DOM, ohne Zufall): Arcade mit Carving, Rutschen und Sturz (Zahlen in `tuning.ts`).
// Bis zum Kantenhalt `carveGrip` carvt der Ski fast verlustfrei; zu viel Einschlag für das Tempo lässt echten Seitenschlupf stehen, der
// bremst, stürzt aber nie; `RiderState.fallen` setzt nur `fallRider` (Aufprall).
// Der Fahrer ist reine Darstellung (kein Spielzustand). `stepRider` rechnet in festen Teilschritten ≤ MAX_SUBSTEP,
// damit niedrige Bildraten nichts ändern. Richtung: Winkel in der x-z-Ebene, 0 = +x, π/2 = +z (wie `rider/start.ts`);
// steer > 0 dreht nach rechts (Winkel wächst).
import type { Id } from '../core/state';
import { clamp, clamp01, smoothstep } from '../core/math';
import { groundNormal, isRock, pisteAt, type HeightSampler, type RiderEnv, type Vec3 } from './surface';
import {
  AIR_TURN_FACTOR,
  BRAKE_DECEL,
  BRAKE_RAMP_TIME,
  BRAKE_HOLD_SPEED,
  CARVE_EFFICIENCY,
  CARVE_FULL_SPEED,
  CARVE_MIN_SPEED,
  EDGE_MARGIN,
  CARVE_CAP_OVERTURN,
  CARVE_CAP_SPEED,
  CARVE_GRIP,
  EDGE_RESPONSE,
  FALL_MAX_TIME,
  FALL_RECOVER_TIME,
  FALL_SLIDE_DECEL,
  GRAVITY,
  GRIP_DECEL,
  LIFTOFF_NORMAL_SPEED,
  MAX_EDGE_ANGLE,
  MAX_FRAME_DT,
  MAX_SPEED,
  MAX_SUBSTEP,
  OFF_PISTE_DRAG_FACTOR,
  OFF_PISTE_FRICTION,
  OFF_PISTE_GRIP_FACTOR,
  PISTE_FRICTION,
  PUSH_ACCEL,
  PUSH_MAX_SPEED,
  PUSH_RATE,
  PUSH_RESUME_MARGIN,
  ROCK_GRIP_FACTOR,
  SKID_BRAKE_DECEL,
  SKID_BRAKE_FULL_SLIP,
  SLIP_TAU,
  TUCK_DRAG,
  TUCK_GRIP_FACTOR,
  TUCK_TURN_FACTOR,
  TURN_RATE_SLOW,
  TURN_SPEED_REF,
  UPRIGHT_DRAG,
} from './tuning';

/** Eingabe eines Bildes. */
export interface RiderInput {
  /** -1 (links, A) bis 1 (rechts, D). */
  readonly steer: number;
  /** Querstellen (S). */
  readonly brake: boolean;
  /**
   * W: ab PUSH_MAX_SPEED (oder in der Luft) die Hocke, darunter am Boden Schieben mit den Stöcken (die Physik entscheidet,
   * siehe `RiderState.pushing`). Die Bremse hat Vorrang.
   */
  readonly tuck: boolean;
}

/** Zustand des Fahrers als einfache Daten (JSON-fähig). */
export interface RiderState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Richtung der Ski in der x-z-Ebene (rad, 0 = +x, π/2 = +z). */
  heading: number;
  /**
   * Kantwinkel bzw. Kurvenlage (rad, > 0 = nach rechts geneigt) aus Lenkeingabe und Tempo: atan(Querbeschleunigung / g), höchstens so
   * viel, wie die Kante hält (`CARVE_GRIP`); nur für die Darstellung.
   */
  edge: number;
  /** In der Hocke (W gehalten und nicht am Schieben). */
  tuck: boolean;
  /** Schiebt gerade mit den Stöcken (W gehalten, am Boden, Tempo unter PUSH_MAX_SPEED, keine Bremse). */
  pushing: boolean;
  /** Takt des Stockschubs 0 bis 1 (PUSH_RATE Zyklen je Sekunde); läuft nur beim Schieben, sonst 0 (Darstellung). */
  pushPhase: number;
  /** Bremst gerade (Querstellen; Signal für Schneestaub). */
  braking: boolean;
  /** Sekunden, die die Bremse schon gehalten wird (Anlauf der Bremskraft, `BRAKE_RAMP_TIME`); fehlt es, gilt 0. */
  brakeTime?: number;
  /** Am Boden (false = in der Luft). */
  grounded: boolean;
  /** Piste unter dem Fahrer (Id) oder null abseits. */
  pisteId: Id | null;
  /** Waagerechter Abstand zur Mittellinie dieser Piste (m), sonst null. */
  pisteDistance: number | null;
  /** Untergrund ist Fels (wenig Halt). */
  rock: boolean;
  /**
   * Gestürzt: nur durch `fallRider` (Aufprall auf ein Hindernis), nie durch Schwung. Solange gesetzt, rutscht der Fahrer ohne Lenkung aus; im Stand nach `FALL_RECOVER_TIME` (spätestens nach
   * `FALL_MAX_TIME`) steht er von selbst wieder auf.
   * Optional, damit ältere Zustands-Literale gültig bleiben; fehlt es, gilt false.
   */
  fallen?: boolean;
  /** Sekunden seit dem Sturz (nur solange `fallen`). */
  fallTime?: number;
}

/** Fahrer stehend auf dem Boden an (x, z), Ski in Richtung `heading`. */
export function createRider(env: RiderEnv, x: number, z: number, heading: number): RiderState {
  const state: RiderState = {
    x,
    y: 0,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    heading,
    edge: 0,
    tuck: false,
    pushing: false,
    pushPhase: 0,
    braking: false,
    grounded: true,
    pisteId: null,
    pisteDistance: null,
    rock: false,
    fallen: false,
    fallTime: 0,
  };
  clampToMap(state, env);
  state.y = env.heightAt(state.x, state.z);
  updateSurface(state, env);
  return state;
}

/** Tempo in m/s. */
export function riderSpeed(state: RiderState): number {
  return Math.hypot(state.vx, state.vy, state.vz);
}

/** Seitenschlupf: Quertempo zur Skirichtung in der Fläche (m/s, Betrag), waagerecht gerechnet. */
export function lateralSlip(state: RiderState): number {
  return Math.abs(-state.vx * Math.sin(state.heading) + state.vz * Math.cos(state.heading));
}

/** Löst einen Sturz aus (z. B. für einen harten Aufprall). Ein laufender Sturz beginnt nicht von vorn. */
export function fallRider(state: RiderState): void {
  if (state.fallen === true) return;
  state.fallen = true;
  state.fallTime = 0;
  state.tuck = false;
  state.pushing = false;
  state.pushPhase = 0;
}

/** Beendet einen Sturz sofort (Aufstehen, Zurücksetzen). */
export function standUp(state: RiderState): void {
  state.fallen = false;
  state.fallTime = 0;
}

/** Über `CARVE_CAP_SPEED` wächst der Kantenhalt mit dem Tempoquadrat: der engste Bogen (v² / Halt) bleibt so groß wie dort. */
function capFactor(speed: number): number {
  return speed > CARVE_CAP_SPEED ? (speed / CARVE_CAP_SPEED) ** 2 : 1;
}

/** Kantenhalt (m/s²) am Boden: wie viel Querbeschleunigung die Kante ohne Rutschen hält. */
export function carveGrip(state: Pick<RiderState, 'tuck' | 'rock' | 'pisteId' | 'vx' | 'vy' | 'vz'>): number {
  return (
    capFactor(Math.hypot(state.vx, state.vy, state.vz)) *
    CARVE_GRIP *
    (state.tuck ? TUCK_GRIP_FACTOR : 1) *
    (state.rock ? ROCK_GRIP_FACTOR : 1) *
    (state.pisteId === null ? OFF_PISTE_GRIP_FACTOR : 1)
  );
}

/**
 * Drehrate der Ski (rad/s) bei Tempo `speed`. Über `CARVE_CAP_SPEED` mindestens so viel, dass volles Lenken etwas mehr verlangt als
 * der (dort mitwachsende) Kantenhalt `grip`: der Bogen wird dann nicht weiter (ohne `grip`: nur die Grund-Drehrate, z. B. in der Luft).
 */
export function turnRate(speed: number, tuck: boolean, grip?: number): number {
  const base = (TURN_RATE_SLOW * TURN_SPEED_REF) / (TURN_SPEED_REF + speed) * (tuck ? TUCK_TURN_FACTOR : 1);
  if (grip === undefined || speed <= CARVE_CAP_SPEED) return base;
  return Math.max(base, (CARVE_CAP_OVERTURN * grip) / speed);
}

/**
 * Rechnet ein Bild der Länge `dt` (gedeckelt auf MAX_FRAME_DT) in gleich langen Teilschritten ≤ MAX_SUBSTEP und
 * verändert `state` direkt. Deterministisch.
 */
export function stepRider(state: RiderState, input: RiderInput, env: RiderEnv, dt: number): void {
  const frame = clamp(Number.isFinite(dt) ? dt : 0, 0, MAX_FRAME_DT);
  if (frame <= 0) return;
  const steps = Math.ceil(frame / MAX_SUBSTEP - 1e-9);
  const h = frame / steps;
  const steer = clamp(Number.isFinite(input.steer) ? input.steer : 0, -1, 1);
  for (let i = 0; i < steps; i++) {
    const fallen = state.fallen === true;
    // Gestürzt: keine Lenkung, keine Bremse, kein Schieben und keine Hocke (die Ausrutsch-Verzögerung übernimmt).
    const own: RiderInput = fallen ? FALLEN_INPUT : input;
    state.braking = own.brake;
    state.brakeTime = own.brake ? (state.brakeTime ?? 0) + h : 0;
    updateSurface(state, env);
    updatePush(state, own, h);
    if (state.grounded) groundStep(state, fallen ? 0 : steer, own, env, h);
    else airStep(state, fallen ? 0 : steer, env, h);
    if (fallen) updateFall(state, h);
    clampToMap(state, env);
    if (state.grounded) state.y = env.heightAt(state.x, state.z);
  }
  updateSurface(state, env);
}

const FALLEN_INPUT: RiderInput = { steer: 0, brake: false, tuck: false };

/**
 * Sturz weiterzählen; nach FALL_RECOVER_TIME im Stand aufstehen (an derselben Stelle, Ski wie zuletzt), spätestens nach FALL_MAX_TIME
 * auch im Rutschen (sehr steiler Fels).
 */
function updateFall(state: RiderState, h: number): void {
  const time = (state.fallTime ?? 0) + h;
  state.fallTime = time;
  if (!state.grounded) return;
  if ((time >= FALL_RECOVER_TIME && riderSpeed(state) === 0) || time >= FALL_MAX_TIME) standUp(state);
}

/**
 * Entscheidet, was W bedeutet: am Boden, ohne Bremse und unter PUSH_MAX_SPEED Schieben mit den Stöcken, sonst Hocke. Wer schon in
 * der Hocke ist, schiebt erst unter PUSH_MAX_SPEED − PUSH_RESUME_MARGIN wieder. Der Takt läuft nur beim Schieben.
 */
function updatePush(state: RiderState, input: RiderInput, h: number): void {
  const limit = state.tuck ? PUSH_MAX_SPEED - PUSH_RESUME_MARGIN : PUSH_MAX_SPEED;
  const pushing = input.tuck && !input.brake && state.grounded && riderSpeed(state) < limit;
  state.pushing = pushing;
  state.tuck = input.tuck && !pushing;
  state.pushPhase = pushing ? (state.pushPhase + PUSH_RATE * h) % 1 : 0;
}

/** Piste und Fels unter dem Fahrer übernehmen. */
function updateSurface(state: RiderState, env: RiderEnv): void {
  const hit = pisteAt(env.pistes, state.x, state.z);
  state.pisteId = hit ? hit.piste.id : null;
  state.pisteDistance = hit ? hit.distance : null;
  state.rock = isRock(env.terrain, state.x, state.z);
}

/** Waagerechte Skirichtung, auf die Fläche mit Normale `n` gelegt (Einheitsvektor). */
function skiDirection(heading: number, n: Vec3): Vec3 {
  const hx = Math.cos(heading);
  const hz = Math.sin(heading);
  // Höhe so wählen, dass der Vektor in der Fläche liegt: n·s = 0.
  const sy = -(n.x * hx + n.z * hz) / n.y;
  const len = Math.hypot(hx, sy, hz);
  return { x: hx / len, y: sy / len, z: hz / len };
}

/** Kreuzprodukt a × b. */
function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** Betrag von `v` um höchstens `amount` Richtung 0 verringern. */
function shrink(v: number, amount: number): number {
  if (v > amount) return v - amount;
  if (v < -amount) return v + amount;
  return 0;
}

function dragCoefficient(state: RiderState): number {
  const base = state.tuck ? TUCK_DRAG : UPRIGHT_DRAG;
  return state.pisteId === null ? base * OFF_PISTE_DRAG_FACTOR : base;
}

function followEdge(state: RiderState, target: number, h: number): void {
  state.edge += (target - state.edge) * (1 - Math.exp(-EDGE_RESPONSE * h));
}

function groundStep(state: RiderState, steer: number, input: RiderInput, env: RiderEnv, h: number): void {
  const heightAt: HeightSampler = env.heightAt;
  const n = groundNormal(heightAt, state.x, state.z);
  const speed0 = riderSpeed(state);

  // Lenken: Drehrate fällt mit dem Tempo; im Stand dreht man auf der Stelle.
  const omega = steer * turnRate(speed0, state.tuck, carveGrip(state));
  state.heading += omega * h;

  const s = skiDirection(state.heading, n);
  // Rechts der Ski in der Fläche: s × n (bei ebener Fläche (-sin, 0, cos) wie `rightOf`).
  const r = cross(s, n);

  // Hangabtrieb: Schwerkraft ohne Anteil senkrecht zur Fläche.
  const gn = -GRAVITY * n.y;
  let vx = state.vx + (0 - gn * n.x) * h;
  let vy = state.vy + (-GRAVITY - gn * n.y) * h;
  let vz = state.vz + (0 - gn * n.z) * h;

  // Zerlegen in Längs- (Ski) und Querrichtung; Anteil senkrecht zur Fläche fällt weg.
  const v: Vec3 = { x: vx, y: vy, z: vz };
  const along = dot(v, s);
  const lateral = dot(v, r);
  const fallen = state.fallen === true;
  let along2: number;
  let lateral2: number;
  if (along < 0) {
    // Rückwärts über die Skienden rutscht man nicht: wie quer gehalten (bergauf ausrollen und stehen bleiben).
    const grip = GRIP_DECEL * (state.rock ? ROCK_GRIP_FACTOR : 1) * h;
    along2 = shrink(along, grip);
    lateral2 = shrink(lateral, grip);
  } else {
    // Carven: bis zum Kantenhalt wird die Querfahrt fast verlustfrei in Fahrt längs der Ski umgelenkt.
    const hold = carveGrip(state) * h;
    const held = shrink(lateral, hold);
    const efficiency = input.brake || fallen ? 0 : CARVE_EFFICIENCY * smoothstep(CARVE_MIN_SPEED, CARVE_FULL_SPEED, along);
    along2 = Math.sqrt(along * along + efficiency * (lateral * lateral - held * held));
    // Rutschen: was die Kante nicht hält, bleibt als Seitenschlupf und klingt mit SLIP_TAU ab (Energie geht verloren).
    const tau = SLIP_TAU / (state.rock ? ROCK_GRIP_FACTOR : 1);
    lateral2 = held * Math.exp(-h / tau);
  }
  vx = along2 * s.x + lateral2 * r.x;
  vy = along2 * s.y + lateral2 * r.y;
  vz = along2 * s.z + lateral2 * r.z;

  // Gleitreibung, Luftwiderstand, Bremse, Rutschen und Ausrutschen nach dem Sturz verringern das Tempo (nie unter 0).
  let speed = Math.hypot(vx, vy, vz);
  if (speed > 0) {
    const friction = (state.pisteId === null ? OFF_PISTE_FRICTION : PISTE_FRICTION) * GRAVITY * n.y;
    const skid = clamp01(Math.abs(lateral2) / speed / SKID_BRAKE_FULL_SLIP) * SKID_BRAKE_DECEL;
    const decel =
      friction +
      dragCoefficient(state) * speed * speed +
      (input.brake ? BRAKE_DECEL * smoothstep(0, BRAKE_RAMP_TIME, state.brakeTime ?? 0) : 0) +
      (fallen ? FALL_SLIDE_DECEL : skid);
    let next = Math.min(Math.max(0, speed - decel * h), MAX_SPEED);
    if ((input.brake || fallen) && next < BRAKE_HOLD_SPEED) next = 0;
    const f = next / speed;
    vx *= f;
    vy *= f;
    vz *= f;
    lateral2 *= f;
    speed = next;
  }

  // Überdrehen rutscht und bremst (Seitenschlupf oben), stürzt aber nie: Sturz nur durch Aufprall (`fallRider` von außen).

  // Schieben mit den Stöcken: Beschleunigung längs der Ski, nimmt mit dem Längstempo bis PUSH_MAX_SPEED auf 0 ab.
  if (state.pushing) {
    const a = vx * s.x + vy * s.y + vz * s.z;
    const add = PUSH_ACCEL * clamp01(1 - a / PUSH_MAX_SPEED) * h;
    vx += add * s.x;
    vy += add * s.y;
    vz += add * s.z;
  }

  // Bewegen.
  state.x += vx * h;
  state.y += vy * h;
  state.z += vz * h;

  // Neue Bodenfläche: wegfliegen (Kuppe) oder an die Fläche anlegen, Tempo bleibt.
  const n2 = groundNormal(heightAt, state.x, state.z);
  const away = vx * n2.x + vy * n2.y + vz * n2.z;
  if (away > LIFTOFF_NORMAL_SPEED) {
    state.grounded = false;
    state.y = Math.max(state.y, heightAt(state.x, state.z));
  } else {
    const before = Math.hypot(vx, vy, vz);
    vx -= away * n2.x;
    vy -= away * n2.y;
    vz -= away * n2.z;
    const after = Math.hypot(vx, vy, vz);
    if (after > 1e-9) {
      const f = before / after;
      vx *= f;
      vy *= f;
      vz *= f;
    }
  }
  state.vx = vx;
  state.vy = vy;
  state.vz = vz;

  // Kantwinkel aus Lenkeingabe und Tempo: geforderte Querbeschleunigung, höchstens der Kantenhalt (Darstellung); gestürzt flach.
  const demand = Math.min(Math.abs(along2 * omega), carveGrip(state));
  const target = state.fallen === true ? 0 : clamp(Math.sign(omega) * Math.atan2(demand, GRAVITY), -MAX_EDGE_ANGLE, MAX_EDGE_ANGLE);
  followEdge(state, target, h);
}

function airStep(state: RiderState, steer: number, env: RiderEnv, h: number): void {
  const speed0 = riderSpeed(state);
  state.heading += steer * turnRate(speed0, state.tuck) * AIR_TURN_FACTOR * h;
  // Ballistisch mit Luftwiderstand.
  state.vy -= GRAVITY * h;
  const speed = riderSpeed(state);
  if (speed > 0) {
    const next = Math.max(0, speed - dragCoefficient(state) * speed * speed * h);
    const f = next / speed;
    state.vx *= f;
    state.vy *= f;
    state.vz *= f;
  }
  state.x += state.vx * h;
  state.y += state.vy * h;
  state.z += state.vz * h;
  followEdge(state, 0, h);

  const ground = env.heightAt(state.x, state.z);
  if (state.y <= ground) {
    // Landung: Anteil in den Boden geht verloren, der Rest fährt weiter (kein Sturz). Auch der Anteil quer zu den Ski (schräg gelandet,
    // in der Luft gedreht, quer zum Hang gelandet) wird beim Aufsetzen geschluckt: er kostet Tempo, löst aber keinen Sturz aus; Stürze
    // kommen nur aus zu harten Schwüngen am Boden.
    state.y = ground;
    state.grounded = true;
    const n = groundNormal(env.heightAt, state.x, state.z);
    const into = state.vx * n.x + state.vy * n.y + state.vz * n.z;
    if (into < 0) {
      state.vx -= into * n.x;
      state.vy -= into * n.y;
      state.vz -= into * n.z;
    }
    const r = cross(skiDirection(state.heading, n), n);
    const lateral = state.vx * r.x + state.vy * r.y + state.vz * r.z;
    state.vx -= lateral * r.x;
    state.vy -= lateral * r.y;
    state.vz -= lateral * r.z;
  }
}

/** Am Kartenrand festhalten; Geschwindigkeit nach außen löschen. */
function clampToMap(state: RiderState, env: RiderEnv): void {
  const maxX = env.terrain.width / 2 - EDGE_MARGIN;
  const maxZ = env.terrain.depth / 2 - EDGE_MARGIN;
  if (state.x > maxX) {
    state.x = maxX;
    if (state.vx > 0) state.vx = 0;
  } else if (state.x < -maxX) {
    state.x = -maxX;
    if (state.vx < 0) state.vx = 0;
  }
  if (state.z > maxZ) {
    state.z = maxZ;
    if (state.vz > 0) state.vz = 0;
  } else if (state.z < -maxZ) {
    state.z = -maxZ;
    if (state.vz < 0) state.vz = 0;
  }
}
