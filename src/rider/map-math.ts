// Rechnen der Karten im Fahrmodus (rein, kein DOM): Weltkoordinate → Kartenpixel, Drehung und Zoom der Minikarte, Ansicht der
// großen Karte (Norden oben, Zoom um den Zeiger, Verschieben, Trefferprüfung, Beschriftung), Gelände-Schattierung und die
// Regel, wann neu gezeichnet wird.
// Weltachsen wie überall: x nach rechts, z in Richtung Tal; die Karte zeigt das Gebiet von oben, Gipfel (−z) oben.
import type { Vec2 } from '../core/state';

/** Affine Abbildung Welt (x, z) → Pixel: px = a·x + c·z + e, py = b·x + d·z + f (wie `CanvasRenderingContext2D.setTransform`). */
export interface Affine {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

export interface Pixel {
  readonly px: number;
  readonly py: number;
}

/** Wendet die Abbildung auf einen Weltpunkt an. */
export function project(m: Affine, x: number, z: number): Pixel {
  return { px: m.a * x + m.c * z + m.e, py: m.b * x + m.d * z + m.f };
}

/** Kehrt die Abbildung um: Pixel → Welt (Pixel auf der Karte). */
export function unproject(m: Affine, px: number, py: number): Vec2 {
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-12) return { x: 0, z: 0 };
  const dx = px - m.e;
  const dy = py - m.f;
  return { x: (m.d * dx - m.c * dy) / det, z: (m.a * dy - m.b * dx) / det };
}

/** Hängt eine gleichmäßige Vergrößerung an (z. B. Gerätepixel-Verhältnis). */
export function scaleAffine(m: Affine, k: number): Affine {
  return { a: m.a * k, b: m.b * k, c: m.c * k, d: m.d * k, e: m.e * k, f: m.f * k };
}

// --- Minikarte -------------------------------------------------------------------------------------------------------

/** Kantenlänge des Ausschnitts der Minikarte (m) bei Standard-Zoom: 600 m um den Fahrer. */
export const MINI_SPAN = 600;

/** Zoom der Minikarte als Halbmesser des Ausschnitts (m): Standard, Grenzen und die drei Stufen der Taste M. */
export const DEFAULT_MAP_RADIUS = MINI_SPAN / 2;
export const MIN_MAP_RADIUS = 80;
export const MAX_MAP_RADIUS = 1200;
export const MAP_ZOOM_STAGES: readonly number[] = [120, 300, 700];
/** Zoom je Bildpunkt Mausrad (Faktor exp(Pixel · Rate)) und je Tastendruck (+/−). */
export const MAP_ZOOM_PER_PIXEL = 0.002;
export const MAP_ZOOM_KEY_FACTOR = 1.4;
/** Zeitkonstante der Zoom-Glättung (s). */
export const MAP_ZOOM_TAU = 0.15;

/** Halbmesser auf die erlaubten Grenzen bringen. */
export function clampMapRadius(radius: number): number {
  if (!Number.isFinite(radius)) return DEFAULT_MAP_RADIUS;
  return Math.min(MAX_MAP_RADIUS, Math.max(MIN_MAP_RADIUS, radius));
}

/** Mausrad: nach unten (positiv) herauszoomen (größerer Halbmesser), nach oben hereinzoomen; `pixels` = Bildpunkte des Rads. */
export function zoomRadiusByWheel(radius: number, pixels: number): number {
  return clampMapRadius(radius * Math.exp(pixels * MAP_ZOOM_PER_PIXEL));
}

/** Taste: `direction` +1 = hereinzoomen (kleinerer Halbmesser, Taste +), −1 = herauszoomen (Taste −). */
export function zoomRadiusByStep(radius: number, direction: 1 | -1): number {
  return clampMapRadius(direction > 0 ? radius / MAP_ZOOM_KEY_FACTOR : radius * MAP_ZOOM_KEY_FACTOR);
}

/** Nächste Stufe der Taste M: die kleinste Stufe über dem Halbmesser, sonst wieder die erste (reihum). */
export function nextZoomStage(radius: number): number {
  const first = MAP_ZOOM_STAGES[0] ?? DEFAULT_MAP_RADIUS;
  return MAP_ZOOM_STAGES.find((stage) => stage > radius * 1.02) ?? first;
}

