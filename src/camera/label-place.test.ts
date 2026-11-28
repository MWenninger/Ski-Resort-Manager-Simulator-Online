import { describe, expect, it } from 'vitest';
import { LABEL_MARGIN, localRect, overlapArea, placeLabel, type Rect } from './label-place';

const VIEWPORT = { w: 1280, h: 720 };
const SIZE = { w: 200, h: 40 };

const rectAt = (p: { x: number; y: number }): Rect => ({ x: p.x, y: p.y, w: SIZE.w, h: SIZE.h });

describe('placeLabel (Bau-Label am Mauszeiger)', () => {
  it('setzt das Label rechts unterhalb des Zeigers, wenn Platz ist', () => {
    const p = placeLabel({ x: 600, y: 300 }, SIZE, VIEWPORT, []);
    expect(p.x).toBeGreaterThan(600);
    expect(p.y).toBeGreaterThan(300);
  });

  it('klemmt am rechten und unteren Rand und weicht nach links oben aus', () => {
    const p = placeLabel({ x: 1270, y: 715 }, SIZE, VIEWPORT, []);
    expect(p.x + SIZE.w).toBeLessThanOrEqual(VIEWPORT.w - LABEL_MARGIN);
    expect(p.y + SIZE.h).toBeLessThanOrEqual(VIEWPORT.h - LABEL_MARGIN);
    // Das Label liegt links vom Zeiger, nicht darüber.
    expect(p.x + SIZE.w).toBeLessThan(1270);
  });

  it('hält am linken und oberen Rand den Abstand ein', () => {
    const p = placeLabel({ x: 2, y: 2 }, SIZE, VIEWPORT, []);
    expect(p.x).toBeGreaterThanOrEqual(LABEL_MARGIN);
    expect(p.y).toBeGreaterThanOrEqual(LABEL_MARGIN);
  });

  it('weicht einem Rechteck aus, das rechts unten vom Zeiger liegt', () => {
    const toolbar: Rect = { x: 400, y: 650, w: 480, h: 60 };
    const anchor = { x: 600, y: 640 };
    // Ohne Hindernis läge das Label rechts unten und überdeckte die Leiste.
    expect(overlapArea(rectAt(placeLabel(anchor, SIZE, VIEWPORT, [])), toolbar)).toBeGreaterThan(0);
    const p = placeLabel(anchor, SIZE, VIEWPORT, [toolbar]);
    expect(overlapArea(rectAt(p), toolbar)).toBe(0);
  });

  it('weicht einem kleinen Parkplatz-Label aus, das rechts unten vom Zeiger steht', () => {
    const anchor = { x: 600, y: 300 };
    const parking: Rect = { x: 620, y: 322, w: 110, h: 24 };
    expect(overlapArea(rectAt(placeLabel(anchor, SIZE, VIEWPORT, [])), parking)).toBeGreaterThan(0);
    expect(overlapArea(rectAt(placeLabel(anchor, SIZE, VIEWPORT, [parking])), parking)).toBe(0);
  });

  it('localRect rechnet auf den Ursprung um und lässt leere Flächen weg', () => {
    expect(localRect({ left: 120, top: 80, width: 50, height: 20 }, { left: 20, top: 30 })).toEqual({ x: 100, y: 50, w: 50, h: 20 });
    expect(localRect({ left: 5, top: 5, width: 0, height: 20 }, { left: 0, top: 0 })).toBeNull();
    expect(localRect({ left: 5, top: 5, width: 10, height: 0 }, { left: 0, top: 0 })).toBeNull();
  });

  it('überlappt nie, wenn irgendwo Platz ist', () => {
    const avoid: Rect[] = [
      { x: 0, y: 0, w: 300, h: 400 },
      { x: 960, y: 0, w: 320, h: 500 },
      { x: 400, y: 640, w: 480, h: 80 },
    ];
    for (let x = 0; x <= VIEWPORT.w; x += 80) {
      for (let y = 0; y <= VIEWPORT.h; y += 60) {
        const p = placeLabel({ x, y }, SIZE, VIEWPORT, avoid);
        const area = avoid.reduce((sum, r) => sum + overlapArea(rectAt(p), r), 0);
        // Nur wenn der Zeiger selbst fast in einem Hindernis steckt, kann keine Ecke frei sein; hier reicht der Zeiger-Raster.
        const anyFree = [
          { x: x + 18, y: y + 22 },
          { x: x - SIZE.w - 14, y: y + 22 },
          { x: x + 18, y: y - SIZE.h - 14 },
          { x: x - SIZE.w - 14, y: y - SIZE.h - 14 },
        ].some((c) => {
          const cx = Math.min(Math.max(c.x, LABEL_MARGIN), VIEWPORT.w - SIZE.w - LABEL_MARGIN);
          const cy = Math.min(Math.max(c.y, LABEL_MARGIN), VIEWPORT.h - SIZE.h - LABEL_MARGIN);
          return avoid.every((r) => overlapArea(rectAt({ x: cx, y: cy }), r) === 0);
        });
        if (anyFree) expect(area).toBe(0);
      }
    }
  });

  it('nimmt bei lauter Hindernissen die kleinste Überdeckung', () => {
    const big: Rect = { x: 0, y: 0, w: 1280, h: 720 };
    const small: Rect = { x: 618, y: 322, w: 40, h: 20 };
    const p = placeLabel({ x: 600, y: 300 }, SIZE, VIEWPORT, [big]);
    // Überall gleich (Label liegt ganz im großen Rechteck): der erste Kandidat gewinnt.
    expect(p.x).toBeGreaterThan(600);
    const q = placeLabel({ x: 600, y: 300 }, SIZE, VIEWPORT, [small]);
    expect(overlapArea(rectAt(q), small)).toBe(0);
  });

  it('liegt immer im Bildschirm', () => {
    const avoid: Rect[] = [{ x: 500, y: 300, w: 300, h: 200 }];
    for (let x = -50; x <= VIEWPORT.w + 50; x += 90) {
      for (let y = -50; y <= VIEWPORT.h + 50; y += 70) {
        const p = placeLabel({ x, y }, SIZE, VIEWPORT, avoid);
        expect(p.x).toBeGreaterThanOrEqual(LABEL_MARGIN);
        expect(p.y).toBeGreaterThanOrEqual(LABEL_MARGIN);
        expect(p.x + SIZE.w).toBeLessThanOrEqual(VIEWPORT.w - LABEL_MARGIN);
        expect(p.y + SIZE.h).toBeLessThanOrEqual(VIEWPORT.h - LABEL_MARGIN);
      }
    }
  });
});

describe('overlapArea', () => {
  it('ist 0 für getrennte und berührende Rechtecke, sonst die Schnittfläche', () => {
    expect(overlapArea({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(0);
    expect(overlapArea({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(25);
  });
});
