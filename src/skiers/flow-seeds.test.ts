import { describe, expect, it } from 'vitest';
import { pointAlongPolyline } from '../core/geometry';
import { hashUnit } from '../core/hash';
import { flowAlong, flowLateral, walkAlong, FLOW_SKI_SPEED, FLOW_WALK_SPEED } from './display-flow';
import { FlowSeeds, flowSeed, polylineTable, seedAlong, seedLateral, tablePoint } from './flow-seeds';

describe('flow-seeds (W1L-f): gleiche Figurenwege wie die direkte Rechnung', () => {
  it('Strecke, Versatz und Können-Zufall stimmen mit display-flow überein', () => {
    for (const key of ['p1#0', 'p1#7', 'piste-42#123', '100,200>300,400#3']) {
      const seed = flowSeed(key);
      for (const t of [0, 13.7, 5000, 123456.5]) {
        const along = flowAlong(key, t, 812.5);
        expect(seedAlong(seed, t, 812.5, FLOW_SKI_SPEED)).toBeCloseTo(along, 9);
        expect(seedAlong(seed, t, 90, FLOW_WALK_SPEED)).toBeCloseTo(walkAlong(key, t, 90), 9);
        expect(seedLateral(seed, along)).toBeCloseTo(flowLateral(key, along), 12);
      }
      expect(seed.skill).toBe(hashUnit(key, 'skill'));
    }
  });

  it('FlowSeeds liefert die Werte zum Schlüssel <Strom>#<k> und wächst nur', () => {
    const seeds = new FlowSeeds();
    const first = seeds.get('p9', 3);
    expect(first).toHaveLength(3);
    expect(first[2]).toEqual(flowSeed('p9#2'));
    expect(seeds.get('p9', 5)[4]).toEqual(flowSeed('p9#4'));
    expect(seeds.get('p9', 2)).toHaveLength(5);
  });

  it('tablePoint entspricht pointAlongPolyline, auch vor dem Anfang, hinter dem Ende und mit Nullabschnitten', () => {
    const points = [
      { x: 0, z: 0 },
      { x: 30, z: 40 },
      { x: 30, z: 40 },
      { x: 130, z: 40 },
      { x: 130, z: -60 },
    ];
    const table = polylineTable(points);
    expect(polylineTable(points)).toBe(table);
    expect(table.length).toBeCloseTo(250, 9);
    const out = { x: 0, z: 0, dirX: 0, dirZ: 0 };
    for (const along of [-5, 0, 10, 50, 50.0001, 120, 150, 249.9, 250, 400]) {
      const expected = pointAlongPolyline(points, along);
      tablePoint(table, along, out);
      expect(out.x).toBeCloseTo(expected.point.x, 6);
      expect(out.z).toBeCloseTo(expected.point.z, 6);
      expect(out.dirX).toBeCloseTo(expected.direction.x, 9);
      expect(out.dirZ).toBeCloseTo(expected.direction.z, 9);
    }
  });
});
