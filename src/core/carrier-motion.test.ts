import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { rightOf, STATION_LENGTH } from './geometry';
import { LOAD_ALONG } from './station-layout';
import type { LiftType } from './state';
import {
  carrierPosition,
  chairLayout,
  DETACHABLE,
  nextBoarding,
  realFromVirtual,
  riderSlots,
  STATION_SPEED_RATIO,
  TURN_SPEED_RATIO,
  virtualFromReal,
  type CarrierLayout,
} from './carrier-motion';
import { CABLE_OFFSET, SEATS_PER_CARRIER } from './station-layout';
import { buildVehicle } from '../resort/lift-vehicles';
import { LIFT_TYPE_SPECS } from '../resort/rules';

const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];
const liftOf = (type: LiftType) => ({ type, speed: LIFT_TYPE_SPECS[type].speed, capacityPerMinute: LIFT_TYPE_SPECS[type].capacityPerMinute });
/** Abstand außerhalb der Stationen wie zuvor: Geschwindigkeit × 60 / Kapazität × Plätze. */
const nominal = (type: LiftType): number => ((LIFT_TYPE_SPECS[type].speed * 60) / LIFT_TYPE_SPECS[type].capacityPerMinute) * SEATS_PER_CARRIER[type];

/**
 * Halbe Breite (quer) und halbe Tiefe (in Fahrtrichtung) eines Fahrzeugs (m): größte Ausdehnung der gezeichneten Geometrie
 * (`buildVehicle` aus lift-vehicles.ts, feste Teile und Glas, Seil bei x = 0). Ändert sich das Modell, ändern sich die Maße mit.
 */
function vehicleHalf(type: LiftType): { across: number; depth: number } {
  const vehicle = buildVehicle(type, 0);
  const box = new THREE.Box3();
  for (const geometry of [vehicle.solid, vehicle.glass]) {
    if (!geometry) continue;
    geometry.computeBoundingBox();
    if (geometry.boundingBox) box.union(geometry.boundingBox);
  }
  return { across: Math.max(-box.min.x, box.max.x), depth: Math.max(-box.min.z, box.max.z) };
}

/** Lage und Fahrtrichtung eines Fahrzeugs in Stationskoordinaten der Talstation (side, along), wie lift-render.ts zeichnet. */
function stationPose(type: LiftType, p: ReturnType<typeof carrierPosition>): { side: number; along: number; hs: number; ha: number } {
  const off = CABLE_OFFSET[type];
  if (p.turning?.end === 'bottom') {
    const phi = p.turning.t * Math.PI;
    return { side: -off * Math.cos(phi), along: -off * Math.sin(phi), hs: Math.sin(phi), ha: -Math.cos(phi) };
  }
  return p.goingUp ? { side: off, along: p.along, hs: 0, ha: 1 } : { side: -off, along: p.along, hs: 0, ha: -1 };
}

type Corner = readonly [number, number];
function rectangle(pose: { side: number; along: number; hs: number; ha: number }, across: number, depth: number): Corner[] {
  const cx = -pose.ha;
  const cz = pose.hs;
  const out: Corner[] = [];
  for (const [a, b] of [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ] as const) {
    out.push([pose.side + pose.hs * depth * b + cx * across * a, pose.along + pose.ha * depth * b + cz * across * a]);
  }
  return out;
}
function overlaps(a: Corner[], b: Corner[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < 4; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % 4]!;
      const nx = q[1] - p[1];
      const nz = p[0] - q[0];
      const project = (r: Corner[]): [number, number] => {
        let lo = Infinity;
        let hi = -Infinity;
        for (const c of r) {
          const d = c[0] * nx + c[1] * nz;
          lo = Math.min(lo, d);
          hi = Math.max(hi, d);
        }
        return [lo, hi];
      };
      const [a0, a1] = project(a);
      const [b0, b1] = project(b);
      if (a1 <= b0 + 1e-6 || b1 <= a0 + 1e-6) return false;
    }
  }
  return true;
}

