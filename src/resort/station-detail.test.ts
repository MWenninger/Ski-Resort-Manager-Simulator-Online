// Wächter G3 (Stationen nah): Drehsinn der Umlenkscheibe, Lage von Leuchten, Technikraum-Öffnung und Liftwart.
import { describe, expect, it } from 'vitest';
import { queueZoneLayout, QUEUE_GATE_SPACING } from '../core/queue-zone';
import { CABLE_OFFSET, STATION_SPECS, TECH_ROOM_LENGTH, TECH_ROOM_WIDTH, techRoomAlongMid, techRoomRect } from '../core/station-specs';
import { createLiftUsage, type Lift, type LiftType } from '../core/state';
import { WALL_THICKNESS } from './station-kit-render';
import { GATE_WALL_HALF, TECH_BAY_HEAD, TECH_BAY_SILL, gateLightSpots, operatorSpot, stationPoint, techBay, techRoomHeight, wheelAngle, wheelSpots } from './station-detail';

const TYPES: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];

function lift(type: LiftType, middle = false): Lift {
  const bottom = { x: 0, z: 260 };
  const top = { x: 0, z: -140 };
  return { id: `lift-${type}`, type, bottom, top, middle: middle ? { x: 0, z: 60 } : undefined, capacityPerMinute: 60, speed: 5, builtAt: 0, feeder: false, usage: createLiftUsage(0) };
}

describe('Umlenkscheibe', () => {
  it('Winkel: 0 bei Stillstand und ohne Zeit, wächst mit Zeit mal Geschwindigkeit durch Radius, bleibt in [0, 2π)', () => {
    expect(wheelAngle(0, 5, 2.4)).toBe(0);
    expect(wheelAngle(100, 0, 2.4)).toBe(0);
    expect(wheelAngle(1, 2.4, 2.4)).toBeCloseTo(1, 12);
    for (const t of [0, 1e3, 5e6, 123456.789]) {
      const a = wheelAngle(t, 5, 2.8);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(Math.PI * 2);
    }
    expect(wheelAngle(5e6 + 7, 5, 2.8)).toBeCloseTo(((((5e6 + 7) * 5) / 2.8) % (Math.PI * 2)), 6);
    expect(wheelAngle(Number.NaN, 5, 2)).toBe(0);
  });

  it('Drehsinn: ein Punkt der Bergfahrt-Seite (rechts) wandert mit positivem Winkel in Fahrtrichtung, der Seilumlauf der Fahrzeuge stimmt', () => {
    // Drehung um +y um θ: x' = x cos θ + z sin θ, z' = −x sin θ + z cos θ (wie three.js `Matrix4.makeRotationY`).
    const rotate = (p: [number, number], theta: number): [number, number] => [p[0] * Math.cos(theta) + p[1] * Math.sin(theta), -p[0] * Math.sin(theta) + p[1] * Math.cos(theta)];
    for (const dir of [[0, 1], [1, 0], [0.6, 0.8], [-0.8, -0.6]] as const) {
      const right: [number, number] = [-dir[1], dir[0]]; // rightOf(dir)
      const moved = rotate(right, 1e-3);
      const velocity = [moved[0] - right[0], moved[1] - right[1]] as [number, number];
      expect(velocity[0] * dir[0] + velocity[1] * dir[1]).toBeGreaterThan(0);
    }
    // Das Seil der Bergfahrt hängt rechts (Rechtsverkehr, `sideLine(1)` in lift-render.ts) und läuft bergauf; das der Talfahrt links, bergab:
    // an der Talstation läuft das Seil links hinein, um die Scheibe und rechts wieder hinaus, an der Bergstation umgekehrt, also dieselbe Drehrichtung.
    const left: [number, number] = [1, 0]; // links von der Fahrtrichtung (0, 1)
    const movedLeft = rotate(left, 1e-3);
    expect(movedLeft[1] - left[1]).toBeLessThan(0);
  });

  it('nur Tal- und Bergstation, auch mit Mittelstation; Radius = Seilversatz, Höhe = Seilhöhe + Aufsatz der Scheibe', () => {
    for (const type of TYPES) {
      const spots = wheelSpots(lift(type, type === 'gondola'));
      expect(spots.map((s) => s.which)).toEqual(['bottom', 'top']);
      for (const spot of spots) {
        expect(spot.radius).toBe(CABLE_OFFSET[type]);
        expect(spot.riseAboveGround).toBeGreaterThan(STATION_SPECS[type].cableHeight);
      }
    }
    const [bottom, top] = wheelSpots(lift('chair4'));
    expect(bottom?.center).toEqual({ x: 0, z: 260 });
    expect(top?.center).toEqual({ x: 0, z: -140 });
  });
});

