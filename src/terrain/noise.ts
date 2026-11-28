// Eigenes 2D-Simplex-Noise (nach Stefan Gustavson), deterministisch aus einem Seed.
// Reine Mathematik, kein Three.js, kein DOM. Zufall nur über src/core/rng.ts.
import { createRng } from '../core/rng';

/** Rauschfunktion, Werte etwa in [-1, 1]. */
export type Noise2D = (x: number, y: number) => number;

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
// Acht Gradientenrichtungen (Achsen und Diagonalen, normiert).
const D = Math.SQRT1_2;
const GRAD_X = new Float64Array([1, -1, 0, 0, D, -D, D, -D]);
const GRAD_Y = new Float64Array([0, 0, 1, -1, D, D, -D, -D]);

export function createNoise2D(seed: number): Noise2D {
  const rng = createRng(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = rng.int(0, i);
    const t = p[i]!;
    p[i] = p[j]!;
    p[j] = t;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255]!;

  const corner = (gi: number, x: number, y: number): number => {
    let t = 0.5 - x * x - y * y;
    if (t <= 0) return 0;
    t *= t;
    const g = gi & 7;
    return t * t * (GRAD_X[g]! * x + GRAD_Y[g]! * y);
  };

  return (x, y) => {
    const s = (x + y) * F2;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const t = (i + j) * G2;
    const x0 = x - (i - t);
    const y0 = y - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = 1 - i1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    const n0 = corner(perm[ii + perm[jj]!]!, x0, y0);
    const n1 = corner(perm[ii + i1 + perm[jj + j1]!]!, x1, y1);
    const n2 = corner(perm[ii + 1 + perm[jj + 1]!]!, x2, y2);
    return 70 * (n0 + n1 + n2);
  };
}

/** Fraktales Rauschen: Summe mehrerer Oktaven, normiert auf etwa [-1, 1]. */
export function fbm(noise: Noise2D, x: number, y: number, octaves: number, gain = 0.5, lacunarity = 2): number {
  let sum = 0;
  let amplitude = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let o = 0; o < octaves; o++) {
    sum += amplitude * noise(fx, fy);
    norm += amplitude;
    amplitude *= gain;
    // Oktaven leicht gegeneinander verschieben, damit keine Muster am Ursprung entstehen.
    fx = fx * lacunarity + 17.3;
    fy = fy * lacunarity - 9.1;
  }
  return sum / norm;
}

/** Grat-Rauschen: scharfe Kämme bei 1, Mulden bei 0. */
export function ridged(noise: Noise2D, x: number, y: number, octaves: number): number {
  let sum = 0;
  let amplitude = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  let weight = 1;
  for (let o = 0; o < octaves; o++) {
    // Weicher Betrag: Kämme bleiben scharf genug, haben aber keinen Knick.
    const v = noise(fx, fy);
    let r = 1 - Math.sqrt(v * v + 0.0025);
    r *= r;
    r *= weight;
    weight = Math.min(1, r * 1.5);
    sum += amplitude * r;
    norm += amplitude;
    amplitude *= 0.5;
    fx = fx * 2 + 31.7;
    fy = fy * 2 + 4.3;
  }
  return sum / norm;
}

// clamp, smoothstep und lerp liegen inzwischen in core/math.ts; hier nur noch als Durchreichung für die Terrain-Dateien.
export { clamp, lerp, smoothstep } from '../core/math';
