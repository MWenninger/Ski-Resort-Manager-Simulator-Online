// Karten des Fahrmodus (Zeichendatei, DOM-Canvas 2D): Minikarte unten rechts (nach Fahrtrichtung gedreht, Fahrer-Pfeil in der Mitte,
// zoombar mit Mausrad, Tasten +/− und M; Halbmesser 80 bis 1200 m, weich geglättet) und große Karte als Overlay (Norden oben, nie
// gedreht; Mausrad zoomt um den Zeiger, Ziehen verschiebt, Lifte und Pisten mit Namen, Klick auf eine Linie öffnet einen Info-Kasten,
// nur Anzeige). Ein Klick auf die Minikarte öffnet die große Karte; Taste M, Escape und das Verdrahten übernimmt `view.ts`
// (`openFull`, `closeFull`, `handleEscape`). Das Relief (Höhenfarben, Hangschatten) wird einmal je Gelände-Revision in ein kleines
// Bild gerechnet; Pisten und Lifte zeichnet `update()` nur, wenn sich der Aufbau, der Zoom oder die Fahrerposition merklich geändert
// haben. Liest nur; Zustand und Gelände bleiben unberührt.
// Hinweis: Farben auf dem Canvas stehen hier als Konstanten (CSS-Variablen erreichen den Canvas nicht); Pistenfarben aus
// `core/piste-colors.ts`.
import { liftName, pisteName } from '../core/names';
import { PISTE_COLORS } from '../core/piste-colors';
import { LIFT_TYPE_SPECS } from '../resort/lift-rules';
import { expectedWait } from '../skiers/guest-sim/tuning';
import { pisteLoads } from '../skiers/load';
import type { GameState } from '../core/state';
import type { Terrain } from '../core/terrain';
import {
  arrowPolygon,
  BIG_DRAG_THRESHOLD,
  bigTransform,
  boxesOverlap,
  FULL_REDRAW,
  hexColor,
  hillshade,
  initialBigView,
  labelBox,
  labelSpot,
  metersToPixels,
  clampMapRadius,
  DEFAULT_MAP_RADIUS,
  nextZoomStage,
  smoothRadius,
  zoomRadiusByStep,
  zoomRadiusByWheel,
  MINI_REDRAW,
  miniTransform,
  needsRedraw,
  niceScaleLength,
  northMarker,
  panBig,
  pickLine,
  project,
  RELIEF_CELL,
  reliefColor,
  resizeBigView,
  scaleAffine,
  zoomBigAt,
  type Affine,
  type BigView,
  type DrawnState,
  type LabelBox,
  type MiniView,
  type PickLine,
  type Pixel,
} from './map-math';
import { wheelPixelsOf } from './chase-camera';
import { liftMapInfo, pisteMapInfo, type MapInfo } from './map-info';
import { waitingAtLift } from './inspect';
import { jumpTargets, type JumpTarget } from './stations';
import './rider-map.css';

/** Kantenlänge der Minikarte (CSS-Pixel). */
export const MINI_SIZE = 200;
/** Gerätepixel-Verhältnis höchstens so hoch (Rechenzeit der Canvas). */
const MAX_DPR = 2;

const COLORS = {
  lift: '#1d3a57',
  liftHalo: 'rgba(255,255,255,0.85)',
  stationBottom: '#ffffff',
  stationTop: '#1d3a57',
  stationRing: '#1d3a57',
  stationRingTop: '#ffffff',
  arrowFill: '#ffffff',
  arrowRing: '#d33333',
  background: '#9cc4e4',
  north: '#1d3a57',
  mapEdge: 'rgba(29,58,87,0.55)',
  hoverHalo: 'rgba(255,255,255,0.95)',
  selectHalo: '#ffb300',
  stationMiddle: '#ffd966',
  text: '#1d3a57',
  textHalo: 'rgba(255,255,255,0.9)',
} as const;

export interface RiderMapDeps {
  readonly terrain: Terrain;
  readonly getState: () => GameState;
}

export interface RiderMap {
  /** Minikarte zeigen/verbergen (im Fahrmodus an). */
  setVisible(on: boolean): void;
  /** Fahrerposition und Blickrichtung (Winkel in der x-z-Ebene, 0 = +x, π/2 = +z). */
  setRider(x: number, z: number, heading: number): void;
  /** Zoom per Mausrad (Bildpunkte wie `WheelEvent.deltaY`, `deltaMode` wie dort): nach unten heraus, nach oben hinein. */
  zoomWheel(deltaY: number, deltaMode: number): void;
  /** Zoom per Taste: +1 hinein (+), −1 heraus (−). */
  zoomStep(direction: 1 | -1): void;
  /** Taste M: nächste der drei Zoomstufen, reihum. */
  cycleZoom(): void;
  /** Ziel-Halbmesser des Ausschnitts (m). */
  zoomRadius(): number;
  /** Große Karte öffnen, auf den Fahrer zentriert (nur bei sichtbarer Minikarte). Ein Klick auf die Minikarte tut dasselbe. */
  openFull(): void;
  closeFull(): void;
  isFullOpen(): boolean;
  /** Zuhörer: wird bei jedem Öffnen und Schließen gerufen (auch durch Minikarte, „×“ oder `handleEscape`). Rückgabe: Abmelden. */
  onFullChange(listener: (open: boolean) => void): () => void;
  /** Escape in der großen Karte: schließt erst den Info-Kasten, sonst die Karte. true, wenn etwas geschlossen wurde. */
  handleEscape(): boolean;
  /** Je Bild aufrufen (`frameSeconds` für die Zoom-Glättung): zeichnet nur bei merklicher Änderung neu (Minikarte und offene große Karte). */
  update(frameSeconds?: number): void;
  dispose(): void;
}

