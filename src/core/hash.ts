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
