import { describe, expect, it } from 'vitest';
import { pointOnPath } from './polyline';

describe('pointOnPath (Stationskoordinaten)', () => {
  const route = [
    { side: 0, along: 0, rise: 1 },
    { side: 4, along: 0, rise: 1 },
    { side: 4, along: 6, rise: 0 },
  ];

  it('liegt am Anfang, in der Mitte und am Ende des Weges, die Höhe wird mitgemischt', () => {
    expect(pointOnPath(route, 0)).toMatchObject({ side: 0, along: 0, rise: 1, headingSide: 1, headingAlong: 0 });
    // Länge 10: Anteil 0,7 = 7 m = 4 m quer plus 3 m längs.
    const mid = pointOnPath(route, 0.7);
    expect(mid.side).toBeCloseTo(4, 9);
    expect(mid.along).toBeCloseTo(3, 9);
    expect(mid.rise).toBeCloseTo(0.5, 9);
    expect(mid).toMatchObject({ headingSide: 0, headingAlong: 1 });
    expect(pointOnPath(route, 1)).toMatchObject({ side: 4, along: 6, rise: 0 });
  });

  it('klemmt den Anteil auf 0 bis 1 und lässt Wege ohne Höhe mit rise 0 laufen', () => {
    expect(pointOnPath(route, -3)).toMatchObject({ side: 0, along: 0 });
    expect(pointOnPath(route, 7)).toMatchObject({ side: 4, along: 6 });
    expect(pointOnPath([{ side: 0, along: 0 }, { side: 0, along: 2 }], 0.5).rise).toBe(0);
  });

  it('ein Weg ohne Länge bleibt am letzten Punkt und blickt in die gewählte Richtung', () => {
    const point = { side: 2, along: 3 };
    expect(pointOnPath([point, point], 0.5)).toMatchObject({ side: 2, along: 3, headingSide: 0, headingAlong: 1 });
    expect(pointOnPath([point, point], 0.5, { side: 1, along: 0 })).toMatchObject({ headingSide: 1, headingAlong: 0 });
  });
});
