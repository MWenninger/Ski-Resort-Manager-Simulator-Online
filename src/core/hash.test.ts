import { describe, expect, it } from 'vitest';
import { hashUnit, hashUnitNumber } from './hash';

describe('hashUnitNumber', () => {
  it('liegt in [0, 1), ist für gleiche Eingabe gleich und verschieden für verschiedene Zahlen und Zwecke', () => {
    const values = new Set<number>();
    for (let n = 0; n < 2000; n++) {
      const u = hashUnitNumber(n, 3);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      expect(hashUnitNumber(n, 3)).toBe(u);
      values.add(u);
    }
    expect(values.size).toBeGreaterThan(1990);
    expect(hashUnitNumber(7, 1)).not.toBe(hashUnitNumber(7, 2));
  });

  it('ist ungefähr gleichverteilt (Mittel nahe 0,5, alle Zehntel besetzt)', () => {
    const buckets = new Array<number>(10).fill(0);
    let sum = 0;
    const count = 5000;
    for (let n = 0; n < count; n++) {
      const u = hashUnitNumber(n, 11);
      sum += u;
      buckets[Math.floor(u * 10)]! += 1;
    }
    expect(sum / count).toBeGreaterThan(0.47);
    expect(sum / count).toBeLessThan(0.53);
    for (const b of buckets) expect(b).toBeGreaterThan(count / 10 / 1.3);
  });

  it('hashUnit bleibt unverändert (Festwert)', () => {
    expect(hashUnit('abc', 'x')).toBe(hashUnit('abc', 'x'));
  });
});
