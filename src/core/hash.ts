// Fester Pseudo-Zufall aus einer Id (FNV-1a plus Durchmischung): für Eigenschaften, die sich
// aus der Id ableiten (Spur auf der Piste, Grundtempo) und deshalb nicht gespeichert werden müssen.

/** Gleichverteilt in [0, 1), immer gleich für dieselbe Id und denselben Zweck. */
export function hashUnit(id: string, salt: string): number {
  let h = 0x811c9dc5;
  const text = `${salt}:${id}`;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Wie `hashUnit`, aber für Zahlen (ohne Zeichenkette je Aufruf: für Partikel und Flocken in heißen Schleifen): gleichverteilt in
 * [0, 1), immer gleich für dieselbe Zahl `n` und denselben Zweck `salt`.
 */
export function hashUnitNumber(n: number, salt: number): number {
  let h = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((salt | 0) + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
