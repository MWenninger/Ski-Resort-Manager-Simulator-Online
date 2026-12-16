// Atemhauch im Stand (rein, ohne three/DOM, ohne `Math.random`): Steht der Fahrer still (Stand, kein Sturz, kein Lift),
// atmet er in Abständen eine kleine Wolke aus: wenige weiche Partikel vor dem Mund, die langsam nach vorn und oben treiben,
// sich verteilen und verblassen. Zufall deterministisch über `hashUnitNumber` (`core/hash.ts`). Die Zeichnung steht in `breath-render.ts`.
import { clamp, clamp01 } from '../core/math';
import { hashUnitNumber } from '../core/hash';

/** Als Stand gilt Tempo unter diesem Wert (m/s). */
export const BREATH_MAX_SPEED = 0.8;
/** Abstand der Atemzüge (s) und Wartezeit bis zum ersten nach dem Anhalten (s). */
export const BREATH_PERIOD = 3.2;
export const BREATH_FIRST_DELAY = 0.8;
/** Partikel je Atemzug, Lebensdauer (s), Luftbremse (1/s), Auftrieb (m/s²). */
export const BREATH_PUFF_PARTICLES = 4;
export const BREATH_LIFE_MIN = 1.1;
export const BREATH_LIFE_MAX = 1.7;
export const BREATH_DRAG = 1.6;
export const BREATH_RISE = 0.12;
/** Größte Zahl Partikel, für die die Puffer angelegt werden, und je Stufe (niedrig: keine). */
export const BREATH_MAX_PARTICLES = 12;
export const BREATH_PARTICLES: Readonly<Record<'low' | 'medium' | 'high', number>> = { low: 0, medium: 8, high: 12 };

/** Ist der Fahrer in der Haltung, in der er sichtbar ausatmet (steht, am Boden, nicht gestürzt, nicht im Lift)? */
export function isBreathing(speed: number, grounded: boolean, fallen: boolean, riding: boolean): boolean {
  return !riding && !fallen && grounded && speed < BREATH_MAX_SPEED;
}

/** Pool der Atem-Partikel: dicht gepackt, ein toter Partikel wird durch den letzten ersetzt. */
export class BreathPool {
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
  /** Sekunden bis zum nächsten Atemzug. */
  timer = BREATH_FIRST_DELAY;
  private serial = 0;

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

  reset(capacity = this.capacity): void {
    this.capacity = Math.min(Math.max(0, capacity), this.maxCapacity);
    this.count = 0;
    this.timer = BREATH_FIRST_DELAY;
  }

  /**
   * Ein Bild: bewegt die Partikel um `dt`, zählt bei `breathing` den Atemtakt und löst am Mund (mx, my, mz) in Blickrichtung (dx, dy, dz,
   * Einheitsvektor) einen Atemzug aus. Außerhalb der Haltung läuft der Takt zurück auf die Anfangswartezeit.
   */
  update(dt: number, breathing: boolean, mx: number, my: number, mz: number, dx: number, dy: number, dz: number): void {
    const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    this.step(step);
    if (this.capacity <= 0) return;
    if (!breathing) {
      this.timer = BREATH_FIRST_DELAY;
      return;
    }
    this.timer -= step;
    if (this.timer > 0) return;
    this.timer += BREATH_PERIOD;
    for (let k = 0; k < BREATH_PUFF_PARTICLES; k++) this.spawn(mx, my, mz, dx, dy, dz);
  }

  private unit(salt: number): number {
    return hashUnitNumber(this.serial, salt);
  }

  private spawn(mx: number, my: number, mz: number, dx: number, dy: number, dz: number): void {
    if (this.count >= this.capacity) return;
    this.serial += 1;
    const i = this.count++;
    const forward = 0.35 + 0.35 * this.unit(0);
    const upward = 0.08 + 0.12 * this.unit(1);
    const sideA = (this.unit(2) - 0.5) * 0.3;
    const sideB = (this.unit(3) - 0.5) * 0.15;
    // Querrichtung waagerecht zur Blickrichtung.
    const rx = -dz;
    const rz = dx;
    const rl = Math.hypot(rx, rz) || 1;
    const spread = 0.04 * this.unit(5);
    this.px[i] = mx + dx * spread;
    this.py[i] = my + dy * spread;
    this.pz[i] = mz + dz * spread;
    this.vx[i] = dx * forward + (rx / rl) * sideA;
    this.vy[i] = dy * forward + upward + sideB;
    this.vz[i] = dz * forward + (rz / rl) * sideA;
    this.age[i] = 0;
    this.life[i] = BREATH_LIFE_MIN + (BREATH_LIFE_MAX - BREATH_LIFE_MIN) * this.unit(4);
  }

  private step(dt: number): void {
    if (dt <= 0) return;
    const drag = Math.exp(-BREATH_DRAG * dt);
    let i = 0;
    while (i < this.count) {
      this.age[i]! += dt;
      if (this.age[i]! >= this.life[i]!) {
        this.removeAt(i);
        continue;
      }
      this.vx[i] = this.vx[i]! * drag;
      this.vz[i] = this.vz[i]! * drag;
      this.vy[i] = this.vy[i]! * drag + BREATH_RISE * dt;
      this.px[i]! += this.vx[i]! * dt;
      this.py[i]! += this.vy[i]! * dt;
      this.pz[i]! += this.vz[i]! * dt;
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

  /** Sichtbarkeit 0 … 1: schnell einblenden, dann langsam verblassen. */
  alpha(i: number): number {
    const t = clamp01(this.age[i]! / this.life[i]!);
    return clamp01(t / 0.15) * (1 - t) * (1 - t);
  }
}