/** Glättung im Logarithmus (gleichmäßig beim Hinein- und Herauszoomen), unabhängig von der Bildrate. */
export function smoothRadius(current: number, target: number, dt: number): number {
  if (!(dt > 0)) return current;
  const k = Math.exp(-dt / MAP_ZOOM_TAU);
  const next = Math.exp(Math.log(target) + (Math.log(current) - Math.log(target)) * k);
  return Math.abs(next - target) < 0.05 ? target : next;
}

export interface MiniView {
  /** Fahrerposition (Mitte der Minikarte). */
  readonly x: number;
  readonly z: number;
  /** Fahrtrichtung (Winkel in der x-z-Ebene, 0 = +x, π/2 = +z); sie zeigt nach oben. */
  readonly heading: number;
  /** Kantenlänge der quadratischen Minikarte (Pixel). */
  readonly size: number;
  /** Kantenlänge des Ausschnitts (m); fehlt = `MINI_SPAN`. */
  readonly span?: number;
}

/**
 * Abbildung der Minikarte: Fahrer in der Mitte, Fahrtrichtung nach oben, `MINI_SPAN` Meter über die Kantenlänge.
 * Rechts vom Fahrer liegt rechts im Bild.
 */
export function miniTransform(view: MiniView): Affine {
  const s = view.size / (view.span ?? MINI_SPAN);
  const cos = Math.cos(view.heading);
  const sin = Math.sin(view.heading);
  const c = view.size / 2;
  // vorwärts = dx·cos + dz·sin, rechts = −dx·sin + dz·cos (dx, dz relativ zum Fahrer)
  return {
    a: -s * sin,
    c: s * cos,
    e: c - s * (-view.x * sin + view.z * cos),
    b: -s * cos,
    d: -s * sin,
    f: c + s * (view.x * cos + view.z * sin),
  };
}

/** Weltpunkt → Pixel der Minikarte. */
export function worldToMini(view: MiniView, x: number, z: number): Pixel {
  return project(miniTransform(view), x, z);
}

/** Lage der Nordmarke (Gipfelrichtung −z) auf einem Kreis mit Halbmesser `radius` um die Mitte der Minikarte. */
export function northMarker(view: MiniView, radius: number): Pixel {
  const forward = -Math.sin(view.heading);
  const right = -Math.cos(view.heading);
  return { px: view.size / 2 + right * radius, py: view.size / 2 - forward * radius };
}

/** Pixel je Meter einer Abbildung (bei gleichmäßiger Vergrößerung). */
export function metersToPixels(m: Affine): number {
  return Math.hypot(m.a, m.b);
}

// --- Große Karte -----------------------------------------------------------------------------------------------------
// Norden (Gipfel, −z) oben, nie gedreht. Ansicht = Mittelpunkt (Welt) und Maßstab (Pixel je Meter) auf einer Zeichenfläche
// `width` × `height` (CSS-Pixel). Zoomen hält den Punkt unter dem Mauszeiger fest, Verschieben zieht die Welt mit.

/** Ausdehnung der Karte: x von −width/2 bis +width/2, z von −depth/2 (Gipfel) bis +depth/2 (Tal). */
export interface MapExtent {
  readonly width: number;
  readonly depth: number;
}

export interface BigView {
  /** Weltpunkt in der Bildmitte. */
  readonly cx: number;
  readonly cz: number;
  /** Pixel je Meter. */
  readonly scale: number;
  /** Größe der Zeichenfläche (CSS-Pixel). */
  readonly width: number;
  readonly height: number;
}

/** Breite des Ausschnitts (m) beim Öffnen und kleinste Breite beim Hineinzoomen. */
export const BIG_START_SPAN = 1500;
export const BIG_MIN_SPAN = 150;
/** Zoom je Bildpunkt Mausrad (Faktor exp(Pixel · Rate)). */
export const BIG_ZOOM_PER_PIXEL = 0.0015;
/** Eine Bewegung unter so vielen Pixeln gilt als Klick, nicht als Ziehen. */
export const BIG_DRAG_THRESHOLD = 4;
/** Trefferradius für Linien (Pixel) und Vorrang der Lifte (Pixel Abzug), wenn Lift und Piste gleich nah sind. */
export const BIG_PICK_RADIUS = 10;
export const BIG_LIFT_BIAS = 3;

