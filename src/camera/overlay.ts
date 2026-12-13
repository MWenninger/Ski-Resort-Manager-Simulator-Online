// Darstellung der Bau-Vorschau: farbige Linie und Markierungen in der Szene,
// Label an der Maus und kurze Meldungen als HTML in uiRoot. Liest nur die Vorschau der
// Werkzeug-Maschine, schreibt nie in den Spielzustand.
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { liftRidePath, LIFT_LINE_SPECS } from '../core/geometry';
import type { LiftType, Vec2, Vec3 } from '../core/state';
import type { Terrain } from '../core/terrain';
import { ConnectionLines, DashedLines } from '../render/connection-render';
import { icon } from '../ui/icons';
import { localRect, placeLabel, type Rect } from './label-place';
import type { PreviewStatus, ToolPreview } from './tool-preview';
import './camera.css';

const COLORS: Record<PreviewStatus, number> = {
  valid: 0x2ecc71,
  invalid: 0xe74c3c,
  neutral: 0xffffff,
};
/** Lift-Werkzeug: Farbe des Umrisses der Anstell-Zone an Tal- und Mittelstation (nur Anzeige). */
const ZONE_COLOR = 0xe8b923;
/** Hütten-Werkzeug: Farbe der Linie, die die erlaubte Reichweite am Boden zeigt. */
const REACH_COLOR = 0x1d5fd0;
/** Hervorhebung beim Abreißen (gültig). */
const DEMOLISH_COLOR = 0xffa31a;
/** Pisten-Vorschau liegt so hoch über dem Gelände (Meter): Maßstab, Gäste 1,8 m, Pistenband ≈ 0,3 m (vorher 3). */
const PISTE_LIFT = 2;
/** Schlepplift-Vorschau: so hoch über der Fahrlinie am Boden (Meter). */
const DRAG_PREVIEW_LIFT = 2;
/** Abstand der Stützpunkte der Pisten-Linie (Meter); dicht genug für das feine Gelände (10-m-Kacheln). */
const SAMPLE_SPACING = 10;
const MAX_SAMPLES_PER_SEGMENT = 250;
/** Markergröße als Anteil des Kameraabstands. */
const MARKER_SIZE = 0.007;
const TOAST_MS = 3000;
/**
 * Flächen der Oberfläche, denen das Bau-Label ausweicht (HUD-Karten, Werkzeugleiste, Werkzeug-Hinweis, Bau-Menü, Fenster)
 * und Labels über der Szene, die per CSS-Klasse gemeldet werden, ohne dass src/camera/ aus src/resort/ importiert:
 * Parkplatz- und Hotel-Label (`.resort-parking-label`) sowie Überlast-Labels der Pisten (`.resort-overload-label`).
 */
const AVOID_SELECTOR = '.hud-card, .hud-toolbar, .tool-hint, .hud-right > .card, .panel, .intro-card, .resort-parking-label, .resort-overload-label';

export type ToastKind = 'ok' | 'error';

/** Stützpunkte einer dem Gelände folgenden Linie, etwas darüber. */
function drapePoints(terrain: Terrain, points: readonly Vec2[], lift: number = PISTE_LIFT): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < points.length; i++) {
    const b = points[i];
    if (!b) continue;
    const a = points[i - 1];
    if (a) {
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const n = Math.min(MAX_SAMPLES_PER_SEGMENT, Math.max(1, Math.ceil(length / SAMPLE_SPACING)));
      for (let s = 1; s < n; s++) {
        const x = a.x + ((b.x - a.x) * s) / n;
        const z = a.z + ((b.z - a.z) * s) / n;
        out.push({ x, y: terrain.heightAt(x, z) + lift, z });
      }
    }
    out.push({ x: b.x, y: terrain.heightAt(b.x, b.z) + lift, z: b.z });
  }
  return out;
}

