import { describe, expect, it } from 'vitest';
import { staticTerrain } from '../core/testing/fixture';
import type { Piste } from '../core/state';
import type { Zone } from '../core/terrain';
import { meshHeightAt } from '../terrain/mesh-grid';
import { testMountain } from '../testing/mountain';
import { smoothSteer } from './controls';
import { carveGrip, createRider, fallRider, lateralSlip, riderSpeed, standUp, stepRider, type RiderInput, type RiderState } from './physics';
import type { RiderEnv } from './surface';
import {
  CARVE_CAP_SPEED,
  CARVE_GRIP,
  EDGE_MARGIN,
  FALL_MAX_TIME,
  FALL_RECOVER_TIME,
  BRAKE_DECEL,
  BRAKE_RAMP_TIME,
  GRAVITY,
  OFF_PISTE_TOP_SPEED_RATIO,
  PUSH_MAX_SPEED,
  PUSH_RATE,
  PUSH_RESUME_MARGIN,
  REFERENCE_SLOPE,
  TUCK_GRIP_FACTOR,
  TURN_RATE_SLOW,
} from './tuning';

const SIZE = 4000;
const DOWN = Math.PI / 2; // +z ist talwärts
const UP = -Math.PI / 2;
const IDLE: RiderInput = { steer: 0, brake: false, tuck: false };
const TUCK: RiderInput = { steer: 0, brake: false, tuck: true };

/** Ebene, die nach +z mit `slope` abfällt; optional eben bis z = kinkZ und erst dahinter abfallend (Kuppe). */
function slopeEnv(slope: number, options: { piste?: boolean; zone?: Zone; kinkZ?: number } = {}): RiderEnv {
  const kink = options.kinkZ;
  const height = (_x: number, z: number): number => (kink === undefined ? -slope * z : z < kink ? 0 : -slope * (z - kink));
  const terrain = staticTerrain({
    width: SIZE,
    depth: SIZE,
    minHeight: -slope * SIZE,
    maxHeight: slope * SIZE,
    treeLine: 0,
    arrival: { x: 0, z: 0 },
    heightAt: height,
    slopeAt: () => slope,
    zoneAt: (): Zone => options.zone ?? 'meadow',
    isBuildable: () => true,
    contains: (x, z) => Math.abs(x) <= SIZE / 2 && Math.abs(z) <= SIZE / 2,
  });
  const pistes: Piste[] = options.piste
    ? [{ id: 'p', points: [{ x: 0, z: -SIZE / 2 }, { x: 0, z: SIZE / 2 }], difficulty: 'red', width: 80, builtAt: 0, condition: 100 }]
    : [];
  return { terrain, heightAt: (x, z) => meshHeightAt(terrain, x, z), pistes };
}

function run(state: RiderState, input: RiderInput, env: RiderEnv, seconds: number, dt = 1 / 60): void {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i++) stepRider(state, input, env, dt);
}

/** Fahrer mit Anfangstempo längs der Ski (waagerecht angesetzt, der erste Schritt legt es an die Fläche). */
function moving(env: RiderEnv, x: number, z: number, heading: number, speed: number): RiderState {
  const r = createRider(env, x, z, heading);
  r.vx = Math.cos(heading) * speed;
  r.vz = Math.sin(heading) * speed;
  return r;
}