describe('Vorfahren: Abbildung virtuelle → echte Strecke', () => {
  const length = 900;

  it('4er und Schlepplift fahren gleichmäßig durch (keine Verlangsamung)', () => {
    for (const type of ['drag', 'chair4'] as const) {
      expect(DETACHABLE[type]).toBe(false);
      const layout = chairLayout(liftOf(type), length, 400);
      expect(layout.virtualLoop).toBeCloseTo(layout.loop, 9);
      expect(layout.realStops).toEqual([0, layout.loop]);
      for (const u of [0, 3.3, 17, 450, layout.loop - 1]) expect(realFromVirtual(layout, u)).toBeCloseTo(u, 9);
    }
  });

  it('stetig, streng monoton, Anfang und Ende fest, Umkehrung stimmt (6er, 8er, Gondel mit und ohne Mittelstation)', () => {
    for (const type of ['chair6', 'chair8', 'gondola'] as const) {
      for (const middle of [null, 450, 30]) {
        const layout = chairLayout(liftOf(type), length, middle);
        expect(realFromVirtual(layout, 0)).toBe(0);
        expect(realFromVirtual(layout, layout.virtualLoop)).toBeCloseTo(layout.loop, 6);
        let previous = -1;
        const steps = 20000;
        // Im Schleifenkörper nur sammeln (rund 540.000 `expect` kosteten Sekunden), einmal am Ende prüfen.
        let nonIncreasing = -1;
        let tooFast = -1;
        let worstInverse = 0;
        let worstInverseAt = -1;
        for (let k = 0; k <= steps; k++) {
          const u = (layout.virtualLoop * k) / steps;
          const s = realFromVirtual(layout, u);
          if (nonIncreasing < 0 && !(s > previous)) nonIncreasing = k;
          // Stetig: nie schneller als die Seilgeschwindigkeit (ds/du ≤ 1).
          if (tooFast < 0 && k > 0 && s - previous > layout.virtualLoop / steps + 1e-9) tooFast = k;
          const inverseError = Math.abs(virtualFromReal(layout, s) - u);
          // NaN fällt bei `>` durch; deshalb ausdrücklich als Fehler werten.
          if (Number.isNaN(inverseError) || inverseError > worstInverse) {
            worstInverse = inverseError;
            worstInverseAt = k;
          }
          previous = s;
        }
        expect(nonIncreasing, `erster Schritt ohne Anstieg (${type}, Mittelstation ${String(middle)})`).toBe(-1);
        expect(tooFast, `erster Schritt schneller als das Seil (${type}, Mittelstation ${String(middle)})`).toBe(-1);
        // gleiche Schwelle wie toBeCloseTo(u, 6): |Abweichung| < 5e-7
        expect(worstInverse, `größte Abweichung der Umkehrung bei Schritt ${worstInverseAt} (${type}, Mittelstation ${String(middle)})`).toBeLessThan(5e-7);
      }
    }
  });

  it('der Umlauf ist periodisch: nach einem virtuellen Umlauf dieselbe Lage, Umlauf-Nummer + 1', () => {
    for (const type of TYPES) {
      const lift = liftOf(type);
      const layout = chairLayout(lift, length, type === 'gondola' ? 450 : null);
      const period = layout.virtualLoop / lift.speed;
      for (const t of [0, 7.3, 123.4, 1000]) {
        for (const i of [0, 1, layout.count - 1]) {
          const a = carrierPosition(t, lift.speed, layout, length, i);
          const b = carrierPosition(t + period, lift.speed, layout, length, i);
          expect(b.along).toBeCloseTo(a.along, 5);
          expect(b.goingUp).toBe(a.goingUp);
          expect(b.lap).toBe(a.lap + 1);
        }
      }
    }
  });

  it('Lage stetig in der Zeit: kein Sprung von Bild zu Bild', () => {
    for (const type of ['chair6', 'gondola'] as const) {
      const lift = liftOf(type);
      const layout = chairLayout(lift, length, type === 'gondola' ? 450 : null);
      const dt = 0.02;
      let previous = carrierPosition(0, lift.speed, layout, length, 3);
      for (let t = dt; t < layout.virtualLoop / lift.speed; t += dt) {
        const p = carrierPosition(t, lift.speed, layout, length, 3);
        if (!p.turning && !previous.turning && p.goingUp === previous.goingUp) {
          expect(Math.abs(p.along - previous.along)).toBeLessThanOrEqual(lift.speed * dt + 1e-6);
        }
        previous = p;
      }
    }
  });

  it('in der Station rücken die Fahrzeuge auf 0,3 × Abstand zusammen (größer als die Fahrzeugtiefe), außerhalb bleibt der Abstand', () => {
    for (const type of ['chair6', 'chair8', 'gondola'] as const) {
      const layout = chairLayout(liftOf(type), length);
      expect(layout.spacing).toBeGreaterThan(nominal(type) * 0.97);
      expect(layout.spacing).toBeLessThan(nominal(type) * 1.03);
      // Zwei aufeinanderfolgende Fahrzeuge auf der Bergfahrt in der Talstation (beide zwischen 0 und halber Stationslänge).
      const u = virtualFromReal(layout, 0.5);
      const gap = realFromVirtual(layout, u + layout.spacing) - realFromVirtual(layout, u);
      expect(gap).toBeLessThanOrEqual(STATION_LENGTH[type] / 2);
      expect(gap).toBeCloseTo(STATION_SPEED_RATIO * layout.spacing, 6);
      expect(gap).toBeGreaterThan(2 * vehicleHalf(type).depth + 0.5);
      // Mitten auf der Strecke: echter Abstand = virtueller Abstand.
      const free = virtualFromReal(layout, length / 2);
      expect(realFromVirtual(layout, free + layout.spacing) - realFromVirtual(layout, free)).toBeCloseTo(layout.spacing, 6);
      expect(TURN_SPEED_RATIO).toBeGreaterThanOrEqual(STATION_SPEED_RATIO);
    }
  });

  it('Fahrzeuge schieben sich in der Talstation (Wendekurve und Strecke) nicht ineinander', () => {
    for (const type of TYPES) {
      const lift = liftOf(type);
      const layout = chairLayout(lift, length);
      const { across, depth } = vehicleHalf(type);
      const reach = STATION_LENGTH[type] / 2 + 10;
      const interval = layout.spacing / lift.speed;
      for (let t = 0; t < interval; t += interval / 60) {
        const near: Corner[][] = [];
        for (let i = 0; i < layout.count; i++) {
          const p = carrierPosition(t, lift.speed, layout, length, i);
          if (p.along > reach) continue;
          near.push(rectangle(stationPose(type, p), across, depth));
        }
        for (let a = 0; a < near.length; a++) {
          for (let b = a + 1; b < near.length; b++) expect(overlaps(near[a]!, near[b]!)).toBe(false);
        }
      }
    }
  });

  it('der Takt an der Einstiegslinie bleibt die Kapazität; der Umlauf wird nur um die langsame Stationszeit länger', () => {
    for (const type of TYPES) {
      const lift = liftOf(type);
      const layout = chairLayout(lift, length);
      const first = nextBoarding(100, lift.speed, layout, length, LOAD_ALONG[type]);
      expect(first).not.toBeNull();
      const takt = (SEATS_PER_CARRIER[type] * 60) / lift.capacityPerMinute;
      expect(first!.interval).toBeGreaterThan(takt * 0.97);
      expect(first!.interval).toBeLessThan(takt * 1.03);
      // Mittlere Fahrzeuge je Minute über viele Takte gleich der Kapazität (bis auf die Rundung der Fahrzeugzahl).
      let time = 100;
      let passes = 0;
      while (time < 100 + 600) {
        const next = nextBoarding(time, lift.speed, layout, length, LOAD_ALONG[type])!;
        time = next.at + 1e-6;
        passes++;
      }
      expect(passes / 10).toBeGreaterThan((lift.capacityPerMinute / SEATS_PER_CARRIER[type]) * 0.96);
      expect(passes / 10).toBeLessThan((lift.capacityPerMinute / SEATS_PER_CARRIER[type]) * 1.04);
      // Umlaufzeit: echte Umlaufzeit plus die Verzögerung in den langsamen Stücken (sonst nichts).
      const half = STATION_LENGTH[type] / 2;
      const extra = DETACHABLE[type] ? 2 * (2 * half * (1 / STATION_SPEED_RATIO - 1) + layout.turn * (1 / TURN_SPEED_RATIO - 1)) : 0;
      expect(layout.virtualLoop).toBeCloseTo(layout.loop + extra, 6);
    }
  });
});