/** Abbildung Welt → Pixel der Ansicht (Norden oben). */
export function bigTransform(view: BigView): Affine {
  return { a: view.scale, b: 0, c: 0, d: view.scale, e: view.width / 2 - view.scale * view.cx, f: view.height / 2 - view.scale * view.cz };
}

/** Erlaubter Maßstab: ganz heraus = die ganze Karte passt hinein, ganz hinein = `BIG_MIN_SPAN` Meter über die Breite. */
export function bigScaleLimits(extent: MapExtent, width: number, height: number): { readonly min: number; readonly max: number } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const min = Math.min(w / extent.width, h / extent.depth);
  return { min, max: Math.max(min, w / BIG_MIN_SPAN) };
}

/** Ansicht in die Grenzen zwingen: Maßstab im erlaubten Bereich, Mitte so, dass der Ausschnitt nicht über die Karte hinausragt (zu kleine Karte: zentriert). */
export function clampBigView(view: BigView, extent: MapExtent): BigView {
  const limits = bigScaleLimits(extent, view.width, view.height);
  const scale = Math.min(limits.max, Math.max(limits.min, Number.isFinite(view.scale) ? view.scale : limits.min));
  const halfW = view.width / 2 / scale;
  const halfH = view.height / 2 / scale;
  const fit = (center: number, half: number, size: number): number => {
    const room = size / 2 - half;
    return room <= 0 ? 0 : Math.min(room, Math.max(-room, Number.isFinite(center) ? center : 0));
  };
  return { ...view, scale, cx: fit(view.cx, halfW, extent.width), cz: fit(view.cz, halfH, extent.depth) };
}

/** Ansicht beim Öffnen: `BIG_START_SPAN` Meter breit, auf (x, z) zentriert (geklemmt). */
export function initialBigView(extent: MapExtent, width: number, height: number, x: number, z: number): BigView {
  return clampBigView({ cx: x, cz: z, scale: Math.max(1, width) / BIG_START_SPAN, width, height }, extent);
}

/** Zoom um den Punkt (px, py): der Weltpunkt darunter bleibt dort. `pixels` > 0 heraus, < 0 hinein (Bildpunkte des Mausrads). */
export function zoomBigAt(view: BigView, extent: MapExtent, pixels: number, px: number, py: number): BigView {
  const before = unproject(bigTransform(view), px, py);
  const limits = bigScaleLimits(extent, view.width, view.height);
  const scale = Math.min(limits.max, Math.max(limits.min, view.scale * Math.exp(-pixels * BIG_ZOOM_PER_PIXEL)));
  return clampBigView({ ...view, scale, cx: before.x - (px - view.width / 2) / scale, cz: before.z - (py - view.height / 2) / scale }, extent);
}

/** Verschieben um (dx, dy) Pixel: die Welt folgt der Maus. */
export function panBig(view: BigView, extent: MapExtent, dx: number, dy: number): BigView {
  return clampBigView({ ...view, cx: view.cx - dx / view.scale, cz: view.cz - dy / view.scale }, extent);
}

/** Neue Größe der Zeichenfläche: gleicher Weltausschnitt in der Mitte, gleicher Maßstab (geklemmt). */
export function resizeBigView(view: BigView, extent: MapExtent, width: number, height: number): BigView {
  return clampBigView({ ...view, width, height }, extent);
}

/** Kürzester Abstand (Pixel) eines Punkts zum Linienzug; unendlich ohne Punkte. */
export function distanceToPolyline(points: readonly Pixel[], px: number, py: number): number {
  let best = Number.POSITIVE_INFINITY;
  const first = points[0];
  if (points.length === 1 && first) return Math.hypot(px - first.px, py - first.py);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const dx = b.px - a.px;
    const dy = b.py - a.py;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((px - a.px) * dx + (py - a.py) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(px - (a.px + t * dx), py - (a.py + t * dy)));
  }
  return best;
}

/** Eine anklickbare Linie der Karte (Lift oder Piste) in Bildpixeln; `halfWidth` = halbe gezeichnete Breite der Piste (Pixel). */
export interface PickLine {
  readonly id: string;
  readonly kind: 'lift' | 'piste';
  readonly points: readonly Pixel[];
  readonly halfWidth?: number;
}