describe('Fahrphysik', () => {
  it('beschleunigt auf 30 % schneller als auf 15 %', () => {
    const steep = slopeEnv(0.3, { piste: true });
    const gentle = slopeEnv(0.15, { piste: true });
    const a = createRider(steep, 0, -1500, DOWN);
    const b = createRider(gentle, 0, -1500, DOWN);
    run(a, IDLE, steep, 3);
    run(b, IDLE, gentle, 3);
    expect(riderSpeed(a)).toBeGreaterThan(riderSpeed(b) * 1.5);
    expect(riderSpeed(b)).toBeGreaterThan(1);
  });

  it('Endtempo in der Hocke 38–43 m/s, aufrecht um 17 m/s (Bezugsgefälle, Piste)', () => {
    const env = slopeEnv(REFERENCE_SLOPE, { piste: true });
    const tuck = createRider(env, 0, -1900, DOWN);
    const upright = createRider(env, 0, -1900, DOWN);
    run(tuck, TUCK, env, 60);
    run(upright, IDLE, env, 60);
    expect(tuck.pisteId).toBe('p');
    expect(riderSpeed(tuck)).toBeGreaterThan(38);
    expect(riderSpeed(tuck)).toBeLessThan(43);
    expect(riderSpeed(upright)).toBeGreaterThan(15.5);
    expect(riderSpeed(upright)).toBeLessThan(18.5);
  });

  it('abseits der Piste langsamer, aber mehr als 75 % des Pistentempos', () => {
    const on = slopeEnv(REFERENCE_SLOPE, { piste: true });
    const off = slopeEnv(REFERENCE_SLOPE);
    const a = createRider(on, 0, -1900, DOWN);
    const b = createRider(off, 0, -1900, DOWN);
    run(a, TUCK, on, 60);
    run(b, TUCK, off, 60);
    expect(b.pisteId).toBeNull();
    const ratio = riderSpeed(b) / riderSpeed(a);
    expect(ratio).toBeLessThan(0.95);
    expect(ratio).toBeGreaterThan(0.75);
    expect(ratio).toBeCloseTo(OFF_PISTE_TOP_SPEED_RATIO, 1);
  });

  it('Bremsen hält an und hält fest', () => {
    const env = slopeEnv(0.3, { piste: true });
    const r = moving(env, 0, -1000, DOWN, 15);
    run(r, { steer: 0, brake: true, tuck: false }, env, 5);
    expect(riderSpeed(r)).toBe(0);
    const x = r.x;
    const z = r.z;
    run(r, { steer: 0, brake: true, tuck: false }, env, 3);
    expect(r.x).toBe(x);
    expect(r.z).toBe(z);
    expect(r.braking).toBe(true);
  });

  it('Bremse läuft weich an: im ersten Moment kaum Verzögerung, nach der Anlaufzeit die volle', () => {
    const env = slopeEnv(0, { piste: true });
    const first = moving(env, 0, 0, DOWN, 10);
    const v0 = riderSpeed(first);
    run(first, { steer: 0, brake: true, tuck: false }, env, 0.05);
    expect(v0 - riderSpeed(first)).toBeLessThan(0.15);
    const later = moving(env, 0, 0, DOWN, 10);
    run(later, { steer: 0, brake: true, tuck: false }, env, BRAKE_RAMP_TIME);
    const before = riderSpeed(later);
    run(later, { steer: 0, brake: true, tuck: false }, env, 0.5);
    expect(before - riderSpeed(later)).toBeGreaterThan(0.5 * BRAKE_DECEL * 0.9);
    expect(later.heading).toBe(first.heading);
  });

  it('ebenes Gelände: rollt aus', () => {
    const env = slopeEnv(0, { piste: true });
    const r = moving(env, 0, 0, DOWN, 10);
    run(r, IDLE, env, 60);
    expect(riderSpeed(r)).toBe(0);
  });

  it('bergauf: rollt aus und bleibt stehen, rutscht nicht rückwärts', () => {
    const env = slopeEnv(0.3, { piste: true });
    const r = moving(env, 0, 0, UP, 10);
    run(r, IDLE, env, 10);
    expect(riderSpeed(r)).toBe(0);
    expect(r.z).toBeLessThan(0);
    const x = r.x;
    const z = r.z;
    run(r, IDLE, env, 5);
    expect(r.x).toBe(x);
    expect(r.z).toBe(z);
  });

  it('quer zum Hang stehen bleibt stehen', () => {
    const env = slopeEnv(0.3, { piste: true });
    const r = createRider(env, 0, 0, 0);
    run(r, IDLE, env, 5);
    expect(riderSpeed(r)).toBeLessThan(1e-9);
  });

  it('im Stand dreht Lenken auf der Stelle', () => {
    const env = slopeEnv(0, { piste: true });
    const r = createRider(env, 0, 0, 0);
    run(r, { steer: 1, brake: false, tuck: false }, env, 0.5);
    expect(r.heading).toBeCloseTo(TURN_RATE_SLOW * 0.5, 6);
    expect(r.x).toBe(0);
    expect(r.z).toBe(0);
    expect(r.pushing).toBe(false);
    expect(r.pushPhase).toBe(0);
  });

  describe('Stockschieben (W unter PUSH_MAX_SPEED)', () => {
    /** Fahrer schaut bergauf (UP) auf einer Piste mit Steigung `grade` (die Ebene fällt nach +z ab, also ist −z bergauf). */
    const uphill = (grade: number): { env: RiderEnv; r: RiderState } => {
      const env = slopeEnv(grade, { piste: true });
      return { env, r: createRider(env, 0, 0, UP) };
    };

    it('W schiebt im Flachen aus dem Stand auf etwa 6 m/s, ohne W bleibt man stehen', () => {
      const env = slopeEnv(0, { piste: true });
      const pushed = createRider(env, 0, 0, 0);
      const idle = createRider(env, 0, 0, 0);
      run(pushed, TUCK, env, 0.5);
      expect(pushed.pushing).toBe(true);
      expect(pushed.tuck).toBe(false);
      expect(riderSpeed(pushed)).toBeGreaterThan(1);
      run(pushed, TUCK, env, 8);
      run(idle, IDLE, env, 8.5);
      expect(riderSpeed(idle)).toBe(0);
      expect(riderSpeed(pushed)).toBeGreaterThan(5);
      expect(riderSpeed(pushed)).toBeLessThan(PUSH_MAX_SPEED);
    });

    it('bei 10 % Steigung kommt man mit W voran (rund 3 m/s und mehr), ohne W nicht', () => {
      const { env, r } = uphill(0.1);
      const idle = createRider(env, 0, 0, UP);
      run(r, TUCK, env, 10);
      run(idle, IDLE, env, 10);
      expect(riderSpeed(r)).toBeGreaterThan(2.5);
      expect(riderSpeed(r)).toBeLessThan(5);
      expect(r.z).toBeLessThan(-20); // bergauf (−z)
      expect(riderSpeed(idle)).toBe(0);
      expect(idle.z).toBe(0);
    });

    it('auf steilem Bergauf (30 %) reicht das Schieben nicht, man bleibt stehen', () => {
      const { env, r } = uphill(0.3);
      run(r, TUCK, env, 10);
      expect(riderSpeed(r)).toBeLessThan(0.1);
      expect(r.z).toBeGreaterThan(-1);
    });

    it('Tempo gestaffelt: je steiler bergauf, desto langsamer', () => {
      const [flat = 0, gentle = 0, steeper = 0] = [0, 0.1, 0.2].map((grade) => {
        const { env, r } = uphill(grade);
        run(r, TUCK, env, 12);
        return riderSpeed(r);
      });
      expect(flat).toBeGreaterThan(gentle);
      expect(gentle).toBeGreaterThan(steeper);
      expect(steeper).toBeGreaterThan(0.5);
    });

    it('über PUSH_MAX_SPEED wirkt W als Hocke, darunter (mit Hysterese) als Schieben', () => {
      const env = slopeEnv(0, { piste: true });
      const fast = moving(env, 0, 0, 0, PUSH_MAX_SPEED + 3);
      stepRider(fast, TUCK, env, 1 / 60);
      expect(fast.tuck).toBe(true);
      expect(fast.pushing).toBe(false);
      expect(fast.pushPhase).toBe(0);
      const slow = moving(env, 0, 0, 0, PUSH_MAX_SPEED - 2);
      stepRider(slow, TUCK, env, 1 / 60);
      expect(slow.pushing).toBe(true);
      expect(slow.tuck).toBe(false);
      // Hysterese: in der Hocke schiebt man erst unter PUSH_MAX_SPEED − PUSH_RESUME_MARGIN wieder.
      const between = moving(env, 0, 0, 0, PUSH_MAX_SPEED - PUSH_RESUME_MARGIN / 2);
      between.tuck = true;
      stepRider(between, TUCK, env, 1 / 60);
      expect(between.tuck).toBe(true);
      const below = moving(env, 0, 0, 0, PUSH_MAX_SPEED - PUSH_RESUME_MARGIN - 0.5);
      below.tuck = true;
      stepRider(below, TUCK, env, 1 / 60);
      expect(below.pushing).toBe(true);
      // Auf dem Gefälle in der Hocke gibt es kein Schieben mehr.
      const steep = slopeEnv(0.3, { piste: true });
      const down = createRider(steep, 0, -1500, DOWN);
      run(down, TUCK, steep, 6);
      expect(riderSpeed(down)).toBeGreaterThan(PUSH_MAX_SPEED);
      expect(down.tuck).toBe(true);
      expect(down.pushing).toBe(false);
    });

    it('Bremsen hat Vorrang vor Schieben; in der Luft wird nicht geschoben', () => {
      const env = slopeEnv(0, { piste: true });
      const r = moving(env, 0, 0, 0, 3);
      run(r, { steer: 0, brake: true, tuck: true }, env, 2);
      expect(r.pushing).toBe(false);
      expect(riderSpeed(r)).toBe(0);
      const air = moving(env, 0, 0, 0, 3);
      air.grounded = false;
      air.y = 50;
      stepRider(air, TUCK, env, 1 / 60);
      expect(air.pushing).toBe(false);
      expect(air.tuck).toBe(true);
    });

    it('der Takt läuft nur beim Schieben (PUSH_RATE je Sekunde, 0 bis 1) und setzt sich danach zurück', () => {
      const env = slopeEnv(0, { piste: true });
      const r = createRider(env, 0, 0, 0);
      run(r, TUCK, env, 0.5);
      expect(r.pushPhase).toBeCloseTo(PUSH_RATE * 0.5, 2);
      run(r, TUCK, env, 3);
      expect(r.pushPhase).toBeGreaterThanOrEqual(0);
      expect(r.pushPhase).toBeLessThan(1);
      run(r, IDLE, env, 1 / 60);
      expect(r.pushing).toBe(false);
      expect(r.pushPhase).toBe(0);
    });

    it('deterministisch, JSON-fähig und unabhängig von der Bildrate', () => {
      const { env } = uphill(0.1);
      const a = createRider(env, 0, 0, UP);
      const b = createRider(env, 0, 0, UP);
      run(a, TUCK, env, 5, 1 / 60);
      run(b, TUCK, env, 5, 1 / 60);
      expect(a).toEqual(b);
      expect(JSON.parse(JSON.stringify(a))).toEqual(a);
      const c = createRider(env, 0, 0, UP);
      run(c, TUCK, env, 5, 1 / 30);
      expect(Math.abs(riderSpeed(a) - riderSpeed(c))).toBeLessThan(0.02);
      expect(Math.abs(a.pushPhase - c.pushPhase)).toBeLessThan(0.02);
    });
  });

  it('Carving: mit mäßigem Einschlag fährt man in Skirichtung (kein Schlupf), ohne viel Tempo zu verlieren', () => {
    const env = slopeEnv(0.15, { piste: true });
    const r = moving(env, 0, -1000, DOWN, 15);
    const straight = moving(env, 0, -1000, DOWN, 15);
    run(r, { steer: 0.4, brake: false, tuck: false }, env, 0.6);
    run(straight, IDLE, env, 0.6);
    const speed = riderSpeed(r);
    expect(speed).toBeGreaterThan(riderSpeed(straight) - 0.3);
    expect(lateralSlip(r) / speed).toBeLessThan(0.01);
    expect(r.edge).toBeGreaterThan(0.2); // Kurvenlage nach rechts
  });

  it('Fels: halbe Seitenführung, Querrutschen bleibt größer', () => {
    const meadow = slopeEnv(0, { piste: true });
    const rock = slopeEnv(0, { piste: true, zone: 'highAlpine' });
    const a = createRider(meadow, 0, 0, 0);
    const b = createRider(rock, 0, 0, 0);
    for (const r of [a, b]) r.vz = 10; // quer zu den Ski
    stepRider(a, IDLE, meadow, 0.1);
    stepRider(b, IDLE, rock, 0.1);
    expect(b.rock).toBe(true);
    expect(a.rock).toBe(false);
    expect(carveGrip(b)).toBeCloseTo(carveGrip(a) / 2, 9);
    expect(Math.abs(b.vz)).toBeGreaterThan(Math.abs(a.vz) + 0.5);
  });

  it('Kuppe: hebt ab, fliegt und landet wieder', () => {
    const env = slopeEnv(0.4, { piste: true, kinkZ: 0 });
    const r = moving(env, 0, -20, DOWN, 20);
    let airborne = false;
    for (let i = 0; i < 300; i++) {
      stepRider(r, TUCK, env, 1 / 60);
      if (!r.grounded) {
        airborne = true;
        expect(r.y).toBeGreaterThanOrEqual(env.heightAt(r.x, r.z) - 1e-9);
      }
    }
    expect(airborne).toBe(true);
    expect(r.grounded).toBe(true);
    expect(r.z).toBeGreaterThan(20);
  });

  it('Kartenrand hält die Figur, Tempo nach außen wird gelöscht', () => {
    const env = slopeEnv(0, { piste: true });
    const r = moving(env, SIZE / 2 - 20, 0, 0, 20);
    run(r, IDLE, env, 3);
    expect(r.x).toBeLessThanOrEqual(SIZE / 2 - EDGE_MARGIN);
    expect(r.vx).toBe(0);
    const down = slopeEnv(0.3, { piste: true });
    const s = moving(down, 0, SIZE / 2 - 50, DOWN, 20);
    run(s, TUCK, down, 5);
    expect(s.z).toBeLessThanOrEqual(SIZE / 2 - EDGE_MARGIN);
    expect(s.vz).toBe(0);
    expect(s.y).toBe(down.heightAt(s.x, s.z));
  });

  it('Teilschritte: 1 × 0,1 s gleicht 10 × 0,01 s, unabhängig von der Bildrate', () => {
    const env = slopeEnv(0.3, { piste: true });
    const input: RiderInput = { steer: 0.4, brake: false, tuck: true };
    const a = moving(env, 0, -1000, DOWN, 10);
    const b = moving(env, 0, -1000, DOWN, 10);
    for (let i = 0; i < 50; i++) stepRider(a, input, env, 0.1);
    for (let i = 0; i < 500; i++) stepRider(b, input, env, 0.01);
    expect(Math.abs(riderSpeed(a) - riderSpeed(b))).toBeLessThan(0.01 * riderSpeed(b));
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.1);
    expect(a.heading).toBeCloseTo(b.heading, 3);
    // Lange Bilder werden auf 0,1 s gedeckelt.
    const c = moving(env, 0, -1000, DOWN, 10);
    const d = moving(env, 0, -1000, DOWN, 10);
    stepRider(c, input, env, 0.5);
    stepRider(d, input, env, 0.1);
    expect(c).toEqual(d);
  });

  it('echter Berg: deterministisch, keine Fehlwerte, meist am Boden auf der gezeichneten Fläche', () => {
    const terrain = testMountain(7);
    const env: RiderEnv = { terrain, heightAt: (x, z) => meshHeightAt(terrain, x, z), pistes: [] };
    const drive = (): { state: RiderState; groundedFrames: number } => {
      const r = createRider(env, 0, -800, DOWN);
      let groundedFrames = 0;
      for (let i = 0; i < 3600; i++) {
        const t = i / 60;
        stepRider(r, { steer: Math.sin(t * 0.7), brake: i % 900 > 840, tuck: i % 600 < 300 }, env, 1 / 60);
        for (const v of [r.x, r.y, r.z, r.vx, r.vy, r.vz, r.heading, r.edge]) expect(Number.isFinite(v)).toBe(true);
        if (r.grounded) {
          groundedFrames++;
          expect(Math.abs(r.y - env.heightAt(r.x, r.z))).toBeLessThan(1e-6);
        }
      }
      return { state: r, groundedFrames };
    };
    const first = drive();
    const second = drive();
    expect(second.state).toEqual(first.state);
    expect(first.groundedFrames / 3600).toBeGreaterThan(0.9);
    expect(riderSpeed(first.state)).toBeLessThan(30);
  });
});

