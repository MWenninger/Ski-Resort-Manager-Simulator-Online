// Platzierung des Bau-Labels am Mauszeiger (Baustein „Hinweis am Mauszeiger“, Klasse `camera-label`): reine Geometrie, ohne DOM und Three.js.
// Das Label sitzt neben dem Zeiger, bleibt im Bildschirm (mit Randabstand) und weicht Rechtecken der Oberfläche aus
// (Werkzeugleiste, Werkzeug-Hinweis, HUD-Karten, Bau-Menü, Fenster).

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  w: number;
  h: number;
}

/** Rechteck: linke obere Ecke und Größe (Pixel). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Abstand zum Bildschirmrand in Pixeln (= `--sp-3`). */
export const LABEL_MARGIN = 12;
/** Abstand des Labels zum Zeiger: rechts bzw. unten (Pfeil und Hand haben dort ihre Spitze) … */
const GAP_AFTER = { x: 18, y: 22 };
/** … und links bzw. oben. */
const GAP_BEFORE = { x: 14, y: 14 };

/** Bildschirm-Rechteck eines DOM-Knotens in Koordinaten eines Ursprungs (z. B. uiRoot); `null` bei leerer Fläche. */
export function localRect(box: { left: number; top: number; width: number; height: number }, origin: { left: number; top: number }): Rect | null {
  if (box.width <= 0 || box.height <= 0) return null;
  return { x: box.left - origin.left, y: box.top - origin.top, w: box.width, h: box.height };
}

/** Fläche, in der sich zwei Rechtecke überdecken (0, wenn sie sich nicht berühren). */
export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function clamp(value: number, low: number, high: number): number {
  // Ist der Bildschirm kleiner als das Label, gewinnt die linke obere Ecke (Anfang des Textes bleibt sichtbar).
  return Math.max(low, Math.min(value, Math.max(low, high)));
}

/**
 * Linke obere Ecke des Labels. Vier Kandidaten in fester Reihenfolge: rechts unten, links unten, rechts oben, links
 * oben vom Zeiger; jeder wird in den Bildschirm geklemmt (Abstand `margin`). Der erste Kandidat, der keines der
 * `avoid`-Rechtecke berührt, gewinnt; ist keiner frei, der mit der kleinsten überdeckten Fläche.
 */
export function placeLabel(anchor: Point, size: Size, viewport: Size, avoid: readonly Rect[], margin: number = LABEL_MARGIN): Point {
  const right = anchor.x + GAP_AFTER.x;
  const left = anchor.x - size.w - GAP_BEFORE.x;
  const below = anchor.y + GAP_AFTER.y;
  const above = anchor.y - size.h - GAP_BEFORE.y;
  const candidates: Point[] = [
    { x: right, y: below },
    { x: left, y: below },
    { x: right, y: above },
    { x: left, y: above },
  ].map((p) => ({
    x: clamp(p.x, margin, viewport.w - size.w - margin),
    y: clamp(p.y, margin, viewport.h - size.h - margin),
  }));
  let best = candidates[0] as Point;
  let bestOverlap = Infinity;
  for (const candidate of candidates) {
    const rect: Rect = { x: candidate.x, y: candidate.y, w: size.w, h: size.h };
    let overlap = 0;
    for (const other of avoid) overlap += overlapArea(rect, other);
    if (overlap === 0) return candidate;
    if (overlap < bestOverlap) {
      best = candidate;
      bestOverlap = overlap;
    }
  }
  return best;
}
