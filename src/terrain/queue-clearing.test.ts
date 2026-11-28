// Rodung der Anstell-Zone: Bäume in der Zone hinter der Talstation und neben der Mittelstation werden ausgeblendet.
import { describe, expect, it } from 'vitest';
import { exitRampLayout, QUEUE_LANE_WIDTH, queueLaneAlong, queueSlot, queueSlotCount, queueZonePath, stationFrame, toWorld, type StationKind } from '../core/station-layout';
import type { Lift, LiftType } from '../core/state';
import { createLiftUsage } from '../core/state';
import { clearingKey, computeClearing, QUEUE_CLEARING_MARGIN, QUEUE_ZONE_CLEARING_MARGIN, TreeIndex, type TreeSet } from './trees';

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
    // Der Baum 60 m seitlich bzw. 60 m hinter der Mitte steht noch (Rodung 18 m Kreis plus Zone), der in der Mitte nicht.
    expect(cleared[0]).toBe(0);
    expect(cleared[1]).toBe(0);
    expect(cleared[2]).toBe(1);
    expect(QUEUE_CLEARING_MARGIN).toBeGreaterThan(0);
  });

  it('Neben den Gassen (gut 5 m seitlich hinter der Station) bleibt ein Baum stehen: die Rodung folgt der L-Form der Zone', () => {
    for (const type of ['chair4', 'chair6', 'chair8', 'gondola'] as const) {
      const l = lift(type);
      const frame = stationFrame(l, 'bottom');
      const path = queueZonePath(type, 'bottom');
      const layout = path.layout;
      const outerLane = queueLaneAlong(layout, layout.lanes - 1);
      // Links neben dem Ende der äußersten Gasse (die Treppe liegt rechts): 5 m über Weg, Gasse und Rand hinaus.
      const side = -(layout.laneLength / 2 + QUEUE_LANE_WIDTH + QUEUE_ZONE_CLEARING_MARGIN + 5);
      const beside = toWorld(frame, side, outerLane);
      // Außerhalb der übrigen Rodungen (Stationskreis 18 m, Liftschneise 10 m ab der Talstation).
      expect(Math.hypot(side, outerLane)).toBeGreaterThan(20);
      const trees = treesAt([beside]);
      expect(computeClearing(trees, new TreeIndex(trees), [], [l])[0], type).toBe(0);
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
      const side = (ramp.side0 + ramp.side1) / 2;
      const mid = (ramp.rampStartAlong + ramp.rampEndAlong) / 2;
      const points = [
        toWorld(frame, side, ramp.rampEndAlong),
        toWorld(frame, side, mid),
        toWorld(frame, ramp.side1 - 0.5, mid),
        toWorld(frame, ramp.side0 + 0.5, ramp.gateAlong),
      ];
      const trees = treesAt(points);
      const cleared = computeClearing(trees, new TreeIndex(trees), [], [l]);
      expect(Array.from(cleared).every((c) => c === 1)).toBe(true);
    }
    // Weit hinter dem Rampenfuß steht ein Baum noch.
    const l = lift('chair6');
    const ramp = exitRampLayout('chair6');
    const trees = treesAt([toWorld(stationFrame(l, 'top'), (ramp.side0 + ramp.side1) / 2, ramp.rampEndAlong + 30)]);
    expect(computeClearing(trees, new TreeIndex(trees), [], [l])[0]).toBe(0);
  });

  it('Kennung der Schneisen kennt den Lifttyp (Umbau ändert die Zone)', () => {
    expect(clearingKey([], [lift('chair4')])).not.toBe(clearingKey([], [lift('chair8')]));
    expect(clearingKey([], [lift('chair4')])).toBe(clearingKey([], [lift('chair4')]));
  });
});