/** Eine anklickbare Linie der großen Karte: Lift oder Piste (Kennung = Id der Anlage). */
type MapLine = PickLine & { readonly kind: 'lift' | 'piste' };

/** Zugehörige Anlage einer Linie: Art und Id. */
interface LineRef {
  readonly kind: 'lift' | 'piste';
  readonly id: string;
}

const sameRef = (a: LineRef | null, b: LineRef | null): boolean => a === b || (a !== null && b !== null && a.kind === b.kind && a.id === b.id);

/**
 * Breite der Pisten auf der großen Karte (Pixel): echte Breite im Maßstab, aber höchstens so breit, dass das Gelände sichtbar
 * bleibt (vorher 40 px: die Pisten deckten das Relief zu).
 */
const FULL_PISTE_MIN_PX = 3;
const FULL_PISTE_MAX_PX = 9;

/** Gezeichnete Breite einer Piste (Pixel) bei `pxPerMeter`; für Zeichnung und Trefferfläche gleich. */
function pisteStrokeWidth(width: number, pxPerMeter: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, width * pxPerMeter));
}

/** Ereignisse, die am Rand der großen Karte enden (nicht an Zeichenfläche oder Tastenbehandlung der Fahr-Ansicht weitergereicht). */
const STOPPED_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu'] as const;

/** Gerätenahe Eigenschaften eines Zeigerereignisses, soweit die Karte sie liest. */
interface PointerLike {
  readonly clientX?: number;
  readonly clientY?: number;
  readonly button?: number;
  readonly pointerId?: number;
}

/** Kennung des Aufbaus (Lifte, Pisten) und des Geländes: ändert sich, sobald etwas anders gezeichnet werden müsste. */
export function structureKey(state: Pick<GameState, 'lifts' | 'pistes'>, terrainRevision: number): string {
  let h = terrainRevision | 0;
  const mixIn = (v: number): void => {
    h = (Math.imul(h, 31) + Math.round(v * 10)) | 0;
  };
  for (const lift of state.lifts) {
    mixIn(lift.bottom.x);
    mixIn(lift.bottom.z);
    mixIn(lift.top.x);
    mixIn(lift.top.z);
    if (lift.middle) {
      mixIn(lift.middle.x);
      mixIn(lift.middle.z);
    }
  }
  for (const piste of state.pistes) {
    mixIn(piste.width);
    mixIn(piste.difficulty === 'blue' ? 1 : piste.difficulty === 'red' ? 2 : 3);
    for (const p of piste.points) {
      mixIn(p.x);
      mixIn(p.z);
    }
  }
  return `${state.lifts.length}/${state.pistes.length}/${h}`;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const ctx = canvas.getContext('2d');
  return ctx ?? null;
}

/** Rechnet das Relief (Höhenfarben mit Hangschatten) einmal in ein kleines Bild; null ohne 2D-Zeichenfläche. */
function buildRelief(terrain: Terrain): HTMLCanvasElement | null {
  const image = document.createElement('canvas');
  const cols = Math.ceil(terrain.width / RELIEF_CELL);
  const rows = Math.ceil(terrain.depth / RELIEF_CELL);
  image.width = cols;
  image.height = rows;
  const ctx = context2d(image);
  if (!ctx) return null;
  const stride = cols + 2;
  const heights = new Float32Array(stride * (rows + 2));
  for (let j = 0; j < rows + 2; j++) {
    const z = -terrain.depth / 2 + (j - 1 + 0.5) * RELIEF_CELL;
    for (let i = 0; i < stride; i++) {
      const x = -terrain.width / 2 + (i - 1 + 0.5) * RELIEF_CELL;
      heights[j * stride + i] = terrain.heightAt(x, z);
    }
  }
  const data = ctx.createImageData(cols, rows);
  const scale = { minHeight: terrain.minHeight, maxHeight: terrain.maxHeight, treeLine: terrain.treeLine };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const at = (j + 1) * stride + (i + 1);
      const h = heights[at] ?? 0;
      const shade = hillshade(heights[at - 1] ?? h, heights[at + 1] ?? h, heights[at - stride] ?? h, heights[at + stride] ?? h, RELIEF_CELL);
      const [r, g, b] = reliefColor(h, scale, shade);
      const o = (j * cols + i) * 4;
      data.data[o] = r;
      data.data[o + 1] = g;
      data.data[o + 2] = b;
      data.data[o + 3] = 255;
    }
  }
  ctx.putImageData(data, 0, 0);
  return image;
}

