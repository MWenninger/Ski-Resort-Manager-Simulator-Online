import { describe, expect, it } from 'vitest';
import { BREATH_FIRST_DELAY, BREATH_LIFE_MAX, BREATH_MAX_PARTICLES, BREATH_PARTICLES, BREATH_PERIOD, BREATH_PUFF_PARTICLES, BreathPool, isBreathing } from './breath-math';

function run(pool: BreathPool, seconds: number, breathing = true): void {
  for (let t = 0; t < seconds; t += 1 / 60) pool.update(1 / 60, breathing, 1, 1.6, 2, 1, 0, 0);
}

describe('Atemhauch', () => {
  it('nur im Stand am Boden, nicht gestürzt und nicht im Lift', () => {
    expect(isBreathing(0.2, true, false, false)).toBe(true);
    expect(isBreathing(3, true, false, false)).toBe(false);
    expect(isBreathing(0, false, false, false)).toBe(false);
    expect(isBreathing(0, true, true, false)).toBe(false);
    expect(isBreathing(0, true, false, true)).toBe(false);
  });

  it('der erste Atemzug kommt nach der Anfangswartezeit, danach im festen Takt', () => {
    const pool = new BreathPool(BREATH_MAX_PARTICLES);
    run(pool, BREATH_FIRST_DELAY - 0.1);
    expect(pool.count).toBe(0);
    run(pool, 0.3);
    expect(pool.count).toBe(BREATH_PUFF_PARTICLES);
    // Nach dem Verblassen und einem Takt kommt der nächste.
    run(pool, BREATH_LIFE_MAX + 0.1);
    expect(pool.count).toBeLessThanOrEqual(BREATH_PUFF_PARTICLES);
    let most = 0;
    for (let t = 0; t < BREATH_PERIOD + 0.5; t += 1 / 60) {
      pool.update(1 / 60, true, 1, 1.6, 2, 1, 0, 0);
      most = Math.max(most, pool.count);
    }
    expect(most).toBe(BREATH_PUFF_PARTICLES);
  });

  it('Kapazität 0 (niedrig) erzeugt nichts; die Zahl wächst nie über die Kapazität', () => {
    const none = new BreathPool(BREATH_MAX_PARTICLES, 0);
    run(none, 10);
    expect(none.count).toBe(0);
    const small = new BreathPool(BREATH_MAX_PARTICLES, 3);
    run(small, 30);
    expect(small.count).toBeLessThanOrEqual(3);
    expect(BREATH_PARTICLES.low).toBe(0);
    expect(BREATH_PARTICLES.high).toBeLessThanOrEqual(BREATH_MAX_PARTICLES);
  });

  it('Partikel treiben nach vorn und oben, verblassen und sterben; ohne Stand läuft der Takt zurück', () => {
    const pool = new BreathPool(BREATH_MAX_PARTICLES);
    run(pool, BREATH_FIRST_DELAY + 0.1);
    expect(pool.count).toBeGreaterThan(0);
    const x0 = pool.px[0]!;
    const y0 = pool.py[0]!;
    run(pool, 0.5, false);
    expect(pool.px[0]!).toBeGreaterThan(x0);
    expect(pool.py[0]!).toBeGreaterThan(y0);
    expect(pool.alpha(0)).toBeGreaterThan(0);
    run(pool, BREATH_LIFE_MAX + 0.2, false);
    expect(pool.count).toBe(0);
    expect(pool.timer).toBe(BREATH_FIRST_DELAY);
  });

  it('deterministisch: gleiche Folge, gleiche Partikel', () => {
    const a = new BreathPool(BREATH_MAX_PARTICLES);
    const b = new BreathPool(BREATH_MAX_PARTICLES);
    run(a, 2);
    run(b, 2);
    expect(Array.from(a.px.slice(0, a.count))).toEqual(Array.from(b.px.slice(0, b.count)));
  });
});
