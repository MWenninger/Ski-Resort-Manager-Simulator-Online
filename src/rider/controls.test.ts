import { describe, expect, it } from 'vitest';
import { staticTerrain } from '../core/testing/fixture';
import type { Piste } from '../core/state';
import type { Zone } from '../core/terrain';
import { meshHeightAt } from '../terrain/mesh-grid';
import {
  isDriveKey,
  riderInputFromKeys,
  smoothSteer,
  STEER_FALL_RATE,
  STEER_RISE_RATE,
  STEER_RISE_RATE_FAST,
  STEER_SPEED_REF,
  steerRiseRate,
  steerTarget,
} from './controls';
import { createRider, riderSpeed, stepRider } from './physics';
import type { RiderEnv } from './surface';
import { REFERENCE_SLOPE } from './tuning';

const keys = (...codes: string[]): Set<string> => new Set(codes);

describe('Steuerung: Tasten → Eingabe', () => {
  it('A/Pfeil links lenkt links, D/Pfeil rechts lenkt rechts, beide zugleich 0', () => {
    expect(steerTarget(keys('KeyA'))).toBe(-1);
    expect(steerTarget(keys('ArrowLeft'))).toBe(-1);
    expect(steerTarget(keys('KeyD'))).toBe(1);
    expect(steerTarget(keys('ArrowRight'))).toBe(1);
    expect(steerTarget(keys('KeyA', 'KeyD'))).toBe(0);
    expect(steerTarget(keys('KeyA', 'ArrowRight'))).toBe(0);
    expect(steerTarget(keys())).toBe(0);
  });

  it('S/Pfeil unten bremst, W/Pfeil oben ist die Hocke, Bremse geht vor', () => {
    expect(riderInputFromKeys(keys('KeyS'), 0)).toEqual({ steer: 0, brake: true, tuck: false });
    expect(riderInputFromKeys(keys('ArrowDown'), 0).brake).toBe(true);
    expect(riderInputFromKeys(keys('KeyW'), 0)).toEqual({ steer: 0, brake: false, tuck: true });
    expect(riderInputFromKeys(keys('ArrowUp'), 0).tuck).toBe(true);
    expect(riderInputFromKeys(keys('KeyW', 'KeyS'), 0)).toEqual({ steer: 0, brake: true, tuck: false });
    expect(riderInputFromKeys(keys(), 0)).toEqual({ steer: 0, brake: false, tuck: false });
  });

  it('der Lenkwert wird auf -1..1 begrenzt; fremde Tasten zählen nicht', () => {
    expect(riderInputFromKeys(keys('KeyQ', 'Space'), 3).steer).toBe(1);
    expect(riderInputFromKeys(keys('KeyX'), -3).steer).toBe(-1);
    expect(isDriveKey('KeyW')).toBe(true);
    expect(isDriveKey('ArrowLeft')).toBe(true);
    expect(isDriveKey('KeyG')).toBe(false);
    expect(isDriveKey('Escape')).toBe(false);
  });
});

describe('Steuerung: Lenkwert glätten', () => {
  it('wächst mit STEER_RISE_RATE und erreicht das Ziel ohne Überschwingen', () => {
    let steer = 0;
    steer = smoothSteer(steer, 1, 0.05);
    expect(steer).toBeCloseTo(STEER_RISE_RATE * 0.05, 9);
    for (let i = 0; i < 100; i++) steer = smoothSteer(steer, 1, 0.05);
    expect(steer).toBe(1);
  });

  it('geht schneller zurück als er wächst, auch beim Richtungswechsel', () => {
    expect(STEER_FALL_RATE).toBeGreaterThan(STEER_RISE_RATE);
    expect(smoothSteer(1, 0, 0.05)).toBeCloseTo(1 - STEER_FALL_RATE * 0.05, 9);
    expect(smoothSteer(1, -1, 0.05)).toBeCloseTo(1 - STEER_FALL_RATE * 0.05, 9);
    expect(smoothSteer(-0.3, 1, 0.01)).toBeCloseTo(-0.3 + STEER_FALL_RATE * 0.01, 9);
  });

  it('dt 0 oder negativ ändert nichts', () => {
    expect(smoothSteer(0.4, 1, 0)).toBe(0.4);
    expect(smoothSteer(0.4, 1, -1)).toBe(0.4);
  });
});