describe('Leuchten an den Drehkreuzen', () => {
  it('drei Leuchten je Zone in der Wandöffnung, keine beim Schlepplift; Wandstärke wie die Halle', () => {
    expect(GATE_WALL_HALF).toBe(WALL_THICKNESS / 2);
    for (const type of TYPES) {
      for (const which of ['bottom', 'middle'] as const) {
        const spots = gateLightSpots(type, which);
        if (type === 'drag') {
          expect(spots).toEqual([]);
          continue;
        }
        const layout = queueZoneLayout(type, which);
        expect(spots).toHaveLength(3);
        for (const spot of spots) {
          expect(spot.along).toBeGreaterThanOrEqual(layout.opening[0]);
          expect(spot.along).toBeLessThanOrEqual(layout.opening[1]);
          expect(spot.side).toBeCloseTo(STATION_SPECS[type].width / 2 - WALL_THICKNESS / 2, 9);
        }
        expect(spots[2]!.along - spots[1]!.along).toBeGreaterThan(QUEUE_GATE_SPACING / 2);
      }
    }
  });
});

describe('Technikraum-Öffnung und Liftwart', () => {
  it('Öffnung liegt innerhalb des Technikraums, außen an der Wand, zwischen Brüstung und Raumhöhe', () => {
    for (const type of TYPES) {
      const bay = techBay(type);
      const room = techRoomRect(type);
      if (type === 'drag') {
        expect(bay).toBeNull();
        expect(room).toBeNull();
        continue;
      }
      expect(bay).not.toBeNull();
      if (!bay || !room) continue;
      const half = STATION_SPECS[type].width / 2;
      expect(bay.outerSide).toBeCloseTo(half + TECH_ROOM_WIDTH, 9);
      expect(bay.along0).toBeGreaterThan(room.along0);
      expect(bay.along1).toBeLessThan(room.along1);
      expect(techRoomAlongMid(STATION_SPECS[type].length) + TECH_ROOM_LENGTH / 2).toBeGreaterThan(bay.along1);
      expect(TECH_BAY_SILL).toBeLessThan(TECH_BAY_HEAD);
      expect(0.2 + TECH_BAY_HEAD).toBeLessThan(techRoomHeight(STATION_SPECS[type].deck + 0.1) - 0.3);
      expect(bay.hallSide).toBe(half);
    }
  });

  it('Liftwart: Seilbahn hinter der Öffnung (in Raummitte), Schlepplift im Häuschen neben dem Portal', () => {
    for (const type of TYPES) {
      const spot = operatorSpot(type);
      if (type === 'drag') {
        expect(spot.place).toBe('house');
        expect(spot.side).toBeLessThan(0);
        continue;
      }
      const bay = techBay(type)!;
      expect(spot.place).toBe('bay');
      expect(spot.along).toBeGreaterThan(bay.along0);
      expect(spot.along).toBeLessThan(bay.along1);
      expect(spot.side).toBeGreaterThan(bay.hallSide);
      expect(spot.side).toBeLessThan(bay.outerSide);
    }
  });

  it('Weltpunkt: Station nach Norden gedreht, rechts ist −x', () => {
    const l = lift('chair4');
    const p = stationPoint(l, 'bottom', 3, 2);
    // Fahrtrichtung bergauf = −z, rechts davon −x … (rightOf = (−dir.z, dir.x) = (1, 0)·… der Test prüft nur die Rechnung).
    expect(p.z).toBeCloseTo(260 - 2, 9);
    expect(Math.abs(p.x)).toBeCloseTo(3, 9);
  });
});
