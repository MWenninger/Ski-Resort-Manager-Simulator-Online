// Rodung der Anstell-Zone: Bäume in der Zone hinter der Talstation und neben der Mittelstation werden ausgeblendet.
import { describe, expect, it } from 'vitest';
import { exitRampLayout, QUEUE_LANE_WIDTH, queueSlot, queueSlotCount, queueZonePath, STATION_SPECS, stationFrame, toWorld, type StationKind } from '../core/station-layout';
import type { Lift, LiftType } from '../core/state';
import { createLiftUsage } from '../core/state';
import {
  clearingKey,
  computeClearing,
  LIFT_CLEARING_HALF_WIDTH,
  QUEUE_CLEARING_MARGIN,
  QUEUE_ZONE_CLEARING_MARGIN,
  stationClearingRadius,
  TreeIndex,
  type TreeSet,
} from './trees';

function lift(type: LiftType, middle = false): Lift {
  return {
    id: 'lift-1',
    type,
    bottom: { x: 100, z: 300 },
    ...(middle ? { middle: { x: 160, z: 160 } } : {}),
    top: { x: 200, z: 20 },
    capacityPerMinute: 40,
    speed: 5,
    builtAt: 0,
    feeder: true,
    usage: createLiftUsage(0),
  };
}

function treesAt(points: readonly { x: number; z: number }[]): TreeSet {
  const count = points.length;
  const set: TreeSet = {
    count,
    id: Uint32Array.from({ length: count }, (_, i) => i),
    x: new Float32Array(count),
    y: new Float32Array(count),
    z: new Float32Array(count),
    scale: new Float32Array(count).fill(1),
    rotation: new Float32Array(count),
    shade: new Float32Array(count).fill(0.5),
  };
  points.forEach((p, i) => {
    set.x[i] = p.x;
    set.z[i] = p.z;
  });
  return set;
}

