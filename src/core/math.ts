// Gemeinsame reine Zahlenhilfen. Die Formeln sind bitgleich zu den früheren lokalen Kopien
// (`terrain/noise.ts`, `camera/rig.ts`, `skiers/*-flow.ts`, `render/atmosphere-model.ts`); die Gleitkommafolge darf sich nicht ändern.

/** Begrenzt `v` auf [min, max] (setzt min ≤ max voraus); NaN bleibt NaN. */
export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Begrenzt `v` auf [0, 1]. */
export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Weicher Übergang 0 → 1 zwischen `edge0` und `edge1` (wie GLSL `smoothstep`). */
export function smoothstep(edge0: number, edge1: number, v: number): number {
  const t = clamp((v - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Lineare Mischung `a + (b − a) · t` (nicht `a·(1−t) + b·t`: bei t = 1 liefert sie nicht immer genau b). */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
