import { describe, expect, it } from 'vitest';
import {
  angleDelta,
  BIG_MIN_SPAN,
  BIG_START_SPAN,
  bigScaleLimits,
  bigTransform,
  boxesOverlap,
  clampBigView,
  distanceToPolyline,
  initialBigView,
  labelBox,
  labelSpot,
  niceScaleLength,
  panBig,
  pickLine,
  resizeBigView,
  zoomBigAt,
  type BigView,
  type PickLine,
  type Pixel,
  clampMapRadius,
  DEFAULT_MAP_RADIUS,
  MAP_ZOOM_STAGES,
  MAX_MAP_RADIUS,
  MIN_MAP_RADIUS,
  nextZoomStage,
  smoothRadius,
  zoomRadiusByStep,
  zoomRadiusByWheel,
  arrowPolygon,
  hexColor,
  hillshade,
  MINI_REDRAW,
  MINI_SPAN,
  miniTransform,
  needsRedraw,
  northMarker,
  project,
  reliefColor,
  scaleAffine,
  unproject,
  worldToMini,
} from './map-math';

const VIEW = { x: 100, z: 200, heading: 0, size: 200 };

describe('Minikarte', () => {
  it('der Fahrer liegt in der Mitte', () => {
    for (const heading of [0, 1, Math.PI / 2, -2.4]) {
      const p = worldToMini({ ...VIEW, heading }, VIEW.x, VIEW.z);
      expect(p.px).toBeCloseTo(100, 6);
      expect(p.py).toBeCloseTo(100, 6);
    }
  });

  it('was vor dem Fahrer liegt, erscheint oben, was rechts liegt, rechts', () => {
    // Blick nach +x: vorn = +x, rechts (in Fahrtrichtung) = +z (Draufsicht, z nach unten)
    const ahead = worldToMini({ ...VIEW, heading: 0 }, VIEW.x + 50, VIEW.z);
    expect(ahead.px).toBeCloseTo(100, 6);
    expect(ahead.py).toBeLessThan(100);
    const right = worldToMini({ ...VIEW, heading: 0 }, VIEW.x, VIEW.z + 50);
    expect(right.px).toBeGreaterThan(100);
    expect(right.py).toBeCloseTo(100, 6);
    // Blick talwärts (+z): vorn = +z, rechts = −x
    const down = worldToMini({ ...VIEW, heading: Math.PI / 2 }, VIEW.x, VIEW.z + 50);
    expect(down.py).toBeLessThan(100);
    const rightDown = worldToMini({ ...VIEW, heading: Math.PI / 2 }, VIEW.x - 50, VIEW.z);
    expect(rightDown.px).toBeGreaterThan(100);
  });

  it('der Ausschnitt ist MINI_SPAN Meter breit', () => {
    const edge = worldToMini(VIEW, VIEW.x + MINI_SPAN / 2, VIEW.z);
    expect(edge.px).toBeCloseTo(100, 6);
    expect(edge.py).toBeCloseTo(0, 6);
  });

  it('Nordmarke liegt bei Blick nach Norden (−z) oben, bei Blick nach Osten links', () => {
    const north = northMarker({ ...VIEW, heading: -Math.PI / 2 }, 80);
    expect(north.px).toBeCloseTo(100, 6);
    expect(north.py).toBeCloseTo(20, 6);
    const east = northMarker({ ...VIEW, heading: 0 }, 80);
    expect(east.px).toBeCloseTo(20, 6);
    expect(east.py).toBeCloseTo(100, 6);
  });

  it('Abbildung und Umkehrung passen zusammen', () => {
    const m = miniTransform({ ...VIEW, heading: 0.9 });
    const p = project(m, 310, -40);
    const w = unproject(m, p.px, p.py);
    expect(w.x).toBeCloseTo(310, 6);
    expect(w.z).toBeCloseTo(-40, 6);
    const doubled = scaleAffine(m, 2);
    expect(project(doubled, 310, -40).px).toBeCloseTo(p.px * 2, 6);
  });
});

