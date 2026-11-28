// Seed-Zufall (Mulberry32). Einzige erlaubte Zufallsquelle im Spiel; nie Math.random().
// Der Zustand liegt in einem Halter-Objekt. Für die Simulation ist das der GameState
// (Feld rngState), damit ein geladener Spielstand genauso weiterläuft.

export interface RngHolder {
  rngState: number;
}

export class Rng {
  constructor(private readonly holder: RngHolder) {}

  /** Gleichverteilt in [0, 1). */
  next(): number {
    this.holder.rngState = (this.holder.rngState + 0x6d2b79f5) | 0;
    let t = this.holder.rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Gleichverteilt in [min, max). */
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** Ganze Zahl in [min, max] (beide eingeschlossen). */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** true mit Wahrscheinlichkeit p. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** Zufälliges Element; wirft bei leerem Array. */
  pick<T>(items: readonly T[]): T {
    const item = items[Math.floor(this.next() * items.length)];
    if (item === undefined) throw new Error('Rng.pick: leeres Array');
    return item;
  }
}

/** Eigenständiger Zufall aus einem Seed, z. B. für die Berg-Erzeugung. */
export function createRng(seed: number): Rng {
  return new Rng({ rngState: seed | 0 });
}

/** Leitet aus einem Seed einen unabhängigen Seed für einen Zweck ab (z. B. 'trees'). */
export function deriveSeed(seed: number, salt: string): number {
  let h = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < salt.length; i++) {
    h ^= salt.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  return h | 0;
}
