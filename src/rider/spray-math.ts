// Reine Rechnung zum Schneestaub des Fahrmodus (ohne three/DOM, ohne `Math.random`): Partikelpool, Auslösung beim Bremsen (Querstellen)
// (nach vorn-außen), Carven (seitlich hinter dem Kantenski) und im Tiefschnee, Flug, Fall und Verblassen. Zufall deterministisch
// über `hashUnitNumber` (`core/hash.ts`). Nichts wird je Bild zugeteilt (feste Puffer, vorbelegte Auslösungen). Auf Fels und Straße
// entsteht kein Staub (`onSnow` des Aufrufers). Die Zeichnung (Punkte, weiche Scheibe als Textur) steht in `spray-render.ts`.
import { clamp, clamp01, smoothstep } from '../core/math';
import { hashUnitNumber } from '../core/hash';
import { riderSpeed, type RiderState } from './physics';
import { skidTarget } from './ski-state';
import { isPowder } from './snow';
import { SKI_HALF_SPACING } from './trail-math';

/** Größte Zahl Partikel, für die die Puffer angelegt werden (Qualität „hoch“, `sprayMax` in `app/settings.ts`). */
export const SPRAY_MAX_PARTICLES = 400;

/** Lebensdauer eines Partikels (s): im Mittel 0,8. */
export const SPRAY_LIFE_MIN = 0.6;
export const SPRAY_LIFE_MAX = 1.0;
/** Fallbeschleunigung der Partikel (m/s²): kleiner als g, weil Schneestaub in der Luft schwebt. */
export const SPRAY_GRAVITY = 3.5;
/** Luftbremse der Partikel (1/s): ihr Tempo fällt mit exp(−DRAG · t). */
export const SPRAY_DRAG = 1.5;
/** Anteil der Fahrertempos, den ein Partikel beim Entstehen mitbekommt. */
export const SPRAY_INHERIT = 0.45;
/** Rate-Faktor: die Zahlen unten gelten für 150 Partikel; sonst im Verhältnis der Kapazität. */
export const SPRAY_BASE_CAPACITY = 150;
/** Höchstens so viele Partikel entstehen in einem Bild (Deckel gegen Sprünge der Bildzeit). */
export const SPRAY_MAX_SPAWN_PER_FRAME = 40;

/**
 * Hartes Bremsen: ab `HARD_BRAKE_FROM` m/s wächst die Wucht bis `HARD_BRAKE_FULL` (weich dazwischen). Der Staubschwall wird dichter
 * (`HARD_BRAKE_RATE` × Härte mehr Partikel), fliegt weiter und höher und bleibt länger in der Luft (Faktoren je Wert unten).
 */
export const HARD_BRAKE_FROM = 7;
export const HARD_BRAKE_FULL = 16;
export const HARD_BRAKE_RATE = 1;
export const HARD_BRAKE_SIDE = 0.9;
export const HARD_BRAKE_UP = 0.7;
export const HARD_BRAKE_FORWARD = 0.5;
export const HARD_BRAKE_LIFE = 0.5;

/** Härte des Bremsens 0 … 1 aus dem Tempo (m/s); 0 unter `HARD_BRAKE_FROM`. */
export function hardBrake(speed: number): number {
  return smoothstep(HARD_BRAKE_FROM, HARD_BRAKE_FULL, speed);
}

/** Art der Auslösung. */
export type SprayKind = 'brake' | 'carve' | 'powder';
export const SPRAY_KINDS: readonly SprayKind[] = ['brake', 'carve', 'powder'];
const KIND_BRAKE = 0;
const KIND_CARVE = 1;
const KIND_POWDER = 2;

/** Kantwinkel ab dem Carven Staub aufwirbelt (|edge|, rad) und Mindesttempo (m/s). */
export const SPRAY_CARVE_EDGE = 0.5;
export const SPRAY_CARVE_SPEED = 6;
/** Mindesttempo für Bremsstaub und für die Pulverwolke (m/s). */
export const SPRAY_BRAKE_SPEED = 2;
export const SPRAY_POWDER_SPEED = 3;

/** Eine Auslösung: Art und Rate (Partikel je Sekunde bei 150 Partikeln Kapazität). */
export interface SprayEmission {
  kind: SprayKind;
  rate: number;
}

/** Vorbelegte Auslösungen für `sprayEmissionsInto` (höchstens eine je Art). */
export function createEmissionBuffer(): SprayEmission[] {
  return [
    { kind: 'brake', rate: 0 },
    { kind: 'carve', rate: 0 },
    { kind: 'powder', rate: 0 },
  ];
}

/**
 * Was löst dieser Zustand aus? Schreibt die Auslösungen vorn in `out` (aus `createEmissionBuffer`) und liefert ihre Zahl; mehrere
 * Arten können zugleich auftreten (Bremsen im Tiefschnee). Überdrehen (Rutschen ohne Bremse) verstärkt den Carve-Staub.
 */