describe('Zoom der Minikarte', () => {
  it('Standard entspricht dem bisherigen Ausschnitt von 600 m', () => {
    expect(DEFAULT_MAP_RADIUS * 2).toBe(MINI_SPAN);
    const a = worldToMini(VIEW, VIEW.x + 300, VIEW.z);
    const b = worldToMini({ ...VIEW, span: 600 }, VIEW.x + 300, VIEW.z);
    expect(a.py).toBeCloseTo(b.py, 9);
  });

  it('kleinere Spannweite vergrößert die Karte, der Fahrer bleibt in der Mitte', () => {
    const near = worldToMini({ ...VIEW, span: 160 }, VIEW.x + 40, VIEW.z);
    const far = worldToMini({ ...VIEW, span: 2400 }, VIEW.x + 40, VIEW.z);
    expect(100 - near.py).toBeGreaterThan(100 - far.py);
    expect(worldToMini({ ...VIEW, span: 160 }, VIEW.x, VIEW.z).px).toBeCloseTo(100, 6);
  });

  it('Halbmesser bleibt zwischen 80 und 1200 m', () => {
    expect(clampMapRadius(10)).toBe(MIN_MAP_RADIUS);
    expect(clampMapRadius(99999)).toBe(MAX_MAP_RADIUS);
    expect(clampMapRadius(Number.NaN)).toBe(DEFAULT_MAP_RADIUS);
    let r = DEFAULT_MAP_RADIUS;
    for (let i = 0; i < 100; i++) r = zoomRadiusByWheel(r, -400);
    expect(r).toBe(MIN_MAP_RADIUS);
    for (let i = 0; i < 100; i++) r = zoomRadiusByWheel(r, 400);
    expect(r).toBe(MAX_MAP_RADIUS);
  });

  it('Mausrad: nach oben hinein (kleiner Halbmesser), nach unten heraus', () => {
    expect(zoomRadiusByWheel(300, -100)).toBeLessThan(300);
    expect(zoomRadiusByWheel(300, 100)).toBeGreaterThan(300);
  });

  it('Tasten: + hinein, − heraus, jeweils begrenzt', () => {
    expect(zoomRadiusByStep(300, 1)).toBeLessThan(300);
    expect(zoomRadiusByStep(300, -1)).toBeGreaterThan(300);
    expect(zoomRadiusByStep(MIN_MAP_RADIUS, 1)).toBe(MIN_MAP_RADIUS);
    expect(zoomRadiusByStep(MAX_MAP_RADIUS, -1)).toBe(MAX_MAP_RADIUS);
  });

  it('M schaltet reihum durch 120, 300, 700 und wieder zurück', () => {
    expect(MAP_ZOOM_STAGES).toEqual([120, 300, 700]);
    expect(nextZoomStage(120)).toBe(300);
    expect(nextZoomStage(300)).toBe(700);
    expect(nextZoomStage(700)).toBe(120);
    expect(nextZoomStage(1000)).toBe(120);
    expect(nextZoomStage(90)).toBe(120);
    expect(nextZoomStage(200)).toBe(300);
  });

  it('Glättung nähert sich dem Ziel, ohne Überschwingen und unabhängig von der Bildrate', () => {
    let a = 300;
    for (let i = 0; i < 30; i++) a = smoothRadius(a, 120, 1 / 60);
    let b = 300;
    for (let i = 0; i < 15; i++) b = smoothRadius(b, 120, 1 / 30);
    expect(a).toBeCloseTo(b, 6);
    expect(a).toBeGreaterThanOrEqual(120);
    expect(a).toBeLessThan(300);
    expect(smoothRadius(120.01, 120, 1)).toBe(120);
    expect(smoothRadius(300, 120, 0)).toBe(300);
  });
});

describe('Pfeil', () => {
  it('die Spitze zeigt in Richtung des Winkels', () => {
    const up = arrowPolygon(50, 50, -Math.PI / 2, 10);
    expect(up[0]?.px).toBeCloseTo(50, 6);
    expect(up[0]?.py).toBeCloseTo(40, 6);
    const right = arrowPolygon(50, 50, 0, 10);
    expect(right[0]?.px).toBeCloseTo(60, 6);
    expect(right).toHaveLength(4);
  });
});