describe('Rodung der Anstell-Zone', () => {
  const types: readonly LiftType[] = ['drag', 'chair4', 'chair6', 'chair8', 'gondola'];

  it('Bäume auf den Plätzen der Zone hinter der Talstation werden ausgeblendet, auch weit hinter der Station', () => {
    for (const type of types) {
      const l = lift(type);
      const frame = stationFrame(l, 'bottom');
      const path = queueZonePath(type, 'bottom');
      const points = [];
      for (let i = 0; i < queueSlotCount(path); i++) {
        const slot = queueSlot(path, i);
        points.push(toWorld(frame, slot.side, slot.along));
      }
      const trees = treesAt(points);
      const cleared = computeClearing(trees, new TreeIndex(trees), [], [l]);
      expect(Array.from(cleared).every((c) => c === 1)).toBe(true);
    }
  });

  it('Ein Baum weit neben und hinter der Zone bleibt stehen', () => {
    const l = lift('chair6');
    const frame = stationFrame(l, 'bottom');
    const far = toWorld(frame, 0, -60);
    const trees = treesAt([far, toWorld(frame, 60, 0), toWorld(frame, 0, 0)]);
    const cleared = computeClearing(trees, new TreeIndex(trees), [], [l]);
    // Der Baum 60 m seitlich bzw. 60 m hinter der Mitte steht noch (Rodung der Halle als Kapsel plus Zone), der in der Mitte nicht.
    expect(cleared[0]).toBe(0);
    expect(cleared[1]).toBe(0);
    expect(cleared[2]).toBe(1);
    expect(QUEUE_CLEARING_MARGIN).toBeGreaterThan(0);
  });

  it('Neben der Reihe der Wartenden (5 m daneben) bleibt ein Baum stehen: die Rodung folgt der Reihe', () => {
    for (const type of ['chair4', 'chair6', 'chair8', 'gondola'] as const) {
      const l = lift(type);
      const frame = stationFrame(l, 'bottom');
      const layout = queueZonePath(type, 'bottom').layout;
      // Hinter dem äußeren Ende der Reihe (zur Rückwand hin versetzt): 5 m über Reihe und Rand hinaus.
      const side = layout.rowEndSide;
      const along = layout.gateAlong - (QUEUE_LANE_WIDTH / 2 + QUEUE_ZONE_CLEARING_MARGIN + 5);
      const beside = toWorld(frame, side, along);
      // Außerhalb der übrigen Rodungen: Kapsel der Halle und Liftschneise.
      const half = STATION_SPECS[type].length / 2;
      const alongGap = Math.max(0, Math.abs(along) - half);
      expect(Math.hypot(side, alongGap)).toBeGreaterThan(stationClearingRadius(type));
      expect(Math.hypot(side, along)).toBeGreaterThan(LIFT_CLEARING_HALF_WIDTH);
      const trees = treesAt([beside]);
      expect(computeClearing(trees, new TreeIndex(trees), [], [l])[0], type).toBe(0);
    }
  });

  it('Halle jeder Station (Tal, Mitte, Berg) samt Kronenrand frei, ein Baum weit seitlich daneben bleibt (Paket B1: Kapsel statt 18-m-Kreis)', () => {
    for (const type of ['drag', 'chair4', 'chair6', 'chair8', 'gondola'] as const) {
      const l = lift(type, type === 'gondola');
      const kinds: (StationKind | 'top')[] = type === 'gondola' ? ['bottom', 'middle', 'top'] : ['bottom', 'top'];
      for (const which of kinds) {
        const frame = stationFrame(l, which);
        const spec = STATION_SPECS[type];
        const halfW = spec.width / 2 + 3;
        const halfL = spec.length / 2 + 3;
        // Ecken der Halle plus je 3 m Kronenrand (schräg 4,2 m) (beim Schlepplift auf der Seite des Häuschens).
        const corners = [-1, 1].flatMap((s) => [-1, 1].map((a) => toWorld(frame, -spec.houseOffset + s * halfW, a * halfL)));
        const trees = treesAt([...corners, toWorld(frame, -(stationClearingRadius(type) + 30), 0)]);
        const cleared = computeClearing(trees, new TreeIndex(trees), [], [l]);
        expect(Array.from(cleared.slice(0, 4)), `${type} ${which}`).toEqual([1, 1, 1, 1]);
        expect(cleared[4], `${type} ${which}`).toBe(0);
      }
    }
  });

  it('Mittelstation: Plätze der Zone rechts neben der Station werden ebenfalls freigeräumt', () => {
    const l = lift('gondola', true);
    const kinds: StationKind[] = ['bottom', 'middle'];
    for (const which of kinds) {
      const frame = stationFrame(l, which);
      const path = queueZonePath('gondola', which);
      const points = [];
      for (let i = 0; i < queueSlotCount(path); i++) {
        const slot = queueSlot(path, i);
        points.push(toWorld(frame, slot.side, slot.along));
      }
      const trees = treesAt(points);
      const cleared = computeClearing(trees, new TreeIndex(trees), [], [l]);
      expect(Array.from(cleared).every((c) => c === 1)).toBe(true);
    }
  });

  it('Ausstiegsrampe an der Bergstation: Bäume auf der Rampe werden freigeräumt, der Schlepplift hat keine', () => {
    for (const type of types) {
      const l = lift(type);
      const ramp = exitRampLayout(type);
      const frame = stationFrame(l, 'top');
      // Rampe quer zur Wand: von der Wand (`side0`) bis zum Fuß (`side1`) auf Höhe der Öffnung.
      const mid = (ramp.side0 + ramp.side1) / 2;
      const points = [
        toWorld(frame, ramp.side1, ramp.gateAlong),
        toWorld(frame, mid, ramp.gateAlong),
        toWorld(frame, ramp.side1 - 0.5, ramp.opening[0] + 0.3),
        toWorld(frame, ramp.side0 + 0.5, ramp.gateAlong),
      ];
      const trees = treesAt(points);
      const cleared = computeClearing(trees, new TreeIndex(trees), [], [l]);
      expect(Array.from(cleared).every((c) => c === 1)).toBe(true);
    }
    // Weit hinter dem Rampenfuß steht ein Baum noch.
    const l = lift('chair6');
    const ramp = exitRampLayout('chair6');
    const trees = treesAt([toWorld(stationFrame(l, 'top'), ramp.side1 + 30, ramp.gateAlong)]);
    expect(computeClearing(trees, new TreeIndex(trees), [], [l])[0]).toBe(0);
  });

  it('Kennung der Schneisen kennt den Lifttyp (Umbau ändert die Zone)', () => {
    expect(clearingKey([], [lift('chair4')])).not.toBe(clearingKey([], [lift('chair8')]));
    expect(clearingKey([], [lift('chair4')])).toBe(clearingKey([], [lift('chair4')]));
  });
});
