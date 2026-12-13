import { describe, expect, it } from 'vitest';
import type { RiderState } from './physics';
import { RIDER_FIGURE_SCALE } from './rider-render';
import { isPowder, POWDER_SINK_DEPTH, SINK_FLOAT_SPEED, FAST_SINK_FRACTION, SNOW_FIGURE_SCALE, sinkDepth, targetSinkDepth } from './snow';

function rider(over: Partial<RiderState> = {}): RiderState {
  return { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading: 0, edge: 0, tuck: false, braking: false, grounded: true, pisteId: null, pisteDistance: null, rock: false, pushing: false, pushPhase: 0, ...over };
}

describe('Tiefschnee: Einsinken', () => {
  it('der Maßstab entspricht der Figur, die Tiefe liegt bei 12 cm × Maßstab', () => {
    expect(SNOW_FIGURE_SCALE).toBe(RIDER_FIGURE_SCALE);
    expect(POWDER_SINK_DEPTH).toBeCloseTo(0.12 * RIDER_FIGURE_SCALE, 10);
  });

  it('Tiefschnee nur am Boden, abseits der Piste und ohne Fels', () => {
    expect(isPowder(rider())).toBe(true);
    expect(isPowder(rider({ pisteId: 'p1', pisteDistance: 3 }))).toBe(false);
    expect(isPowder(rider({ rock: true }))).toBe(false);
    expect(isPowder(rider({ grounded: false }))).toBe(false);
  });

  it('Zieltiefe: 0 auf der Piste und in der Luft, im Stand voll, bei Schwimmtempo 60 %', () => {
    expect(targetSinkDepth(rider({ pisteId: 'p1', pisteDistance: 1 }))).toBe(0);
    expect(targetSinkDepth(rider({ grounded: false }))).toBe(0);
    expect(targetSinkDepth(rider())).toBeCloseTo(POWDER_SINK_DEPTH, 10);
    expect(targetSinkDepth(rider({ vx: SINK_FLOAT_SPEED }))).toBeCloseTo(POWDER_SINK_DEPTH * FAST_SINK_FRACTION, 10);
  });

  it('sinkt weich ein, ohne Zeitablauf bleibt der Wert stehen, und taucht auf der Piste wieder auf', () => {
    let depth = 0;
    const first = sinkDepth(rider(), depth, 1 / 60);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(POWDER_SINK_DEPTH * 0.1);
    expect(sinkDepth(rider(), 0.1, 0)).toBeCloseTo(0.1, 10);
    for (let i = 0; i < 300; i++) depth = sinkDepth(rider(), depth, 1 / 60);
    expect(depth).toBeCloseTo(POWDER_SINK_DEPTH, 3);
    const onPiste = rider({ pisteId: 'p1', pisteDistance: 2 });
    for (let i = 0; i < 300; i++) depth = sinkDepth(onPiste, depth, 1 / 60);
    expect(depth).toBeLessThan(0.001);
  });

  it('in der Luft geht die Tiefe zurück; ungültige Eingaben ergeben keine NaN', () => {
    expect(sinkDepth(rider({ grounded: false }), 0.3, 0.1)).toBeLessThan(0.3);
    expect(sinkDepth(rider(), Number.NaN, 0.1)).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(sinkDepth(rider(), 0, Number.NaN))).toBe(true);
    expect(sinkDepth(rider(), 99, 10)).toBeLessThanOrEqual(POWDER_SINK_DEPTH);
  });
});