describe('Carven, Rutschen und Sturz', () => {
  /** Lenkt mit gehaltener Taste (über `smoothSteer`, wie die Tastatur) `pattern(t)` ∈ {−1, 0, 1}; meldet Sturzzeit und Zustand. */
  function keys(state: RiderState, env: RiderEnv, seconds: number, pattern: (t: number) => number, tuck: boolean): { fellAt: number } {
    let steer = 0;
    let fellAt = -1;
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      steer = smoothSteer(steer, pattern(i / 60), 1 / 60);
      stepRider(state, { steer, brake: false, tuck }, env, 1 / 60);
      if (fellAt < 0 && state.fallen === true) fellAt = i / 60;
    }
    return { fellAt };
  }

  it('Kantwinkel aus Lenkeingabe und Tempo: wächst mit beidem, höchstens so viel, wie die Kante hält', () => {
    const env = slopeEnv(0, { piste: true });
    const edgeAt = (steer: number, speed: number, tuck = false): number => {
      const r = moving(env, 0, 0, DOWN, speed);
      run(r, { steer, brake: false, tuck }, env, 0.5);
      return r.edge;
    };
    expect(edgeAt(0.2, 10)).toBeLessThan(edgeAt(0.4, 10));
    expect(edgeAt(0.2, 5)).toBeLessThan(edgeAt(0.2, 15));
    expect(edgeAt(-0.4, 10)).toBeCloseTo(-edgeAt(0.4, 10), 6);
    // Über 80 km/h wächst der Kantenhalt mit dem Tempoquadrat (seit 2.5.48, Bogen bleibt wie bei 80 km/h); Bremsverlust im Lauf mindert das Tempo nur.
    const cap = (v: number): number => Math.max(1, (v / CARVE_CAP_SPEED) ** 2);
    expect(edgeAt(1, 25)).toBeLessThanOrEqual(Math.atan2(CARVE_GRIP * cap(25), GRAVITY) + 1e-6);
    expect(edgeAt(1, 34, true)).toBeLessThanOrEqual(Math.atan2(CARVE_GRIP * TUCK_GRIP_FACTOR * cap(34), GRAVITY) + 1e-6);
    expect(edgeAt(0, 20)).toBeCloseTo(0, 6);
  });

  it('Überdrehen (Vollausschlag bei Tempo) rutscht mit echtem Seitenschlupf und bremst', () => {
    const env = slopeEnv(0, { piste: true });
    const carve = moving(env, 0, 0, DOWN, 18);
    const skid = moving(env, 0, 0, DOWN, 18);
    const straight = moving(env, 0, 0, DOWN, 18);
    run(carve, { steer: 0.4, brake: false, tuck: false }, env, 1);
    run(skid, { steer: 1, brake: false, tuck: false }, env, 1);
    run(straight, IDLE, env, 1);
    expect(lateralSlip(carve) / riderSpeed(carve)).toBeLessThan(0.01);
    expect(lateralSlip(skid) / riderSpeed(skid)).toBeGreaterThan(0.05);
    expect(riderSpeed(straight) - riderSpeed(carve)).toBeLessThan(0.3);
    expect(riderSpeed(straight) - riderSpeed(skid)).toBeGreaterThan(1.5);
    expect(skid.fallen).toBe(false);
  });

  it('Carven ist schneller als Rutschen: bei gleicher Richtungsänderung (60°) kostet die Carving-Kurve kaum Tempo, die gerutschte viel', () => {
    const env = slopeEnv(0, { piste: true });
    /** Kurve bis die Fahrtrichtung um 60° gedreht ist; Tempoverlust gegenüber Geradeausfahrt gleicher Dauer (Reibung und Luft abgezogen). */
    const extraLoss = (steer: number): number => {
      const r = moving(env, 0, 0, DOWN, 16);
      let frames = 0;
      while (Math.atan2(r.vz, r.vx) < DOWN + Math.PI / 3 && frames < 1200) {
        stepRider(r, { steer, brake: false, tuck: false }, env, 1 / 60);
        frames++;
      }
      expect(frames).toBeLessThan(1200);
      const ref = moving(env, 0, 0, DOWN, 16);
      run(ref, IDLE, env, frames / 60);
      return riderSpeed(ref) - riderSpeed(r);
    };
    const carve = extraLoss(0.45);
    const skid = extraLoss(1);
    expect(carve).toBeLessThan(0.3);
    expect(skid).toBeGreaterThan(1);
    expect(skid).toBeGreaterThan(carve * 4);
  });

  it('nicht langsamer als 2.5.9: sauberer Hocken-Slalom (±50 %, 1 s je Seite) auf 40 % hält Tempo und Strecke', () => {
    const env = slopeEnv(REFERENCE_SLOPE, { piste: true });
    const r = createRider(env, 0, -1800, DOWN);
    const { fellAt } = keys(r, env, 40, (t) => (Math.floor(t) % 2 === 0 ? 0.5 : -0.5), true);
    expect(fellAt).toBe(-1);
    // Gemessen mit 2.5.9 (vor W5a) in genau diesem Lauf: Tempo 27,25 m/s, Strecke talwärts 790,7 m (der Slalom verlässt zeitweise die
    // 80 m breite Piste). W5a: 27,25 m/s, 790,8 m.
    expect(riderSpeed(r)).toBeGreaterThan(27.24);
    expect(r.z + 1800).toBeGreaterThan(790.6);
    // Geradeaus in der Hocke unverändert ~34 m/s.
    const straight = createRider(env, 0, -1800, DOWN);
    run(straight, TUCK, env, 40);
    expect(riderSpeed(straight)).toBeGreaterThan(33.5);
  });

  it('stürzt nie durch Schwung: Taste in der Hocke und aufrecht bei Höchsttempo gehalten oder im Wechsel, es rutscht und bremst nur', () => {
    const env = slopeEnv(REFERENCE_SLOPE, { piste: true });
    for (const tuck of [true, false]) {
      const held = moving(env, 0, -1500, DOWN, 34);
      expect(keys(held, env, 4, () => 1, tuck).fellAt, `gehalten, Hocke ${tuck}`).toBe(-1);
      // Seit 2.5.48 wächst der Bogen über 80 km/h nicht weiter: nach 4 s steht man bergauf still, Rutschen deshalb nach 1 s prüfen.
      const early = moving(env, 0, -1500, DOWN, 34);
      keys(early, env, 1, () => 1, tuck);
      expect(lateralSlip(early)).toBeGreaterThan(0); // Überdrehen rutscht
      for (const half of [0.4, 0.6]) {
        const r = moving(env, 0, -1500, DOWN, 34);
        expect(keys(r, env, 10, (t) => (Math.floor(t / half) % 2 === 0 ? 1 : -1), tuck).fellAt, `je ${half} s`).toBe(-1);
      }
    }
  });

  it('schräge Landung (in der Luft gelenkt oder quer zum Hang) kostet Tempo, löst aber keinen Sturz aus', () => {
    const env = slopeEnv(0.5, { piste: true, kinkZ: 0 });
    for (const [angle, airSteer] of [[0, 1], [Math.PI / 4, 0]] as const) {
      const heading = DOWN - angle;
      const r = moving(env, 0, -30, heading, 28);
      let flew = false;
      for (let i = 0; i < 300; i++) {
        stepRider(r, { steer: r.grounded ? 0 : airSteer, brake: false, tuck: true }, env, 1 / 60);
        if (!r.grounded) flew = true;
        expect(r.fallen, `Winkel ${angle}, Luftlenkung ${airSteer}`).toBe(false);
      }
      expect(flew).toBe(true);
      expect(r.grounded).toBe(true);
    }
  });

  it('langsames Rutschen führt nie zum Sturz', () => {
    const env = slopeEnv(0.3, { piste: true });
    for (const tuck of [false, true]) {
      const r = moving(env, 0, -1500, DOWN, 14);
      const { fellAt } = keys(r, env, 6, (t) => (Math.floor(t / 1.5) % 2 === 0 ? 1 : -1), tuck);
      expect(fellAt).toBe(-1);
    }
  });

  it('gestürzt: keine Lenkung, rutscht aus, steht nach FALL_RECOVER_TIME im Stand an derselben Stelle wieder auf', () => {
    const env = slopeEnv(0.3, { piste: true });
    const r = moving(env, 0, -1500, DOWN, 8);
    fallRider(r);
    expect(r.fallen).toBe(true);
    const heading = r.heading;
    run(r, { steer: 1, brake: false, tuck: true }, env, 0.5);
    expect(r.heading).toBe(heading);
    expect(r.tuck).toBe(false);
    expect(r.edge).toBeLessThan(0.05);
    run(r, IDLE, env, FALL_RECOVER_TIME - 0.5 - 1 / 60);
    expect(riderSpeed(r)).toBe(0);
    expect(r.fallen).toBe(true);
    const x = r.x;
    const z = r.z;
    run(r, IDLE, env, 2 / 60);
    expect(r.fallen).toBe(false);
    expect(r.fallTime).toBe(0);
    expect(Math.hypot(r.x - x, r.z - z)).toBeLessThan(0.01); // an derselben Stelle (danach rollt er auf 30 % sofort wieder an)
    // Danach normal weiter: steht auf 30 % und fährt wieder los.
    run(r, IDLE, env, 1);
    expect(riderSpeed(r)).toBeGreaterThan(1);
  });

  it('gestürzt auf sehr steilem Fels: spätestens nach FALL_MAX_TIME wieder auf den Beinen; standUp beendet sofort', () => {
    const env = slopeEnv(1.6, { piste: false, zone: 'highAlpine' });
    const r = moving(env, 0, -1000, DOWN, 10);
    fallRider(r);
    run(r, IDLE, env, FALL_MAX_TIME + 0.1);
    expect(r.fallen).toBe(false);
    fallRider(r);
    standUp(r);
    expect(r.fallen).toBe(false);
  });

  it('mit Aufprall-Sturz deterministisch, JSON-fähig und unabhängig von der Bildrate', () => {
    const env = slopeEnv(REFERENCE_SLOPE, { piste: true });
    const drive = (dt: number): RiderState => {
      const r = moving(env, 0, -1500, DOWN, 34);
      fallRider(r);
      for (let t = 0; t < 1 - 1e-9; t += dt) stepRider(r, { steer: 1, brake: false, tuck: true }, env, dt);
      return r;
    };
    const a = drive(1 / 60);
    const b = drive(1 / 60);
    expect(a).toEqual(b);
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
    expect(a.fallTime).toBeGreaterThan(0);
    const c = drive(1 / 30);
    expect(c.fallen).toBe(a.fallen);
    expect(Math.abs(riderSpeed(a) - riderSpeed(c))).toBeLessThan(0.3);
  });
});