/**
 * Welche Linie liegt unter dem Zeiger? Der Abstand zählt bis zum Rand der gezeichneten Breite (innerhalb einer breiten Piste 0);
 * Treffer bis `radius` Pixel. Der nächste gewinnt, Lifte mit `liftBias` Pixeln Vorsprung, bei Gleichstand der Lift. Sonst null.
 */
export function pickLine<T extends PickLine>(lines: readonly T[], px: number, py: number, radius = BIG_PICK_RADIUS, liftBias = BIG_LIFT_BIAS): T | null {
  let best: T | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    const dist = Math.max(0, distanceToPolyline(line.points, px, py) - (line.halfWidth ?? 0));
    if (dist > radius) continue;
    const score = dist - (line.kind === 'lift' ? liftBias : 0);
    if (score < bestScore || (score === bestScore && best?.kind !== 'lift' && line.kind === 'lift')) {
      best = line;
      bestScore = score;
    }
  }
  return best;
}

export interface LabelSpot {
  readonly px: number;
  readonly py: number;
  /** Drehung des Textes (Radiant), immer lesbar von links nach rechts (−π/2 bis π/2). */
  readonly angle: number;
}

/**
 * Stelle für eine Beschriftung entlang eines Linienzugs: Mitte nach Bogenlänge, Text in Richtung der Linie (aufrecht).
 * Null, wenn die Linie kürzer ist als `minFactor` mal die Textbreite (die Beschriftung würde über die Linie hinausragen).
 */
export function labelSpot(points: readonly Pixel[], textWidth: number, minFactor = 1.2): LabelSpot | null {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) total += Math.hypot(b.px - a.px, b.py - a.py);
  }
  if (!(total > 0) || total < textWidth * minFactor) return null;
  let left = total / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const len = Math.hypot(b.px - a.px, b.py - a.py);
    if (len <= 0) continue;
    if (left <= len) {
      const t = left / len;
      let angle = Math.atan2(b.py - a.py, b.px - a.px);
      if (angle > Math.PI / 2) angle -= Math.PI;
      else if (angle < -Math.PI / 2) angle += Math.PI;
      return { px: a.px + (b.px - a.px) * t, py: a.py + (b.py - a.py) * t, angle };
    }
    left -= len;
  }
  return null;
}

/** Rechteck einer gedrehten Beschriftung (Pixel, achsenparallele Hülle) mit Textbreite `w` und -höhe `h`. */
export interface LabelBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export function labelBox(spot: LabelSpot, w: number, h: number): LabelBox {
  const hx = (Math.abs(Math.cos(spot.angle)) * w + Math.abs(Math.sin(spot.angle)) * h) / 2;
  const hy = (Math.abs(Math.sin(spot.angle)) * w + Math.abs(Math.cos(spot.angle)) * h) / 2;
  return { x0: spot.px - hx, y0: spot.py - hy, x1: spot.px + hx, y1: spot.py + hy };
}

/** Überschneiden sich zwei Beschriftungen (mit `pad` Pixeln Abstand)? */
export function boxesOverlap(a: LabelBox, b: LabelBox, pad = 2): boolean {
  return a.x0 - pad < b.x1 && b.x0 - pad < a.x1 && a.y0 - pad < b.y1 && b.y0 - pad < a.y1;
}

/** Länge des Maßstabsbalkens: die größte „runde“ Länge (m), deren Balken höchstens `maxPixels` breit wird. */
export function niceScaleLength(pxPerMeter: number, maxPixels: number): number {
  const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
  let best = steps[0] ?? 10;
  for (const step of steps) if (step * pxPerMeter <= maxPixels) best = step;
  return best;
}

// --- Pfeil -----------------------------------------------------------------------------------------------------------

/** Pfeil des Fahrers (Spitze, rechts hinten, Kerbe, links hinten) um (px, py); `angle` = Richtung auf dem Bildschirm (Radiant, y nach unten). */
export function arrowPolygon(px: number, py: number, angle: number, size: number): Pixel[] {
  const local: [number, number][] = [
    [1, 0],
    [-0.8, 0.7],
    [-0.4, 0],
    [-0.8, -0.7],
  ];
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return local.map(([lx, ly]) => ({ px: px + (lx * cos - ly * sin) * size, py: py + (lx * sin + ly * cos) * size }));
}

// --- Neu zeichnen ----------------------------------------------------------------------------------------------------