describe('Neu zeichnen', () => {
  const base = { x: 0, z: 0, heading: 0, key: 'k' };

  it('zeichnet ohne früheren Stand, bei neuer Kennung, Bewegung und Drehung neu', () => {
    expect(needsRedraw(null, base, MINI_REDRAW)).toBe(true);
    expect(needsRedraw(base, { ...base, key: 'k2' }, MINI_REDRAW)).toBe(true);
    expect(needsRedraw(base, { ...base, x: 3 }, MINI_REDRAW)).toBe(true);
    expect(needsRedraw(base, { ...base, heading: 0.1 }, MINI_REDRAW)).toBe(true);
  });

  it('zeichnet bei kleinen Änderungen nicht neu', () => {
    expect(needsRedraw(base, { ...base, x: 0.5, z: 0.5, heading: 0.01 }, MINI_REDRAW)).toBe(false);
  });

  it('der Winkelabstand läuft über ±π hinweg richtig', () => {
    expect(angleDelta(3.1, -3.1)).toBeCloseTo(2 * Math.PI - 6.2, 9);
    expect(needsRedraw({ ...base, heading: 3.13 }, { ...base, heading: -3.13 }, MINI_REDRAW)).toBe(false);
  });
});

describe('Gelände-Schattierung', () => {
  const scale = { minHeight: 0, maxHeight: 2000, treeLine: 1700 };

  it('ebenes Gelände bleibt unverändert hell, zum Licht geneigt heller, abgewandt dunkler', () => {
    expect(hillshade(10, 10, 10, 10, 20)).toBeCloseTo(1, 9);
    // Licht kommt aus Nordwest: nach Westen und Norden fallende Hänge sind dem Licht zugewandt
    const lit = hillshade(0, 10, 0, 10, 20);
    const dark = hillshade(10, 0, 10, 0, 20);
    expect(lit).toBeGreaterThan(1);
    expect(dark).toBeLessThan(1);
  });

  it('die Farbe geht mit der Höhe von Wiese zu Schnee und bleibt im Wertebereich', () => {
    const low = reliefColor(0, scale, 1);
    const high = reliefColor(2000, scale, 1);
    expect(low[1]).toBeGreaterThan(low[0]);
    expect(high[0]).toBeGreaterThan(low[0]);
    for (const shade of [0.45, 1, 1.45]) {
      for (const h of [-100, 0, 900, 1700, 2000, 3000]) {
        for (const v of reliefColor(h, scale, shade)) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(255);
        }
      }
    }
  });

  it('Hex-Farbe wird zu CSS-Text', () => {
    expect(hexColor(0x2a6fdb)).toBe('#2a6fdb');
    expect(hexColor(0x000010)).toBe('#000010');
  });
});

// --- Große Karte ---------------------------------------------------------------------------------------------------

const EXTENT = { width: 6000, depth: 4000 };
const bigView = (over: Partial<BigView> = {}): BigView => ({ cx: 0, cz: 0, scale: 1, width: 1000, height: 600, ...over });