describe('nextBoarding: das nächste Fahrzeug an der Einstiegslinie', () => {
  const length = 760;
  const check = (type: LiftType, layout: CarrierLayout, line: number): void => {
    const lift = liftOf(type);
    for (const t of [0, 3.7, 55.5, 1234.5]) {
      const next = nextBoarding(t, lift.speed, layout, length, line)!;
      expect(next.wait).toBeGreaterThan(0);
      expect(next.wait).toBeLessThanOrEqual(next.interval + 1e-9);
      expect(next.at).toBeCloseTo(t + next.wait, 9);
      // Zur vorhergesagten Zeit steht genau dieses Fahrzeug an der Einstiegslinie und fährt bergauf, im angegebenen Umlauf.
      const p = carrierPosition(next.at, lift.speed, layout, length, next.index);
      expect(p.along).toBeCloseTo(line, 6);
      expect(p.goingUp).toBe(true);
      expect(p.turning).toBeNull();
      expect(p.lap).toBe(next.lap);
      // Dazwischen erreicht kein anderes Fahrzeug die Linie.
      for (let i = 0; i < layout.count; i++) {
        if (i === next.index) continue;
        const before = carrierPosition(t, lift.speed, layout, length, i);
        const after = carrierPosition(next.at - 1e-6, lift.speed, layout, length, i);
        const crossed = after.goingUp && !after.turning && after.along >= line && (!before.goingUp || before.turning !== null || before.along < line);
        expect(crossed).toBe(false);
      }
      // Der Umlauf bleibt bis oben derselbe: dieselben Plätze sind besetzt (seatOccupied hängt an Fahrzeug und Umlauf).
      for (let dt = 0; dt < (length - line) / lift.speed; dt += 7) {
        const ride = carrierPosition(next.at + dt, lift.speed, layout, length, next.index);
        if (!ride.goingUp) break;
        expect(ride.lap).toBe(next.lap);
      }
      // Kurz danach ist das nächste Fahrzeug dran, einen Takt später.
      const following = nextBoarding(next.at + 1e-6, lift.speed, layout, length, line)!;
      expect(following.index).not.toBe(next.index);
      expect(following.at - next.at).toBeCloseTo(next.interval, 6);
    }
  };

  it('Talstation, alle Typen', () => {
    for (const type of TYPES) check(type, chairLayout(liftOf(type), length), LOAD_ALONG[type]);
  });

  it('Mittelstation der Gondel', () => {
    const layout = chairLayout(liftOf('gondola'), length, 380);
    check('gondola', layout, 380 + LOAD_ALONG.gondola);
  });

  it('stehender Lift: kein Fahrzeug', () => {
    const layout = chairLayout(liftOf('chair6'), length);
    expect(nextBoarding(10, 0, layout, length, LOAD_ALONG.chair6)).toBeNull();
  });
});