/** Letzter gezeichneter Stand einer Karte. */
export interface DrawnState {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  /** Kennung des Aufbaus (Lifte, Pisten) und des Geländes. */
  readonly key: string;
}

/** Ab so viel Bewegung (m) bzw. Drehung (rad) zeichnet die Karte neu. */
export interface RedrawThresholds {
  readonly move: number;
  readonly turn: number;
}

export const MINI_REDRAW: RedrawThresholds = { move: 1.5, turn: 0.03 };
export const FULL_REDRAW: RedrawThresholds = { move: 0.75, turn: 0.03 };

/** Kleinster Winkelabstand zweier Winkel (rad, 0 bis π). */
export function angleDelta(a: number, b: number): number {
  const twoPi = Math.PI * 2;
  const d = (((a - b) % twoPi) + twoPi) % twoPi;
  return d > Math.PI ? twoPi - d : d;
}

/** Muss neu gezeichnet werden? Ja ohne früheren Stand, bei neuer Kennung oder merklicher Bewegung bzw. Drehung. */
export function needsRedraw(prev: DrawnState | null, next: DrawnState, limits: RedrawThresholds): boolean {
  if (!prev) return true;
  if (prev.key !== next.key) return true;
  if (Math.hypot(next.x - prev.x, next.z - prev.z) >= limits.move) return true;
  return angleDelta(next.heading, prev.heading) >= limits.turn;
}

// --- Gelände-Schattierung --------------------------------------------------------------------------------------------

export type Rgb = readonly [number, number, number];

/** Raster der Reliefzeichnung (m). */
export const RELIEF_CELL = 20;

export interface ReliefScale {
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly treeLine: number;
}

/** Richtung zum Licht (von links oben aus Nordwest und von oben), nicht normiert. */
const LIGHT: readonly [number, number, number] = [-0.5, 0.8, -0.5];
const LIGHT_LENGTH = Math.hypot(...LIGHT);
/** Helligkeit einer ebenen Fläche (Skalarprodukt ohne Neigung), damit Ebenen unverändert bleiben. */
const FLAT_LIGHT = LIGHT[1] / LIGHT_LENGTH;

/**
 * Helligkeitsfaktor der Hangschattierung aus den Höhen der vier Nachbarn (West, Ost, Nord, Süd) im Abstand `cell` (m): 1 = eben,
 * über 1 zum Licht geneigt, unter 1 abgewandt (begrenzt auf 0,45 bis 1,45).
 */
export function hillshade(west: number, east: number, north: number, south: number, cell: number): number {
  const dhdx = (east - west) / (2 * cell);
  const dhdz = (south - north) / (2 * cell);
  const len = Math.hypot(dhdx, 1, dhdz);
  const dot = (-dhdx * LIGHT[0] + LIGHT[1] - dhdz * LIGHT[2]) / (len * LIGHT_LENGTH);
  return Math.min(1.45, Math.max(0.45, dot / FLAT_LIGHT));
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

const VALLEY: Rgb = [112, 150, 96];
const TREE_LINE: Rgb = [150, 160, 120];
const ROCK: Rgb = [170, 170, 165];
const SNOW: Rgb = [244, 247, 250];

/** Bodenfarbe nach Höhe (Wiese → Baumgrenze → Fels → Schnee), mit Hangschattierung `shade` (1 = unverändert); Werte 0 bis 255. */
export function reliefColor(height: number, scale: ReliefScale, shade: number): Rgb {
  let base: Rgb;
  if (height <= scale.treeLine) {
    const t = (height - scale.minHeight) / Math.max(1, scale.treeLine - scale.minHeight);
    base = mix(VALLEY, TREE_LINE, Math.min(1, Math.max(0, t)));
  } else {
    const t = (height - scale.treeLine) / Math.max(1, scale.maxHeight - scale.treeLine);
    const k = Math.min(1, Math.max(0, t));
    base = k < 0.5 ? mix(TREE_LINE, ROCK, k * 2) : mix(ROCK, SNOW, (k - 0.5) * 2);
  }
  const clamp = (v: number): number => Math.round(Math.min(255, Math.max(0, v)));
  return [clamp(base[0] * shade), clamp(base[1] * shade), clamp(base[2] * shade)];
}

/** Farbe als CSS-Text aus einer Hex-Zahl (`PISTE_COLORS`). */
export function hexColor(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}