describe('Große Karte: Ansicht', () => {
  it('Norden ist oben, Osten rechts, die Mitte liegt in der Bildmitte', () => {
    const m = bigTransform(bigView({ cx: 100, cz: 200, scale: 2 }));
    expect(project(m, 100, 200)).toEqual({ px: 500, py: 300 });
    expect(project(m, 100, 100).py).toBeLessThan(300);
    expect(project(m, 150, 200).px).toBeGreaterThan(500);
    const back = unproject(m, 640, 120);
    expect(project(m, back.x, back.z).px).toBeCloseTo(640, 6);
  });

  it('Maßstabsgrenzen: ganz heraus passt die ganze Karte, ganz hinein 150 m über die Breite', () => {
    const limits = bigScaleLimits(EXTENT, 1000, 600);
    expect(limits.min).toBeCloseTo(Math.min(1000 / 6000, 600 / 4000), 9);
    expect(limits.max).toBeCloseTo(1000 / BIG_MIN_SPAN, 9);
    const out = clampBigView(bigView({ scale: 0.0001 }), EXTENT);
    expect(out.scale).toBeCloseTo(limits.min, 9);
    expect(clampBigView(bigView({ scale: 99 }), EXTENT).scale).toBeCloseTo(limits.max, 9);
  });

  it('beim Öffnen 1.500 m breit und auf den Fahrer zentriert; am Rand geklemmt', () => {
    const v = initialBigView(EXTENT, 1000, 600, 200, -300);
    expect(v.scale).toBeCloseTo(1000 / BIG_START_SPAN, 9);
    expect(v.cx).toBeCloseTo(200, 6);
    expect(v.cz).toBeCloseTo(-300, 6);
    const edge = initialBigView(EXTENT, 1000, 600, 2990, -1990);
    const m = bigTransform(edge);
    const corner = project(m, 3000, -2000);
    expect(corner.px).toBeLessThanOrEqual(1000 + 1e-6);
    expect(corner.py).toBeGreaterThanOrEqual(-1e-6);
  });

  it('ist die ganze Karte sichtbar, bleibt die Mitte bei 0 (zentriert)', () => {
    const v = clampBigView(bigView({ cx: 900, cz: -700, scale: bigScaleLimits(EXTENT, 1000, 600).min }), EXTENT);
    // Breite passt genau (kein Spielraum in x), Höhe hat Spielraum
    expect(v.cx).toBeCloseTo(0, 6);
    expect(Math.abs(v.cz)).toBeLessThanOrEqual(1e-6 + (4000 - 600 / v.scale) / 2);
  });

  it('Zoom um den Zeiger hält den Weltpunkt unter dem Zeiger fest', () => {
    const view = initialBigView(EXTENT, 1000, 600, 0, 0);
    for (const pixels of [-300, -100, 100]) {
      const before = unproject(bigTransform(view), 700, 150);
      const next = zoomBigAt(view, EXTENT, pixels, 700, 150);
      const after = project(bigTransform(next), before.x, before.z);
      expect(after.px).toBeCloseTo(700, 4);
      expect(after.py).toBeCloseTo(150, 4);
    }
    expect(zoomBigAt(view, EXTENT, -100, 500, 300).scale).toBeGreaterThan(view.scale);
    expect(zoomBigAt(view, EXTENT, 100, 500, 300).scale).toBeLessThan(view.scale);
  });

  it('Zoom bleibt in den Grenzen', () => {
    let view = initialBigView(EXTENT, 1000, 600, 0, 0);
    for (let i = 0; i < 60; i++) view = zoomBigAt(view, EXTENT, -400, 100, 100);
    expect(view.scale).toBeCloseTo(bigScaleLimits(EXTENT, 1000, 600).max, 9);
    for (let i = 0; i < 80; i++) view = zoomBigAt(view, EXTENT, 400, 900, 500);
    expect(view.scale).toBeCloseTo(bigScaleLimits(EXTENT, 1000, 600).min, 9);
  });

  it('Verschieben: die Welt folgt der Maus, nicht über den Kartenrand hinaus', () => {
    const view = initialBigView(EXTENT, 1000, 600, 0, 0);
    const p = project(bigTransform(view), 100, 100);
    const moved = panBig(view, EXTENT, 50, -30);
    const q = project(bigTransform(moved), 100, 100);
    expect(q.px).toBeCloseTo(p.px + 50, 6);
    expect(q.py).toBeCloseTo(p.py - 30, 6);
    const far = panBig(view, EXTENT, -1e7, 1e7);
    const corner = project(bigTransform(far), -3000, 2000);
    expect(corner.px).toBeLessThanOrEqual(1e-6);
    expect(corner.py).toBeGreaterThanOrEqual(600 - 1e-6);
  });

  it('neue Größe behält Mitte und Maßstab', () => {
    const view = initialBigView(EXTENT, 1000, 600, 100, 100);
    const next = resizeBigView(view, EXTENT, 1400, 800);
    expect(next.width).toBe(1400);
    expect(next.cx).toBeCloseTo(100, 6);
    expect(next.scale).toBeCloseTo(view.scale, 9);
  });
});

