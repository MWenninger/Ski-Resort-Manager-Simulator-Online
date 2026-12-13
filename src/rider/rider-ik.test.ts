import { describe, expect, it } from 'vitest';
import { ANKLE_HEIGHT, SHIN, SKI_CONTACT_POINTS, THIGH } from './rider-dims';
import { ankleOf, createSkiFrame, hipReachLimit, placeSkiFlat, placeSkiOnGround, solveLeg } from './rider-ik';
import type { Vec3 } from './surface';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('Bein-IK (rein)', () => {
  it('Zwei-Glieder-IK: Glieder behalten ihre Länge, das Knie zeigt nach vorn; zu weit weg streckt das Bein', () => {
    const knee = v(0, 0, 0);
    const hip = v(0, 0.7, 0);
    const ankle = v(0, 0.13, 0);
    expect(solveLeg(knee, hip, ankle, v(0, 0, 1), THIGH, SHIN)).toBe(true);
    expect(dist(knee, hip)).toBeCloseTo(THIGH, 9);
    expect(dist(knee, ankle)).toBeCloseTo(SHIN, 9);
    expect(knee.z).toBeGreaterThan(0.1);
    expect(solveLeg(knee, v(0, 2, 0), ankle, v(0, 0, 1), THIGH, SHIN)).toBe(false);
    expect(dist(knee, v(0, 2, 0))).toBeCloseTo(THIGH, 9);
  });

  it('Hüftgrenze: auf dieser Höhe reicht das Bein genau', () => {
    const base = v(0, 0.13, 0);
    const axis = v(-Math.sin(0.6), Math.cos(0.6), 0);
    const offset = v(-0.1, 0, 0);
    const ankle = v(0.12, 0.13, 0);
    const h = hipReachLimit(base, axis, offset, ankle, 0.8);
    const hip = v(base.x + axis.x * h + offset.x, base.y + axis.y * h, 0);
    expect(dist(hip, ankle)).toBeCloseTo(0.8, 9);
  });

  it('Ski auf schräger Fläche: liegt auf der Ebene (Abstand 0), Hochachse = Flächennormale', () => {
    const ground = (x: number, z: number): number => 0.3 * x - 0.2 * z;
    const frame = placeSkiOnGround(createSkiFrame(), ground, 0.12, 0, 0, 0);
    const n = Math.hypot(0.3, 1, 0.2);
    expect(frame.up.x).toBeCloseTo(-0.3 / n, 6);
    expect(frame.up.y).toBeCloseTo(1 / n, 6);
    expect(frame.up.z).toBeCloseTo(0.2 / n, 6);
    for (const p of SKI_CONTACT_POINTS) {
      const wx = frame.origin.x + p.x * frame.left.x + p.z * frame.forward.x;
      const wy = frame.origin.y + p.x * frame.left.y + p.z * frame.forward.y;
      const wz = frame.origin.z + p.x * frame.left.z + p.z * frame.forward.z;
      expect(wy - ground(wx, wz)).toBeCloseTo(0, 6);
    }
  });

  it('Aufkanten dreht um die Kante im Schnee: nichts sinkt ein, eine Kante liegt auf', () => {
    const ground = (): number => 0;
    for (const edge of [0.4, -0.8]) {
      const frame = placeSkiOnGround(createSkiFrame(), ground, 0, 0, 0.2, edge);
      let min = Infinity;
      for (const p of SKI_CONTACT_POINTS) min = Math.min(min, frame.origin.y + p.x * frame.left.y + p.z * frame.forward.y);
      expect(min).toBeCloseTo(0, 9);
      // Rechts gekippt (edge > 0): die Hochachse zeigt nach −x (rechts).
      expect(Math.sign(frame.up.x)).toBe(-Math.sign(edge));
    }
  });

  it('flacher Ski und Knöchel darüber', () => {
    const frame = placeSkiFlat(createSkiFrame(), 0.12, 0, 0.25);
    expect(frame.forward.x).toBeCloseTo(Math.sin(0.25), 9);
    const ankle = ankleOf(v(0, 0, 0), frame, ANKLE_HEIGHT);
    expect(ankle).toEqual({ x: 0.12, y: ANKLE_HEIGHT, z: 0 });
  });
});