export function sprayEmissionsInto(state: RiderState, out: SprayEmission[]): number {
  if (!state.grounded) return 0;
  const speed = riderSpeed(state);
  let n = 0;
  if (state.braking && speed > SPRAY_BRAKE_SPEED) n = put(out, n, 'brake', (50 + 6 * speed) * (1 + HARD_BRAKE_RATE * hardBrake(speed)));
  const edge = Math.abs(state.edge);
  if (edge > SPRAY_CARVE_EDGE && speed > SPRAY_CARVE_SPEED) {
    n = put(out, n, 'carve', (18 + 2 * speed + 40 * clamp01((edge - SPRAY_CARVE_EDGE) / 0.5)) * (1 + 0.8 * skidTarget(state)));
  }
  if (isPowder(state) && speed > SPRAY_POWDER_SPEED) n = put(out, n, 'powder', 35 + 4 * speed);
  return n;
}

function put(out: SprayEmission[], n: number, kind: SprayKind, rate: number): number {
  const slot = out[n]!;
  slot.kind = kind;
  slot.rate = rate;
  return n + 1;
}

/** Wie `sprayEmissionsInto`, aber als neue Liste (für Tests und Anzeigen; nicht für die Bildschleife). */
export function sprayEmissions(state: RiderState): SprayEmission[] {
  const buffer = createEmissionBuffer();
  const n = sprayEmissionsInto(state, buffer);
  return buffer.slice(0, n).map((e) => ({ ...e }));
}

/** Pool der Partikel: dicht gepackt in `0 … count − 1`, ein toter Partikel wird durch den letzten ersetzt. */
export class SprayPool {
  capacity: number;
  count = 0;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  /** Zähler der Zufallsfolge (Teil des Zufallsschlüssels, damit jeder Partikel anders ausfällt). */
  private serial = 0;
  /** Reste der Auslösung je Art (Index `KIND_*`), Flags der im Bild aktiven Arten und der Auslösepuffer: feste Felder. */
  private readonly carry = new Float64Array(3);
  private readonly active = new Uint8Array(3);
  private readonly emissions = createEmissionBuffer();

  constructor(readonly maxCapacity: number, capacity = maxCapacity) {
    this.capacity = Math.min(capacity, maxCapacity);
    this.px = new Float32Array(maxCapacity);
    this.py = new Float32Array(maxCapacity);
    this.pz = new Float32Array(maxCapacity);
    this.vx = new Float32Array(maxCapacity);
    this.vy = new Float32Array(maxCapacity);
    this.vz = new Float32Array(maxCapacity);
    this.age = new Float32Array(maxCapacity);
    this.life = new Float32Array(maxCapacity);
  }

  /** Leert den Pool; neue Kapazität optional. */
  reset(capacity = this.capacity): void {
    this.capacity = Math.min(Math.max(0, capacity), this.maxCapacity);
    this.count = 0;
    this.carry.fill(0);
  }

  private unit(salt: number): number {
    return hashUnitNumber(this.serial, salt);
  }

  /**
   * Neuer Partikel an den Skiern des Fahrers; Ort, Richtung und Wucht nach Art. Koordinaten: `along` längs der Ski (vorn positiv),
   * `across` quer (rechts positiv, die Seite, zu der man bei wachsendem Winkel dreht).
   */
  spawn(kind: SprayKind, state: RiderState): void {
    if (this.count >= this.capacity) return;
    this.serial += 1;
    const i = this.count++;
    const speed = riderSpeed(state);
    const fx = Math.cos(state.heading);
    const fz = Math.sin(state.heading);
    const rx = -fz;
    const rz = fx;
    const a = this.unit(0);
    const b = this.unit(1);
    const c = this.unit(2);
    const d = this.unit(3);
    let side: number;
    let sideSpeed: number;
    let up: number;
    let alongSpeed: number;
    let along: number;
    let across: number;
    let lift: number;
    let lifeScale = 1;
    if (kind === 'brake') {
      // Schleuderbremse (Ski quer): die Kanten schieben den Schnee talwärts (in Fahrtrichtung, mit dem Tempo kräftiger) und seitlich
      // heraus; er entsteht über die ganze Skilänge quer zur Fahrt (halbe Länge ~0,85 m).
      // Hartes Bremsen: kräftiger, höher, weiter und länger als das normale Bremsen.
      const hard = hardBrake(speed);
      side = a < 0.5 ? -1 : 1;
      sideSpeed = (1.5 + 3 * b + 0.2 * speed) * (1 + HARD_BRAKE_SIDE * hard);
      up = (1.4 + 2.2 * c + 0.08 * speed) * (1 + HARD_BRAKE_UP * hard);
      alongSpeed = (1 + 0.22 * speed + 1.5 * d) * (1 + HARD_BRAKE_FORWARD * hard);
      along = 0.15 + 0.5 * d;
      across = side * (0.1 + 0.75 * c);
      lift = 0.12;
      lifeScale = 1 + HARD_BRAKE_LIFE * hard;
    } else if (kind === 'carve') {
      // Kurve: Der Staub fliegt vom Kantenski, dem äußeren (bei Neigung nach rechts dem linken), seitlich nach außen und etwas zurück.
      side = state.edge > 0 ? -1 : 1;
      sideSpeed = 2.2 + 3.5 * b + 0.2 * speed;
      up = 0.8 + 1.6 * c;
      alongSpeed = -0.6 * d;
      along = -(0.4 + 0.6 * d);
      across = side * (SKI_HALF_SPACING + 0.05 * c);
      lift = 0.08;
    } else {
      // Pulverwolke: mehr Wucht nach oben, breiter gestreut, hinter dem Fahrer.
      side = a < 0.5 ? -1 : 1;
      sideSpeed = 1 + 3 * b;
      up = 2.5 + 3.5 * c;
      alongSpeed = 0;
      along = -0.8 * (0.5 + d);
      across = (d - 0.5) * 0.5;
      lift = 0.3;
    }
    this.px[i] = state.x + fx * along + rx * across;
    this.py[i] = state.y + lift;
    this.pz[i] = state.z + fz * along + rz * across;
    this.vx[i] = state.vx * SPRAY_INHERIT + rx * side * sideSpeed + fx * alongSpeed;
    this.vy[i] = state.vy * SPRAY_INHERIT + up;
    this.vz[i] = state.vz * SPRAY_INHERIT + rz * side * sideSpeed + fz * alongSpeed;
    this.age[i] = 0;
    this.life[i] = (SPRAY_LIFE_MIN + (SPRAY_LIFE_MAX - SPRAY_LIFE_MIN) * this.unit(4)) * lifeScale;
  }