export function createRiderMap(parent: HTMLElement, deps: RiderMapDeps): RiderMap {
  const { terrain, getState } = deps;
  const dpr = (): number => Math.min(MAX_DPR, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));

  // --- Aufbau ---------------------------------------------------------------------------------------------------
  const mini = document.createElement('div');
  mini.className = 'rider-map-mini';
  mini.hidden = true;
  const miniCanvas = document.createElement('canvas');
  miniCanvas.className = 'rider-map-mini-canvas';
  miniCanvas.setAttribute('aria-hidden', 'true');
  miniCanvas.style.width = `${MINI_SIZE}px`;
  miniCanvas.style.height = `${MINI_SIZE}px`;
  miniCanvas.width = MINI_SIZE;
  miniCanvas.height = MINI_SIZE;
  mini.appendChild(miniCanvas);
  mini.setAttribute('title', 'Große Karte öffnen (M)');
  parent.appendChild(mini);

  const full = document.createElement('div');
  full.className = 'rider-map-full';
  full.hidden = true;
  const panel = document.createElement('div');
  panel.className = 'rider-map-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Karte');
  const header = document.createElement('div');
  header.className = 'rider-map-header';
  const title = document.createElement('div');
  title.className = 'rider-map-title';
  title.textContent = 'Karte';
  const hint = document.createElement('div');
  hint.className = 'rider-map-hint';
  hint.textContent = 'Mausrad: zoomen · Ziehen: verschieben · Lift oder Piste anklicken: Info · M oder Escape: schließen';
  const closeButton = document.createElement('button');
  closeButton.className = 'btn btn-ghost rider-map-close';
  closeButton.setAttribute('type', 'button');
  closeButton.setAttribute('title', 'Karte schließen');
  closeButton.setAttribute('aria-label', 'Karte schließen');
  closeButton.textContent = '×';
  header.append(title, hint, closeButton);
  const body = document.createElement('div');
  body.className = 'rider-map-body';
  const fullCanvas = document.createElement('canvas');
  fullCanvas.className = 'rider-map-full-canvas';
  fullCanvas.setAttribute('aria-label', 'Karte des Gebiets mit Liften und Pisten');
  const infoBox = document.createElement('div');
  infoBox.className = 'rider-map-info';
  infoBox.hidden = true;
  infoBox.setAttribute('role', 'region');
  const infoHeader = document.createElement('div');
  infoHeader.className = 'rider-map-info-header';
  const infoTitle = document.createElement('div');
  infoTitle.className = 'rider-map-info-title';
  const infoClose = document.createElement('button');
  infoClose.className = 'btn btn-ghost rider-map-info-close';
  infoClose.setAttribute('type', 'button');
  infoClose.setAttribute('title', 'Info schließen');
  infoClose.setAttribute('aria-label', 'Info schließen');
  infoClose.textContent = '×';
  infoHeader.append(infoTitle, infoClose);
  const infoRows = document.createElement('div');
  infoRows.className = 'rider-map-info-rows';
  infoBox.append(infoHeader, infoRows);
  body.append(fullCanvas, infoBox);
  panel.append(header, body);
  full.appendChild(panel);
  parent.appendChild(full);

  // --- Zustand --------------------------------------------------------------------------------------------------
  let visible = false;
  let rider = { x: 0, z: 0, heading: 0 };
  let relief: HTMLCanvasElement | null = null;
  let reliefRevision = -1;
  let targets: JumpTarget[] = [];
  let key = '';
  let miniDrawn: DrawnState | null = null;
  let fullOpen = false;
  let fullDrawn: DrawnState | null = null;
  let fullDirty = false;
  let bigView: BigView | null = null;
  let fullSize = { w: 0, h: 0 };
  let hovered: LineRef | null = null;
  let selected: LineRef | null = null;
  let drag: { x: number; y: number; startX: number; startY: number; moved: boolean } | null = null;
  const fullListeners = new Set<(open: boolean) => void>();
  /** Gezeichneter (geglätteter) und gewünschter Halbmesser des Ausschnitts (m). */
  let radius = DEFAULT_MAP_RADIUS;
  let targetRadius = DEFAULT_MAP_RADIUS;

  /** Kennung für den Neuzeichnen-Vergleich: Aufbau plus Zoom (auf ganze Zehntel Meter gerundet). */
  const drawKey = (): string => `${key}|${Math.round(radius * 10)}`;

  function ensureRelief(): HTMLCanvasElement | null {
    if (reliefRevision !== terrain.revision || relief === null) {
      relief = buildRelief(terrain);
      reliefRevision = terrain.revision;
    }
    return relief;
  }

  function refreshStructure(): void {
    const state = getState();
    const next = structureKey(state, terrain.revision);
    if (next === key) return;
    key = next;
    targets = jumpTargets(state, terrain);
  }

  // --- Zeichnen -------------------------------------------------------------------------------------------------

  /** Pisten und Lifte mit der Abbildung `m` (Pixel im CSS-Maß) auf die Zeichenfläche. */
  function drawNetwork(ctx: CanvasRenderingContext2D, m: Affine, state: GameState, minWidth: number, maxWidth: number): void {
    const pxPerMeter = metersToPixels(m);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const piste of state.pistes) {
      if (piste.points.length < 2) continue;
      ctx.strokeStyle = hexColor(PISTE_COLORS[piste.difficulty]);
      ctx.lineWidth = Math.min(maxWidth, Math.max(minWidth, piste.width * pxPerMeter));
      ctx.beginPath();
      piste.points.forEach((p, i) => {
        const q = project(m, p.x, p.z);
        if (i === 0) ctx.moveTo(q.px, q.py);
        else ctx.lineTo(q.px, q.py);
      });
      ctx.stroke();
    }
    for (const lift of state.lifts) {
      const line = lift.middle ? [lift.bottom, lift.middle, lift.top] : [lift.bottom, lift.top];
      for (const [color, width] of [
        [COLORS.liftHalo, minWidth + 2],
        [COLORS.lift, Math.max(1.5, minWidth - 0.5)],
      ] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        line.forEach((p, i) => {
          const q = project(m, p.x, p.z);
          if (i === 0) ctx.moveTo(q.px, q.py);
          else ctx.lineTo(q.px, q.py);
        });
        ctx.stroke();
      }
    }
  }

  function drawArrow(ctx: CanvasRenderingContext2D, px: number, py: number, angle: number, size: number): void {
    const pts = arrowPolygon(px, py, angle, size);
    ctx.beginPath();
    pts.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.px, p.py);
      else ctx.lineTo(p.px, p.py);
    });
    ctx.closePath();
    ctx.fillStyle = COLORS.arrowFill;
    ctx.strokeStyle = COLORS.arrowRing;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.fill();
    ctx.stroke();
  }

  /** Relief mit der Abbildung `m` (CSS-Pixel) einsetzen; `ratio` = Gerätepixel je CSS-Pixel. */
  function drawRelief(ctx: CanvasRenderingContext2D, m: Affine, ratio: number): void {
    const image = ensureRelief();
    if (!image) return;
    const d = scaleAffine(m, ratio);
    ctx.save();
    ctx.setTransform(d.a, d.b, d.c, d.d, d.e, d.f);
    // Bildpixel (i, j) → Welt: Rasterzelle RELIEF_CELL, links oben bei (−width/2, −depth/2)
    ctx.transform(RELIEF_CELL, 0, 0, RELIEF_CELL, -terrain.width / 2, -terrain.depth / 2);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(image, 0, 0);
    ctx.restore();
  }

  /** Maßstab unten links: Halbmesser des Ausschnitts in Metern. */
  function drawScale(ctx: CanvasRenderingContext2D): void {
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const text = `${Math.round(radius / 10) * 10} m`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = COLORS.liftHalo;
    ctx.strokeText(text, 6, MINI_SIZE - 6);
    ctx.fillStyle = COLORS.north;
    ctx.fillText(text, 6, MINI_SIZE - 6);
  }

  function drawMini(): void {
    const ctx = context2d(miniCanvas);
    if (!ctx) return;
    const ratio = dpr();
    if (miniCanvas.width !== Math.round(MINI_SIZE * ratio)) {
      miniCanvas.width = Math.round(MINI_SIZE * ratio);
      miniCanvas.height = Math.round(MINI_SIZE * ratio);
    }
    const view: MiniView = { x: rider.x, z: rider.z, heading: rider.heading, size: MINI_SIZE, span: radius * 2 };
    const m = miniTransform(view);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, MINI_SIZE, MINI_SIZE);
    drawRelief(ctx, m, ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const state = getState();
    drawNetwork(ctx, m, state, 3, 8);
    for (const t of targets) {
      const q = project(m, t.stationX, t.stationZ);
      if (q.px < -6 || q.py < -6 || q.px > MINI_SIZE + 6 || q.py > MINI_SIZE + 6) continue;
      ctx.beginPath();
      ctx.arc(q.px, q.py, 3, 0, Math.PI * 2);
      ctx.fillStyle = t.kind === 'top' ? COLORS.stationTop : COLORS.stationBottom;
      ctx.fill();
      ctx.strokeStyle = t.kind === 'top' ? COLORS.stationRingTop : COLORS.stationRing;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    drawArrow(ctx, MINI_SIZE / 2, MINI_SIZE / 2, -Math.PI / 2, 9);
    const north = northMarker(view, MINI_SIZE / 2 - 11);
    ctx.fillStyle = COLORS.north;
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', north.px, north.py);
    drawScale(ctx);
    miniDrawn = { x: rider.x, z: rider.z, heading: rider.heading, key: drawKey() };
  }

  // --- Große Karte ----------------------------------------------------------------------------------------------
  const extent = { width: terrain.width, depth: terrain.depth };

  /** Größe der Zeichenfläche (CSS-Pixel) lesen und den Zeichenpuffer anpassen. */
  function measureFull(): { w: number; h: number } {
    const w = Math.max(1, Math.round(fullCanvas.clientWidth || 800));
    const h = Math.max(1, Math.round(fullCanvas.clientHeight || 600));
    const ratio = dpr();
    if (fullCanvas.width !== Math.round(w * ratio) || fullCanvas.height !== Math.round(h * ratio)) {
      fullCanvas.width = Math.round(w * ratio);
      fullCanvas.height = Math.round(h * ratio);
    }
    return { w, h };
  }

  function syncSize(): void {
    const size = measureFull();
    if (size.w === fullSize.w && size.h === fullSize.h && bigView) return;
    fullSize = size;
    bigView = bigView ? resizeBigView(bigView, extent, size.w, size.h) : initialBigView(extent, size.w, size.h, rider.x, rider.z);
  }

  function currentView(): BigView {
    if (!bigView) bigView = initialBigView(extent, fullSize.w || 800, fullSize.h || 600, rider.x, rider.z);
    return bigView;
  }

  const refKey = (ref: LineRef | null): string => (ref ? `${ref.kind}:${ref.id}` : '');

  /** Kennung des Bildes der großen Karte: Aufbau, Ansicht, Hervorhebung, Größe. */
  function fullKey(): string {
    const v = currentView();
    return `${key}|${Math.round(v.scale * 1000)}|${Math.round(v.cx * 10)}|${Math.round(v.cz * 10)}|${refKey(hovered)}|${refKey(selected)}|${fullSize.w}x${fullSize.h}`;
  }

  /** Linien der Karte in Bildpixeln für die Trefferprüfung (Lifte durch Mittelstation, Pisten mit gezeichneter Breite). */
  function bigLines(m: Affine, state: GameState): MapLine[] {
    const ppm = metersToPixels(m);
    const lines: MapLine[] = [];
    for (const piste of state.pistes) {
      if (piste.points.length < 2) continue;
      lines.push({
        kind: 'piste',
        id: piste.id,
        points: piste.points.map((p) => project(m, p.x, p.z)),
        halfWidth: pisteStrokeWidth(piste.width, ppm, FULL_PISTE_MIN_PX, FULL_PISTE_MAX_PX) / 2,
      });
    }
    for (const lift of state.lifts) {
      const line = lift.middle ? [lift.bottom, lift.middle, lift.top] : [lift.bottom, lift.top];
      lines.push({ kind: 'lift', id: lift.id, points: line.map((p) => project(m, p.x, p.z)) });
    }
    return lines;
  }

  function tracePath(ctx: CanvasRenderingContext2D, points: readonly Pixel[]): void {
    ctx.beginPath();
    points.forEach((q, i) => {
      if (i === 0) ctx.moveTo(q.px, q.py);
      else ctx.lineTo(q.px, q.py);
    });
  }

  function strokeLine(ctx: CanvasRenderingContext2D, points: readonly Pixel[], color: string, width: number): void {
    tracePath(ctx, points);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  /** Hervorhebung unter der Linie: Zeiger weiß, Auswahl bernsteinfarben. */
  function highlightUnder(ctx: CanvasRenderingContext2D, points: readonly Pixel[], kind: LineRef['kind'], id: string, width: number): void {
    if (selected?.kind === kind && selected.id === id) strokeLine(ctx, points, COLORS.selectHalo, width + 7);
    else if (hovered?.kind === kind && hovered.id === id) strokeLine(ctx, points, COLORS.hoverHalo, width + 6);
  }

  /** Namen von Liften und Pisten entlang ihrer Linie; Überdeckungen und zu kurze Linien lassen die Beschriftung weg. */
  function drawNames(ctx: CanvasRenderingContext2D, state: GameState, m: Affine): void {
    const ppm = metersToPixels(m);
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const placed: LabelBox[] = [];
    const place = (points: readonly Pixel[], text: string, halfWidth: number): void => {
      const w = ctx.measureText(text).width;
      const spot = labelSpot(points, w + 8);
      if (!spot || spot.px < 0 || spot.py < 0 || spot.px > fullSize.w || spot.py > fullSize.h) return;
      const box = labelBox(spot, w + 6, 16);
      if (placed.some((other) => boxesOverlap(other, box))) return;
      placed.push(box);
      // Dünne Linien: Text darüber; breite Pisten tragen ihn auf der Fläche.
      const offset = halfWidth >= 9 ? 0 : -10;
      ctx.save();
      ctx.translate(spot.px, spot.py);
      ctx.rotate(spot.angle);
      ctx.lineWidth = 3;
      ctx.strokeStyle = COLORS.textHalo;
      ctx.strokeText(text, 0, offset);
      ctx.fillStyle = COLORS.text;
      ctx.fillText(text, 0, offset);
      ctx.restore();
    };
    for (const lift of state.lifts) {
      const line = lift.middle ? [lift.bottom, lift.middle, lift.top] : [lift.bottom, lift.top];
      place(line.map((p) => project(m, p.x, p.z)), liftName(lift), 0);
    }
    for (const piste of state.pistes) {
      if (piste.points.length < 2) continue;
      place(piste.points.map((p) => project(m, p.x, p.z)), pisteName(piste), pisteStrokeWidth(piste.width, ppm, FULL_PISTE_MIN_PX, FULL_PISTE_MAX_PX) / 2);
    }
  }

  /** Maßstabsbalken unten links und Nordmarke oben rechts. */
  function drawFrameMarks(ctx: CanvasRenderingContext2D, m: Affine): void {
    const ppm = metersToPixels(m);
    const length = niceScaleLength(ppm, 140);
    const barWidth = length * ppm;
    const y = fullSize.h - 16;
    ctx.lineCap = 'butt';
    strokeLine(ctx, [{ px: 12, py: y }, { px: 12 + barWidth, py: y }], COLORS.textHalo, 6);
    strokeLine(ctx, [{ px: 12, py: y }, { px: 12 + barWidth, py: y }], COLORS.text, 2);
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    const text = length >= 1000 ? `${length / 1000} km` : `${length} m`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = COLORS.textHalo;
    ctx.strokeText(text, 12, y - 6);
    ctx.fillStyle = COLORS.text;
    ctx.fillText(text, 12, y - 6);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 14px system-ui, sans-serif';
    ctx.strokeText('N', fullSize.w - 20, 22);
    ctx.fillText('N', fullSize.w - 20, 22);
    strokeLine(ctx, [{ px: fullSize.w - 20, py: 46 }, { px: fullSize.w - 20, py: 34 }], COLORS.textHalo, 5);
    strokeLine(ctx, [{ px: fullSize.w - 20, py: 46 }, { px: fullSize.w - 20, py: 34 }], COLORS.text, 2);
  }

  function drawFull(): void {
    fullDirty = false;
    const ctx = context2d(fullCanvas);
    syncSize();
    fullDrawn = { x: rider.x, z: rider.z, heading: rider.heading, key: fullKey() };
    if (!ctx) return;
    const ratio = dpr();
    const m = bigTransform(currentView());
    const ppm = metersToPixels(m);
    const state = getState();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, fullSize.w, fullSize.h);
    drawRelief(ctx, m, ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const a = project(m, -terrain.width / 2, -terrain.depth / 2);
    const b = project(m, terrain.width / 2, terrain.depth / 2);
    ctx.strokeStyle = COLORS.mapEdge;
    ctx.lineWidth = 1;
    ctx.strokeRect(a.px, a.py, b.px - a.px, b.py - a.py);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const piste of state.pistes) {
      if (piste.points.length < 2) continue;
      const points = piste.points.map((p) => project(m, p.x, p.z));
      const width = pisteStrokeWidth(piste.width, ppm, FULL_PISTE_MIN_PX, FULL_PISTE_MAX_PX);
      highlightUnder(ctx, points, 'piste', piste.id, width);
      strokeLine(ctx, points, hexColor(PISTE_COLORS[piste.difficulty]), width);
    }
    for (const lift of state.lifts) {
      const line = lift.middle ? [lift.bottom, lift.middle, lift.top] : [lift.bottom, lift.top];
      const points = line.map((p) => project(m, p.x, p.z));
      highlightUnder(ctx, points, 'lift', lift.id, 3);
      strokeLine(ctx, points, COLORS.liftHalo, 5);
      strokeLine(ctx, points, COLORS.lift, 2.5);
    }
    for (const t of targets) {
      const q = project(m, t.stationX, t.stationZ);
      if (q.px < -8 || q.py < -8 || q.px > fullSize.w + 8 || q.py > fullSize.h + 8) continue;
      ctx.beginPath();
      ctx.arc(q.px, q.py, 5, 0, Math.PI * 2);
      ctx.fillStyle = t.kind === 'top' ? COLORS.stationTop : t.kind === 'middle' ? COLORS.stationMiddle : COLORS.stationBottom;
      ctx.fill();
      ctx.strokeStyle = t.kind === 'top' ? COLORS.stationRingTop : COLORS.stationRing;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    drawNames(ctx, state, m);
    const me = project(m, rider.x, rider.z);
    drawArrow(ctx, me.px, me.py, rider.heading, 11);
    drawFrameMarks(ctx, m);
  }

  // --- Info-Kasten ----------------------------------------------------------------------------------------------
  function showInfo(info: MapInfo): void {
    infoTitle.textContent = info.title;
    infoBox.setAttribute('aria-label', info.title);
    infoRows.replaceChildren(
      ...info.rows.map((row) => {
        const line = document.createElement('div');
        line.className = row.level ? `rider-map-info-row is-${row.level}` : 'rider-map-info-row';
        const label = document.createElement('span');
        label.className = 'rider-map-info-label';
        label.textContent = row.label;
        const value = document.createElement('span');
        value.className = 'rider-map-info-value';
        value.textContent = row.value;
        line.append(label, value);
        return line;
      }),
    );
    infoBox.hidden = false;
  }

  /** Info-Kasten zu Lift oder Piste aus dem aktuellen Zustand (einmal beim Anklicken, keine laufende Auffrischung). */
  function infoFor(ref: LineRef): MapInfo | null {
    const state = getState();
    if (ref.kind === 'lift') {
      const lift = state.lifts.find((l) => l.id === ref.id);
      if (!lift) return null;
      const waiting = waitingAtLift(state.guests, lift.id);
      return liftMapInfo(terrain, {
        lift,
        typeName: LIFT_TYPE_SPECS[lift.type].name,
        time: state.time,
        waiting,
        waitSeconds: waiting === 0 ? 0 : expectedWait(waiting, lift.capacityPerMinute),
      });
    }
    const piste = state.pistes.find((p) => p.id === ref.id);
    if (!piste) return null;
    const load = pisteLoads(state.guests, state.pistes).get(piste.id);
    return pisteMapInfo(terrain, { piste, ...(load !== undefined ? { load } : {}) });
  }

  function closeInfo(): boolean {
    const had = selected !== null || !infoBox.hidden;
    selected = null;
    infoBox.hidden = true;
    if (had) fullDirty = true;
    return had;
  }

  function select(ref: LineRef): void {
    const info = infoFor(ref);
    if (!info) {
      closeInfo();
      return;
    }
    selected = { kind: ref.kind, id: ref.id };
    showInfo(info);
    fullDirty = true;
  }

  // --- Eingaben der großen Karte --------------------------------------------------------------------------------
  function pointerLocal(event: PointerLike): Pixel {
    const rect = fullCanvas.getBoundingClientRect();
    return { px: (event.clientX ?? rect.left) - rect.left, py: (event.clientY ?? rect.top) - rect.top };
  }

  function hitAt(p: Pixel): LineRef | null {
    const hit = pickLine(bigLines(bigTransform(currentView()), getState()), p.px, p.py);
    return hit ? { kind: hit.kind, id: hit.id } : null;
  }

  function setHover(ref: LineRef | null): void {
    if (!sameRef(hovered, ref)) {
      hovered = ref;
      fullDirty = true;
    }
    fullCanvas.style.cursor = drag?.moved ? 'grabbing' : ref ? 'pointer' : '';
  }

  const onPointerDown = (event: Event): void => {
    const e = event as unknown as PointerLike;
    if (e.button !== undefined && e.button !== 0) return;
    const p = pointerLocal(e);
    drag = { x: p.px, y: p.py, startX: p.px, startY: p.py, moved: false };
    try {
      if (e.pointerId !== undefined) fullCanvas.setPointerCapture(e.pointerId);
    } catch {
      // Zeigererfassung ist nur eine Hilfe: ohne sie endet das Ziehen am Rand der Zeichenfläche.
    }
  };

  const onPointerMove = (event: Event): void => {
    const p = pointerLocal(event as unknown as PointerLike);
    if (drag) {
      if (!drag.moved && Math.hypot(p.px - drag.startX, p.py - drag.startY) < BIG_DRAG_THRESHOLD) return;
      drag.moved = true;
      bigView = panBig(currentView(), extent, p.px - drag.x, p.py - drag.y);
      drag.x = p.px;
      drag.y = p.py;
      fullDirty = true;
      setHover(null);
      fullCanvas.style.cursor = 'grabbing';
      return;
    }
    setHover(hitAt(p));
  };

  const onPointerUp = (event: Event): void => {
    const e = event as unknown as PointerLike;
    const was = drag;
    drag = null;
    try {
      if (e.pointerId !== undefined) fullCanvas.releasePointerCapture(e.pointerId);
    } catch {
      // schon freigegeben
    }
    if (!was) return;
    const hit = was.moved ? null : hitAt(pointerLocal(e));
    fullCanvas.style.cursor = hit ? 'pointer' : '';
    if (was.moved) return;
    if (hit) select(hit);
    else closeInfo();
  };

  const onPointerCancel = (): void => {
    drag = null;
    fullCanvas.style.cursor = '';
  };

  const onPointerLeave = (): void => {
    if (!drag) setHover(null);
  };

  const onFullWheel = (event: Event): void => {
    const wheel = event as WheelEvent;
    wheel.preventDefault();
    wheel.stopPropagation();
    if (!fullOpen) return;
    const view = currentView();
    const rect = fullCanvas.getBoundingClientRect();
    const px = Math.min(view.width, Math.max(0, (wheel.clientX ?? Number.NaN) - rect.left));
    const py = Math.min(view.height, Math.max(0, (wheel.clientY ?? Number.NaN) - rect.top));
    bigView = zoomBigAt(view, extent, wheelPixelsOf(wheel.deltaY ?? 0, wheel.deltaMode ?? 0), Number.isFinite(px) ? px : view.width / 2, Number.isFinite(py) ? py : view.height / 2);
    fullDirty = true;
  };

  const onStop = (event: Event): void => event.stopPropagation();
  const onResize = (): void => {
    fullDirty = true;
  };
  const onCloseClick = (): void => setFullOpen(false);
  const onInfoCloseClick = (): void => {
    closeInfo();
  };
  const onMiniClick = (): void => {
    if (visible) setFullOpen(true);
  };

  fullCanvas.addEventListener('pointerdown', onPointerDown);
  fullCanvas.addEventListener('pointermove', onPointerMove);
  fullCanvas.addEventListener('pointerup', onPointerUp);
  fullCanvas.addEventListener('pointercancel', onPointerCancel);
  fullCanvas.addEventListener('pointerleave', onPointerLeave);
  for (const type of STOPPED_EVENTS) full.addEventListener(type, onStop);
  full.addEventListener('wheel', onFullWheel, { passive: false });
  closeButton.addEventListener('click', onCloseClick);
  infoClose.addEventListener('click', onInfoCloseClick);
  mini.addEventListener('click', onMiniClick);

  function setFullOpen(open: boolean): void {
    if (open === fullOpen) return;
    fullOpen = open;
    full.hidden = !open;
    drag = null;
    hovered = null;
    selected = null;
    infoBox.hidden = true;
    fullCanvas.style.cursor = '';
    fullDirty = true;
    fullDrawn = null;
    if (open) {
      window.addEventListener('resize', onResize);
      refreshStructure();
      // Beim Öffnen auf den Fahrer zentriert, 1.500 m breit.
      fullSize = measureFull();
      bigView = initialBigView(extent, fullSize.w, fullSize.h, rider.x, rider.z);
    } else {
      window.removeEventListener('resize', onResize);
    }
    for (const listener of [...fullListeners]) listener(open);
  }

  // --- Zoom -----------------------------------------------------------------------------------------------------
  const onWheel = (event: Event): void => {
    if (!visible) return;
    const wheel = event as WheelEvent;
    wheel.preventDefault();
    wheel.stopPropagation();
    targetRadius = zoomRadiusByWheel(targetRadius, wheelPixelsOf(wheel.deltaY ?? 0, wheel.deltaMode ?? 0));
  };
  mini.addEventListener('wheel', onWheel, { passive: false });

  // --- Schnittstelle --------------------------------------------------------------------------------------------
  return {
    setVisible(on: boolean): void {
      visible = on;
      mini.hidden = !on;
      if (on) miniDrawn = null;
      else setFullOpen(false);
    },
    setRider(x: number, z: number, heading: number): void {
      rider = { x, z, heading };
    },
    zoomWheel(deltaY: number, deltaMode: number): void {
      targetRadius = zoomRadiusByWheel(targetRadius, wheelPixelsOf(deltaY, deltaMode));
    },
    zoomStep(direction: 1 | -1): void {
      targetRadius = zoomRadiusByStep(targetRadius, direction);
    },
    cycleZoom(): void {
      targetRadius = clampMapRadius(nextZoomStage(targetRadius));
    },
    zoomRadius: () => targetRadius,
    openFull(): void {
      if (visible) setFullOpen(true);
    },
    closeFull(): void {
      setFullOpen(false);
    },
    isFullOpen: () => fullOpen,
    onFullChange(listener: (open: boolean) => void): () => void {
      fullListeners.add(listener);
      return () => {
        fullListeners.delete(listener);
      };
    },
    handleEscape(): boolean {
      if (!fullOpen) return false;
      if (closeInfo()) return true;
      setFullOpen(false);
      return true;
    },
    update(frameSeconds = 1 / 60): void {
      if (!visible) return;
      radius = smoothRadius(radius, targetRadius, frameSeconds);
      refreshStructure();
      const now: DrawnState = { x: rider.x, z: rider.z, heading: rider.heading, key: drawKey() };
      if (needsRedraw(miniDrawn, now, MINI_REDRAW)) drawMini();
      if (fullOpen) {
        const big: DrawnState = { x: rider.x, z: rider.z, heading: rider.heading, key: fullKey() };
        if (fullDirty || needsRedraw(fullDrawn, big, FULL_REDRAW)) drawFull();
      }
    },
    dispose(): void {
      if (fullOpen) window.removeEventListener('resize', onResize);
      fullOpen = false;
      fullListeners.clear();
      mini.removeEventListener('wheel', onWheel);
      mini.removeEventListener('click', onMiniClick);
      fullCanvas.removeEventListener('pointerdown', onPointerDown);
      fullCanvas.removeEventListener('pointermove', onPointerMove);
      fullCanvas.removeEventListener('pointerup', onPointerUp);
      fullCanvas.removeEventListener('pointercancel', onPointerCancel);
      fullCanvas.removeEventListener('pointerleave', onPointerLeave);
      for (const type of STOPPED_EVENTS) full.removeEventListener(type, onStop);
      full.removeEventListener('wheel', onFullWheel);
      closeButton.removeEventListener('click', onCloseClick);
      infoClose.removeEventListener('click', onInfoCloseClick);
      mini.remove();
      full.remove();
      relief = null;
    },
  };
}