describe('Große Karte: Treffer und Beschriftung', () => {
  const px = (x: number, y: number): Pixel => ({ px: x, py: y });

  it('Abstand zu einem Linienzug: Strecke, Ecke, Endpunkt', () => {
    const line = [px(0, 0), px(100, 0), px(100, 100)];
    expect(distanceToPolyline(line, 50, 7)).toBeCloseTo(7, 9);
    expect(distanceToPolyline(line, 110, 50)).toBeCloseTo(10, 9);
    expect(distanceToPolyline(line, 130, -40)).toBeCloseTo(50, 9);
    expect(distanceToPolyline([], 0, 0)).toBe(Number.POSITIVE_INFINITY);
    expect(distanceToPolyline([px(3, 4)], 0, 0)).toBeCloseTo(5, 9);
  });

  const lift: PickLine = { id: 'lift-1', kind: 'lift', points: [px(0, 0), px(200, 0)] };
  const piste: PickLine = { id: 'piste-1', kind: 'piste', points: [px(0, 4), px(200, 4)], halfWidth: 2 };

  it('trifft innerhalb des Radius, außerhalb nicht', () => {
    expect(pickLine([lift], 100, 9)?.id).toBe('lift-1');
    expect(pickLine([lift], 100, 11)).toBeNull();
    expect(pickLine([], 0, 0)).toBeNull();
  });

  it('bei Gleichstand gewinnt der Lift; sonst die nähere Linie', () => {
    expect(pickLine([piste, lift], 100, 2)?.id).toBe('lift-1');
    expect(pickLine([lift, piste], 100, 2)?.id).toBe('lift-1');
    // deutlich näher an der Piste, innerhalb ihrer Breite
    expect(pickLine([lift, { ...piste, halfWidth: 20 }], 100, 15)?.id).toBe('piste-1');
    // Piste weit näher als der Lift
    expect(pickLine([lift, { ...piste, points: [px(0, 30), px(200, 30)] }], 100, 31)?.id).toBe('piste-1');
  });

  it('eine breite Piste trifft überall in ihrer gezeichneten Breite', () => {
    const wide: PickLine = { id: 'piste-w', kind: 'piste', points: [px(0, 0), px(200, 0)], halfWidth: 40 };
    expect(pickLine([wide], 100, 38, 1)?.id).toBe('piste-w');
    expect(pickLine([wide], 100, 45, 1)).toBeNull();
  });

  it('Beschriftung: Mitte nach Bogenlänge, Text bleibt aufrecht, zu kurze Linien fallen weg', () => {
    const spot = labelSpot([px(0, 0), px(200, 0)], 50);
    expect(spot?.px).toBeCloseTo(100, 9);
    expect(spot?.angle).toBeCloseTo(0, 9);
    // nach links unten verlaufend: auf den lesbaren Winkel gedreht
    const back = labelSpot([px(200, 0), px(0, 100)], 50);
    expect(Math.abs(back?.angle ?? 9)).toBeLessThanOrEqual(Math.PI / 2 + 1e-9);
    // Knick: die Mitte liegt auf dem längeren zweiten Stück
    const bent = labelSpot([px(0, 0), px(10, 0), px(10, 90)], 20);
    expect(bent?.px).toBeCloseTo(10, 9);
    expect(bent?.py).toBeCloseTo(40, 9);
    expect(labelSpot([px(0, 0), px(40, 0)], 50)).toBeNull();
    expect(labelSpot([], 10)).toBeNull();
  });

  it('Beschriftungsfelder: drehen die Hülle, Überdeckung wird erkannt', () => {
    const flat = labelBox({ px: 100, py: 100, angle: 0 }, 60, 16);
    expect(flat).toEqual({ x0: 70, y0: 92, x1: 130, y1: 108 });
    const steep = labelBox({ px: 100, py: 100, angle: Math.PI / 2 }, 60, 16);
    expect(steep.y1 - steep.y0).toBeCloseTo(60, 9);
    expect(boxesOverlap(flat, labelBox({ px: 120, py: 104, angle: 0 }, 60, 16))).toBe(true);
    expect(boxesOverlap(flat, labelBox({ px: 100, py: 140, angle: 0 }, 60, 16))).toBe(false);
  });

  it('Maßstabsbalken: größte runde Länge innerhalb der Höchstbreite', () => {
    expect(niceScaleLength(0.5, 140)).toBe(200);
    expect(niceScaleLength(10, 140)).toBe(10);
    expect(niceScaleLength(0.01, 140)).toBe(5000);
    expect(niceScaleLength(0.1, 140)).toBe(1000);
  });
});
