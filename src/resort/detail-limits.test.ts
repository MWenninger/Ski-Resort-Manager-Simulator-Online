import { describe, expect, it } from 'vitest';
import { SMOKE_POINT_CAP, anyAnchorWithin, detailRange } from './detail-limits';

describe('Reichweite der Kleinteile', () => {
  it('niedrig: aus; mittel und hoch: Reichweite der Gebäude-Nahstufe', () => {
    expect(detailRange('low', 150)).toBe(0);
    expect(detailRange('medium', 220)).toBe(220);
    expect(detailRange('high', 300)).toBe(300);
    expect(SMOKE_POINT_CAP.low).toBe(0);
    expect(SMOKE_POINT_CAP.high).toBeLessThanOrEqual(300);
    expect(SMOKE_POINT_CAP.medium).toBeLessThan(SMOKE_POINT_CAP.high);
  });

  it('Anker im Umkreis: Abstand in der Ebene, Höhe über dem Boden zählt mit, Reichweite 0 = nie', () => {
    const anchors = [100, 0, 500, 500];
    expect(anyAnchorWithin(anchors, 0, 0, 0, 120)).toBe(true);
    expect(anyAnchorWithin(anchors, 0, 0, 0, 90)).toBe(false);
    expect(anyAnchorWithin(anchors, 0, 0, 80, 120)).toBe(false);
    expect(anyAnchorWithin(anchors, 0, 0, 0, 0)).toBe(false);
    expect(anyAnchorWithin([], 0, 0, 0, 500)).toBe(false);
  });
});