describe('Steuerung: Tempo-abhängiger Anstieg', () => {
  it('Anstiegsrate sinkt linear von STEER_RISE_RATE (langsam) auf STEER_RISE_RATE_FAST (ab STEER_SPEED_REF)', () => {
    expect(steerRiseRate(0)).toBe(STEER_RISE_RATE);
    expect(steerRiseRate(STEER_SPEED_REF)).toBe(STEER_RISE_RATE_FAST);
    expect(steerRiseRate(100)).toBe(STEER_RISE_RATE_FAST);
    expect(steerRiseRate(STEER_SPEED_REF / 2)).toBeCloseTo((STEER_RISE_RATE + STEER_RISE_RATE_FAST) / 2, 9);
    expect(steerRiseRate(Number.NaN)).toBe(STEER_RISE_RATE);
    expect(smoothSteer(0, 1, 0.1, STEER_SPEED_REF)).toBeCloseTo(STEER_RISE_RATE_FAST * 0.1, 9);
    // Zurückgehen bleibt vom Tempo unabhängig.
    expect(smoothSteer(1, 0, 0.05, STEER_SPEED_REF)).toBeCloseTo(1 - STEER_FALL_RATE * 0.05, 9);
  });

  it('ohne Tempo-Angabe wie bisher (Standard 0)', () => {
    expect(smoothSteer(0, 1, 0.05)).toBe(smoothSteer(0, 1, 0.05, 0));
  });
});

describe('Steuerung: Slalom in der Hocke', () => {
  const SIZE = 4000;
  const env = (): RiderEnv => {
    const slope = REFERENCE_SLOPE;
    const terrain = staticTerrain({
      width: SIZE,
      depth: SIZE,
      minHeight: -slope * SIZE,
      maxHeight: slope * SIZE,
      treeLine: 0,
      arrival: { x: 0, z: 0 },
      heightAt: (_x, z) => -slope * z,
      slopeAt: () => slope,
      zoneAt: (): Zone => 'meadow',
      isBuildable: () => true,
      contains: (x, z) => Math.abs(x) <= SIZE / 2 && Math.abs(z) <= SIZE / 2,
    });
    const pistes: Piste[] = [{ id: 'p', points: [{ x: 0, z: -SIZE / 2 }, { x: 0, z: SIZE / 2 }], difficulty: 'red', width: 200, builtAt: 0, condition: 100 }];
    return { terrain, heightAt: (x, z) => meshHeightAt(terrain, x, z), pistes };
  };
  /** Tempo nach 10 s Slalom (je `half` s eine Seite, Ausschlag `amp`), Start 30 m/s; `smooth` = mit Glättung (Tempo-abhängig), sonst sofort. */
  const slalomSpeed = (amp: number, half: number, smooth: boolean): { speed: number; fell: boolean } => {
    const e = env();
    const r = createRider(e, 0, -1800, Math.PI / 2);
    r.vx = 0;
    r.vz = 30;
    let steer = 0;
    for (let i = 0; i < 600; i++) {
      const target = Math.floor(i / 60 / half) % 2 === 0 ? amp : -amp;
      steer = smooth ? smoothSteer(steer, target, 1 / 60, riderSpeed(r)) : target;
      stepRider(r, { steer, brake: false, tuck: true }, e, 1 / 60);
    }
    return { speed: riderSpeed(r), fell: r.fallen === true };
  };

  it('gehaltene Taste (±1, 0,6 s je Seite) bei 30 m/s: mit Glättung mindestens so schnell wie ohne, kein Sturz', () => {
    const raw = slalomSpeed(1, 0.6, false);
    const smooth = slalomSpeed(1, 0.6, true);
    expect(smooth.fell).toBe(false);
    expect(smooth.speed).toBeGreaterThanOrEqual(raw.speed);
  });

  it('sauberes Carven (±0,3 und ±0,5) wird durch die Glättung nicht langsamer', () => {
    for (const amp of [0.3, 0.5]) {
      for (const half of [0.6, 1]) {
        const raw = slalomSpeed(amp, half, false);
        const smooth = slalomSpeed(amp, half, true);
        expect(smooth.speed, `Ausschlag ${amp}, ${half} s`).toBeGreaterThanOrEqual(raw.speed - 0.05);
      }
    }
  });
});
