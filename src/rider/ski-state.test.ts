import { describe, expect, it } from 'vitest';
import { staticTerrain } from '../core/testing/fixture';
import type { Piste } from '../core/state';
import { meshHeightAt } from '../terrain/mesh-grid';
import { createRider, stepRider, type RiderState } from './physics';
import { SKID_MIN_SPEED, SKID_SLIP_FROM, SKID_SLIP_FULL, SKID_TAU, skidTarget, slipRatio, smoothSkid } from './ski-state';
import type { RiderEnv } from './surface';

function rider(over: Partial<RiderState> = {}): RiderState {
  return { x: 0, y: 0, z: 0, vx: 10, vy: 0, vz: 0, heading: 0, edge: 0, tuck: false, braking: false, grounded: true, pisteId: 'p', pisteDistance: 1, rock: false, pushing: false, pushPhase: 0, ...over };
}

describe('Fahrzustand der Ski: Rutschen gegen Carven', () => {
  it('Schlupf = Quertempo zu Tempo aus Geschwindigkeits- gegen Skirichtung', () => {
    expect(slipRatio(rider())).toBe(0);
    expect(slipRatio(rider({ vx: 0, vz: 10 }))).toBeCloseTo(1, 6);
    expect(slipRatio(rider({ vx: 10, vz: 10 }))).toBeCloseTo(Math.SQRT1_2, 6);
    expect(slipRatio(rider({ vx: 0.3, vz: 0.3 }))).toBe(0);
  });

  it('Carven (Kante, kein Bremsen, Kantwinkel unter dem Überdrehen): 0; Bremsen mit Tempo: 1; im Stand und in der Luft 0', () => {
    expect(skidTarget(rider({ edge: 0.6 }))).toBe(0);
    expect(skidTarget(rider({ edge: 0.6, vx: 8 }))).toBe(0);
    expect(skidTarget(rider({ braking: true }))).toBe(1);
    expect(skidTarget(rider({ braking: true, vx: 0.5 }))).toBe(0);
    expect(skidTarget(rider({ braking: true, grounded: false }))).toBe(0);
    expect(skidTarget(rider({ braking: true, vx: SKID_MIN_SPEED }))).toBe(0);
  });

  it('Überdrehen: echter Seitenschlupf rutscht (ab SKID_SLIP_FROM, voll ab SKID_SLIP_FULL), der Kantwinkel allein nicht; Sturz rutscht', () => {
    expect(skidTarget(rider({ edge: 1 }))).toBe(0);
    const slip = (ratio: number): Partial<RiderState> => ({ vx: 10 * Math.sqrt(1 - ratio * ratio), vz: 10 * ratio });
    expect(skidTarget(rider(slip(SKID_SLIP_FROM * 0.9)))).toBe(0);
    expect(skidTarget(rider(slip((SKID_SLIP_FROM + SKID_SLIP_FULL) / 2)))).toBeGreaterThan(0.3);
    expect(skidTarget(rider(slip(SKID_SLIP_FULL * 1.1)))).toBe(1);
    expect(skidTarget(rider({ vx: 8, vz: 4 }))).toBe(1);
    expect(skidTarget(rider({ vx: 1, vz: 0.5 }))).toBe(0);
    expect(skidTarget(rider({ fallen: true }))).toBe(1);
    expect(skidTarget(rider({ fallen: true, vx: 0.5 }))).toBe(0);
  });

  it('Glättung: nähert sich dem Ziel, nie darüber hinaus, ohne Zeit bleibt der Wert', () => {
    expect(smoothSkid(0, 1, 0)).toBe(0);
    const a = smoothSkid(0, 1, SKID_TAU);
    expect(a).toBeCloseTo(1 - Math.exp(-1), 6);
    expect(smoothSkid(a, 1, SKID_TAU)).toBeGreaterThan(a);
    expect(smoothSkid(0.9, 0, 10)).toBeLessThan(0.001);
    expect(smoothSkid(Number.NaN, 1, 0.1)).toBeGreaterThan(0);
    expect(smoothSkid(1, 1, Number.NaN)).toBe(1);
  });
});

describe('Fahrzustand der Ski gegen die echte Physik', () => {
  const SIZE = 4000;
  const slope = 0.3;
  const terrain = staticTerrain({
    width: SIZE,
    depth: SIZE,
    minHeight: -slope * SIZE,
    maxHeight: slope * SIZE,
    treeLine: 0,
    arrival: { x: 0, z: 0 },
    heightAt: (_x: number, z: number) => -slope * z,
    slopeAt: () => slope,
    zoneAt: () => 'meadow',
    isBuildable: () => true,
    contains: () => true,
  });
  const pistes: Piste[] = [{ id: 'p', points: [{ x: 0, z: -2000 }, { x: 0, z: 2000 }], difficulty: 'red', width: 800, builtAt: 0, condition: 100 }];
  const env: RiderEnv = { terrain, heightAt: (x, z) => meshHeightAt(terrain, x, z), pistes };

  function drive(steer: number, brake: boolean, v0 = 15, seconds = 2): { state: RiderState; maxSlip: number; skidMax: number } {
    const state = createRider(env, 0, -1500, 0.4);
    state.vx = Math.cos(0.4) * v0;
    state.vz = Math.sin(0.4) * v0;
    let maxSlip = 0;
    let skidMax = 0;
    for (let i = 0; i < seconds * 60; i++) {
      stepRider(state, { steer, brake, tuck: false }, env, 1 / 60);
      if (i < 6) continue; // Anlauf: das waagerecht gesetzte Anfangstempo wird erst an die geneigte Fläche angelegt
      maxSlip = Math.max(maxSlip, slipRatio(state));
      skidMax = Math.max(skidMax, skidTarget(state));
    }
    return { state, maxSlip, skidMax };
  }

  it('die Physik liefert echten Schlupf: sanfte Kurve fast keiner (< 0,01), Vollausschlag bei Tempo deutlich (> 0,05)', () => {
    expect(drive(0.3, false).maxSlip).toBeLessThan(SKID_SLIP_FROM);
    expect(drive(1, false, 20).maxSlip).toBeGreaterThan(SKID_SLIP_FULL);
  });

  it('sanfte Kurve carvt (kein Rutschen), Vollausschlag bei Tempo überdreht, Bremsen rutscht', () => {
    expect(drive(0.3, false).skidMax).toBe(0);
    expect(drive(1, false, 20).skidMax).toBeGreaterThan(0.9);
    expect(drive(0, true, 20, 0.5).skidMax).toBe(1);
  });
});