const chair = { type: 'chair4' as const, speed: LIFT_TYPE_SPECS.chair4.speed, capacityPerMinute: LIFT_TYPE_SPECS.chair4.capacityPerMinute };

describe('Umlauf der Fahrzeuge auf der Anzeigeuhr', () => {
  it('ein Sessel fährt mit Seilgeschwindigkeit je Anzeige-Spielsekunde bergauf, dann bergab', () => {
    const length = 1000;
    const layout = chairLayout(chair, length);
    const start = carrierPosition(0, chair.speed, layout, length, 0);
    expect(start).toEqual({ along: 0, goingUp: true, lap: 0, turning: null });
    const later = carrierPosition(10, chair.speed, layout, length, 0);
    expect(later.along).toBeCloseTo(10 * chair.speed, 6);
    expect(later.goingUp).toBe(true);
    // Oben folgt die Wendekurve in der Station, dann die Talfahrt.
    const topTurn = carrierPosition((length + layout.turn / 2) / chair.speed, chair.speed, layout, length, 0);
    expect(topTurn.turning?.end).toBe('top');
    expect(topTurn.turning?.t).toBeCloseTo(0.5, 6);
    const down = carrierPosition((length + layout.turn + 100) / chair.speed, chair.speed, layout, length, 0);
    expect(down.goingUp).toBe(false);
    expect(down.turning).toBeNull();
    expect(down.along).toBeCloseTo(length - 100, 6);
    const bottomTurn = carrierPosition((2 * length + layout.turn * 1.5) / chair.speed, chair.speed, layout, length, 0);
    expect(bottomTurn.turning?.end).toBe('bottom');
    const next = carrierPosition((2 * length + 2 * layout.turn + 1) / chair.speed, chair.speed, layout, length, 0);
    expect(next.lap).toBe(1);
    expect(next.goingUp).toBe(true);
  });

  it('Fahrzeuge folgen im festen Abstand und bleiben auf der Strecke', () => {
    const length = 640;
    const layout = chairLayout(chair, length);
    expect(layout.count * layout.spacing).toBeCloseTo(2 * length + 2 * layout.turn, 6);
    for (let i = 0; i < layout.count; i++) {
      const p = carrierPosition(123.4, chair.speed, layout, length, i);
      expect(p.along).toBeGreaterThanOrEqual(0);
      expect(p.along).toBeLessThanOrEqual(length);
    }
  });

  it('Plätze der Bergfahrt passen zu den gezeichneten Sitzen', () => {
    const length = 1200;
    const layout = chairLayout(chair, length);
    const seatsUp = (layout.count / 2) * SEATS_PER_CARRIER.chair4;
    expect(riderSlots(chair, length) / seatsUp).toBeGreaterThan(0.9);
    expect(riderSlots(chair, length) / seatsUp).toBeLessThan(1.1);
    expect(riderSlots({ speed: 0, capacityPerMinute: 10 }, length)).toBe(0);
  });
});