export class ToolOverlay {
  private readonly group = new THREE.Group();
  private readonly lineMaterial = new LineMaterial({
    color: COLORS.neutral,
    linewidth: 4,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
    vertexColors: true,
  });
  private lineGeometry = new LineGeometry();
  private readonly line: Line2;
  private lineKey = '';
  private readonly markerGeometry = new THREE.SphereGeometry(1, 14, 10);
  private readonly markerMaterial = new THREE.MeshBasicMaterial({ color: COLORS.neutral, depthTest: false, transparent: true, opacity: 0.95 });
  private readonly markers: THREE.Mesh[] = [];
  private readonly label = document.createElement('div');
  private readonly labelText = document.createElement('div');
  private readonly labelHint = document.createElement('div');
  /** Lift-, Pisten- und Bearbeiten-Werkzeug: Verbindungsstellen der geplanten Anlage (grün verbunden, rot zu weit). */
  private readonly connections: ConnectionLines;
  /** Hütten-Werkzeug: erlaubte Reichweite um Pistenmittellinien und Stationen, gestrichelt in Blau (hebt sich vom Schnee ab). */
  private readonly reach: DashedLines;
  /** Lift-Werkzeug: Umriss der Anstell-Zone an Tal- und Mittelstation, gestrichelt in Gelb. */
  private readonly zones: DashedLines;
  private readonly toastElement = document.createElement('div');
  private readonly help = document.createElement('div');
  private toastTimer: number | null = null;
  private readonly size = new THREE.Vector2();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly uiRoot: HTMLElement,
    private readonly terrain: Terrain,
    private readonly renderer: THREE.WebGLRenderer,
  ) {
    this.line = new Line2(this.lineGeometry, this.lineMaterial);
    this.line.frustumCulled = false;
    this.line.renderOrder = 1000;
    this.line.visible = false;
    this.group.add(this.line);
    this.connections = new ConnectionLines(terrain, { linewidth: 4, opacity: 0.95, depthTest: false, renderOrder: 999 });
    this.group.add(this.connections.object);
    this.reach = new DashedLines(terrain, { color: REACH_COLOR, linewidth: 3, opacity: 0.95, depthTest: false, renderOrder: 998 });
    this.group.add(this.reach.object);
    this.zones = new DashedLines(terrain, { color: ZONE_COLOR, linewidth: 3, opacity: 0.95, depthTest: false, renderOrder: 997 });
    this.group.add(this.zones.object);
    this.group.name = 'camera-tool-overlay';
    this.scene.add(this.group);

    this.label.className = 'camera-label';
    this.labelText.className = 'camera-label-text';
    this.labelHint.className = 'camera-label-hint';
    this.label.append(this.labelText, this.labelHint);
    this.label.hidden = true;

    this.toastElement.className = 'toast toast-info';
    this.toastElement.hidden = true;
    this.toastElement.setAttribute('role', 'status');

    this.help.className = 'camera-help';
    this.help.textContent =
      'WASD/Pfeile: bewegen · Q/E: drehen · T/F: neigen · Mausrad: Zoom · Rechte Maus: verschieben';

    this.uiRoot.append(this.label, this.toastElement, this.help);
  }

  /**
   * Pro Bild aufrufen. `pointer` = Mausposition in Pixeln (null = nicht über dem Canvas),
   * `showLabel` = Label zeigen (Werkzeug aktiv und Maus über dem Gelände).
   */
  update(preview: ToolPreview | null, pointer: { x: number; y: number } | null, camera: THREE.Camera): void {
    this.renderer.getSize(this.size);
    this.lineMaterial.resolution.set(this.size.x, this.size.y);
    this.connections.setResolution(this.size.x, this.size.y);
    this.connections.set(preview?.connections ?? []);
    this.reach.setResolution(this.size.x, this.size.y);
    this.zones.setResolution(this.size.x, this.size.y);
    this.zones.set(preview?.tool === 'lift' ? preview.zones : []);
    this.reach.set(preview?.tool === 'hut' || preview?.tool === 'garage' || preview?.tool === 'terraform' || preview?.tool === 'land' ? preview.reach : []);

    if (!preview || preview.tool === 'none') {
      this.line.visible = false;
      this.setMarkers([], COLORS.neutral, camera);
      this.label.hidden = true;
      return;
    }

    const color = this.colorFor(preview);
    this.drawLine(preview, color);

    const markers: Vec3[] = [];
    if (preview.tool === 'lift') {
      const height = Math.max(DRAG_PREVIEW_LIFT, LIFT_LINE_SPECS[preview.liftType].lineHeight);
      for (const p of preview.path) markers.push({ x: p.x, y: this.terrain.heightAt(p.x, p.z) + height, z: p.z });
    } else if (preview.tool === 'piste' || preview.tool === 'edit') {
      for (const p of preview.path) markers.push({ x: p.x, y: this.terrain.heightAt(p.x, p.z) + PISTE_LIFT, z: p.z });
    } else if (preview.target?.kind === 'hut' || preview.target?.kind === 'garage' || preview.target?.kind === 'hotel') {
      const hut = preview.target.path[0];
      if (hut) markers.push({ x: hut.x, y: this.terrain.heightAt(hut.x, hut.z) + PISTE_LIFT + 6, z: hut.z });
    } else if (preview.hover && !preview.target) {
      markers.push({ x: preview.hover.x, y: this.terrain.heightAt(preview.hover.x, preview.hover.z) + PISTE_LIFT, z: preview.hover.z });
    }
    this.setMarkers(markers, color, camera);

    this.updateLabel(preview, pointer, color);
  }

  /** Meldung für ein paar Sekunden zeigen. */
  toast(text: string, kind: ToastKind): void {
    const message = document.createElement('span');
    message.textContent = text;
    // Farbe nie allein: Fehler tragen zusätzlich ein Warnsymbol.
    this.toastElement.replaceChildren(...(kind === 'error' ? [icon('warning'), message] : [message]));
    this.toastElement.className = `toast toast-${kind}`;
    this.toastElement.hidden = false;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastElement.hidden = true;
      this.toastTimer = null;
    }, TOAST_MS);
  }

  dispose(): void {
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.scene.remove(this.group);
    this.connections.dispose();
    this.reach.dispose();
    this.zones.dispose();
    this.lineGeometry.dispose();
    this.lineMaterial.dispose();
    this.markerGeometry.dispose();
    this.markerMaterial.dispose();
    this.label.remove();
    this.toastElement.remove();
    this.help.remove();
  }

  private colorFor(preview: ToolPreview): number {
    if (preview.tool === 'demolish' && preview.status === 'valid') return DEMOLISH_COLOR;
    return COLORS[preview.status];
  }

  private drawLine(preview: ToolPreview, color: number): void {
    let points: Vec3[] = [];
    /** Farbe je Punkt (Pisten: grün gültig, rot ungültig je Abschnitt). */
    let colors: number[] | null = null;
    const segments = preview.segments;
    if (preview.tool === 'lift') {
      if (preview.path.length >= 2) points = this.liftLine(preview.liftType, preview.path);
    } else if ((preview.tool === 'piste' || preview.tool === 'edit') && preview.quote) {
      if (segments && segments.length > 0) {
        points = [];
        colors = [];
        for (const segment of segments) {
          const piece = drapePoints(this.terrain, [segment.from, segment.to]);
          points.push(...piece);
          for (let i = 0; i < piece.length; i++) colors.push(segment.ok ? COLORS.valid : COLORS.invalid);
        }
      } else if (preview.path.length >= 2) points = drapePoints(this.terrain, preview.path);
    } else if (preview.tool === 'terraform' || preview.tool === 'land') {
      if (preview.path.length >= 2) points = drapePoints(this.terrain, preview.path);
    } else if (preview.target) {
      const { path, liftType } = preview.target;
      points =
        preview.target.kind === 'lift' && liftType && path.length >= 2
          ? this.liftLine(liftType, path)
          : drapePoints(this.terrain, path, PISTE_LIFT);
    }
    if (points.length < 2) {
      this.line.visible = false;
      return;
    }
    const hex = (i: number): number => colors?.[i] ?? color;
    const key = points.map((p, i) => `${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)},${hex(i)}`).join(';');
    if (key !== this.lineKey) {
      this.lineKey = key;
      this.lineGeometry.dispose();
      this.lineGeometry = new LineGeometry();
      this.lineGeometry.setPositions(points.flatMap((p) => [p.x, p.y, p.z]));
      const rgb = new THREE.Color();
      this.lineGeometry.setColors(points.flatMap((_p, i) => (rgb.setHex(hex(i)), [rgb.r, rgb.g, rgb.b])));
      this.line.geometry = this.lineGeometry;
    }
    this.line.visible = true;
  }

  /** Fahrlinie eines Lifts durch die Stationen (Tal, ggf. Mitte, Berg); Schlepplift knapp über dem Gelände. */
  private liftLine(type: LiftType, stations: readonly Vec2[]): Vec3[] {
    // Die Stützenplanung (liftRidePath) kostet etwas: nur neu rechnen, wenn sich die Stationen oder das Gelände
    // (Revision der Änderungsschicht) ändern.
    const key = `${this.terrain.revision}:${type}:${stations.map((p) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`).join(';')}`;
    if (this.liftLineCache?.key !== key) this.liftLineCache = { key, points: this.computeLiftLine(type, stations) };
    return this.liftLineCache.points;
  }

  private liftLineCache: { key: string; points: Vec3[] } | null = null;

  private computeLiftLine(type: LiftType, stations: readonly Vec2[]): Vec3[] {
    const bottom = stations[0];
    const top = stations[stations.length - 1];
    if (!bottom || !top) return [];
    const middle = stations.length > 2 ? stations[1] : undefined;
    const path = liftRidePath(this.terrain, middle ? { type, bottom, middle, top } : { type, bottom, top });
    const raise = LIFT_LINE_SPECS[type].followsTerrain ? DRAG_PREVIEW_LIFT : 0;
    return path.points.map((p) => ({ x: p.x, y: p.y + raise, z: p.z }));
  }

  private setMarkers(positions: Vec3[], color: number, camera: THREE.Camera): void {
    this.markerMaterial.color.setHex(color);
    while (this.markers.length < positions.length) {
      const mesh = new THREE.Mesh(this.markerGeometry, this.markerMaterial);
      mesh.renderOrder = 1001;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.markers.push(mesh);
    }
    this.markers.forEach((mesh, i) => {
      const p = positions[i];
      mesh.visible = p !== undefined;
      if (!p) return;
      mesh.position.set(p.x, p.y, p.z);
      mesh.scale.setScalar(Math.max(0.5, mesh.position.distanceTo(camera.position) * MARKER_SIZE));
    });
  }

  private updateLabel(preview: ToolPreview, pointer: { x: number; y: number } | null, color: number): void {
    // Ohne Text (z. B. Info- oder Abreiß-Werkzeug über leerem Gelände) gibt es nichts zu melden: der Bedienhinweis steht
    // im Werkzeug-Hinweis über der Leiste.
    if (!pointer || !preview.hover || preview.text === '') {
      this.label.hidden = true;
      return;
    }
    if (this.labelText.textContent !== preview.text) this.labelText.textContent = preview.text;
    const hint = preview.hint ?? '';
    if (this.labelHint.textContent !== hint) this.labelHint.textContent = hint;
    this.labelHint.hidden = hint === '';
    this.label.className = `camera-label camera-label-${preview.status}`;
    this.label.style.borderColor = `#${color.toString(16).padStart(6, '0')}`;
    this.label.hidden = false;
    // Neben dem Zeiger, im Bildschirm und außerhalb von HUD-Flächen (label-place.ts); Koordinaten relativ zu uiRoot.
    const origin = this.uiRoot.getBoundingClientRect();
    const spot = placeLabel(pointer, { w: this.label.offsetWidth, h: this.label.offsetHeight }, { w: this.size.x, h: this.size.y }, this.avoidRects(origin));
    this.label.style.transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`;
  }

  /** Sichtbare Flächen der Oberfläche in Koordinaten von uiRoot. */
  private avoidRects(origin: DOMRect): Rect[] {
    const rects: Rect[] = [];
    for (const node of this.uiRoot.querySelectorAll<HTMLElement>(AVOID_SELECTOR)) {
      // Von der Label-Aufteilung ausgeblendete Labels (visibility) zählen nicht.
      if (node.hidden || node.style.visibility === 'hidden' || node.getClientRects().length === 0) continue;
      const box = node.getBoundingClientRect();
      const rect = localRect(box, origin);
      if (rect) rects.push(rect);
    }
    return rects;
  }
}