  /**
   * Löst für diesen Zustand Partikel aus (Rate × Zeit, Reste bleiben erhalten); liefert die Zahl neuer Partikel. `snow` = false
   * (Fels, Straße) löst nichts aus.
   */
  emit(state: RiderState, dt: number, snow = true): number {
    if (this.capacity <= 0 || !(dt > 0)) return 0;
    this.active.fill(0);
    const scale = this.capacity / SPRAY_BASE_CAPACITY;
    let spawned = 0;
    const n = snow ? sprayEmissionsInto(state, this.emissions) : 0;
    for (let e = 0; e < n; e++) {
      const emission = this.emissions[e]!;
      const k = emission.kind === 'brake' ? KIND_BRAKE : emission.kind === 'carve' ? KIND_CARVE : KIND_POWDER;
      this.active[k] = 1;
      this.carry[k]! += emission.rate * scale * dt;
      while (this.carry[k]! >= 1 && spawned < SPRAY_MAX_SPAWN_PER_FRAME) {
        this.carry[k]! -= 1;
        spawned += 1;
        this.spawn(emission.kind, state);
      }
      // Deckel erreicht oder Pool voll: Rest nicht ansammeln.
      this.carry[k] = Math.min(this.carry[k]!, 1);
    }
    for (let k = 0; k < 3; k++) if (this.active[k] === 0) this.carry[k] = 0;
    return spawned;
  }

  /** Bewegt alle Partikel um `dt` (Fall, Luftbremse), entfernt abgelaufene. */
  step(dt: number): void {
    const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    if (step <= 0) return;
    const drag = Math.exp(-SPRAY_DRAG * step);
    let i = 0;
    while (i < this.count) {
      this.age[i]! += step;
      if (this.age[i]! >= this.life[i]!) {
        this.removeAt(i);
        continue;
      }
      this.vx[i] = this.vx[i]! * drag;
      this.vz[i] = this.vz[i]! * drag;
      this.vy[i] = this.vy[i]! * drag - SPRAY_GRAVITY * step;
      this.px[i]! += this.vx[i]! * step;
      this.py[i]! += this.vy[i]! * step;
      this.pz[i]! += this.vz[i]! * step;
      i += 1;
    }
  }

  private removeAt(i: number): void {
    const last = this.count - 1;
    if (i !== last) {
      this.px[i] = this.px[last]!;
      this.py[i] = this.py[last]!;
      this.pz[i] = this.pz[last]!;
      this.vx[i] = this.vx[last]!;
      this.vy[i] = this.vy[last]!;
      this.vz[i] = this.vz[last]!;
      this.age[i] = this.age[last]!;
      this.life[i] = this.life[last]!;
    }
    this.count = last;
  }

  /** Sichtbarkeit eines Partikels 0 … 1: kurz einblenden, dann bis zum Ende der Lebensdauer verblassen. */
  alpha(i: number): number {
    const t = clamp01(this.age[i]! / this.life[i]!);
    return clamp01(t / 0.1) * (1 - t) * (1 - t);
  }
}

/** Pixel (RGBA, 8 Bit) einer weichen runden Scheibe, `size` × `size`: Weiß, Alpha fällt zum Rand glatt auf 0 (Punktsprite). */
export function softDiscPixels(size: number): Uint8Array {
  const n = Math.max(2, Math.floor(size));
  const data = new Uint8Array(n * n * 4);
  const mid = (n - 1) / 2;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(x - mid, y - mid) / (n / 2);
      const t = clamp01(1 - r);
      const alpha = t * t * (3 - 2 * t);
      const o = (y * n + x) * 4;
      data[o] = 255;
      data[o + 1] = 255;
      data[o + 2] = 255;
      data[o + 3] = Math.round(alpha * 255);
    }
  }
  return data;
}