describe('Rechts der Fahrtrichtung (Karte von oben, Norden = −z)', () => {
  it('nach Norden fahrend liegt rechts Osten (+x), nach Osten fahrend Süden (+z)', () => {
    expect(rightOf({ x: 0, z: -1 })).toEqual({ x: 1, z: 0 });
    expect(rightOf({ x: 1, z: 0 })).toEqual({ x: -0, z: 1 });
    expect(rightOf({ x: 0, z: 1 })).toEqual({ x: -1, z: 0 });
  });
});

describe('Mittelstation: Kabinen fahren langsam durch', () => {
  it('Kabinen fahren in der Mittelstation langsam durch (Abstand 0,3 × Abstand außerhalb)', () => {
    const type: LiftType = 'gondola';
    const lift = { type, speed: LIFT_TYPE_SPECS[type].speed, capacityPerMinute: LIFT_TYPE_SPECS[type].capacityPerMinute };
    const length = 1200;
    const middle = 600;
    const layout = chairLayout(lift, length, middle);
    const half = STATION_LENGTH[type] / 2;
    // Zwei aufeinanderfolgende Kabinen: innerhalb der Mittelstation (middle ± half) rücken sie auf 0,3 × den Abstand zusammen.
    const inside: number[] = [];
    const outside: number[] = [];
    for (let time = 0; time < 400; time += 0.2) {
      const a = carrierPosition(time, lift.speed, layout, length, 0);
      const b = carrierPosition(time, lift.speed, layout, length, 1);
      if (!a.goingUp || !b.goingUp || a.turning || b.turning || a.lap !== b.lap) continue;
      const gap = Math.abs(a.along - b.along);
      if (Math.abs(a.along - middle) < half - 6 && Math.abs(b.along - middle) < half - 6) inside.push(gap);
      else if (Math.abs(a.along - middle) > half + 40 && Math.abs(b.along - middle) > half + 40 && a.along > half + 40 && a.along < length - half - 40) outside.push(gap);
    }
    expect(inside.length).toBeGreaterThan(0);
    expect(outside.length).toBeGreaterThan(0);
    const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(mean(inside)).toBeCloseTo(mean(outside) * STATION_SPEED_RATIO, 0);
  });
});
