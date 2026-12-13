// Gestrichelte Linien am Boden, die dem Gelände folgen: Verbindungsstellen zwischen Lift und Piste (grün =
// verbunden, rot = knapp zu weit, Logik in src/core/connect.ts) und die Reichweite im Hütten-Werkzeug.
// Liest nur Linienzüge bzw. Verbindungen, schreibt nie in den Zustand.
import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { ConnectionLink } from '../core/connect';
import type { Vec2 } from '../core/state';
import type { Terrain } from '../core/terrain';

/**
 * Abstand der Stützpunkte entlang der Linie (m) und Höhe über dem Gelände (m). Maßstab: Gäste sind 1,8 m, das Pistenband
 * liegt nur ≈ 0,3 m über dem Boden; die Linie schwebt daher ≈ 1,5 m (vorher 2,5). Dichter abgetastet (8 m), damit sie
 * dem feinen Gelände (10-m-Kacheln) folgt.
 */
const SAMPLE_SPACING = 8;
const LIFT = 1.5;
/** Farben der Verbindungen: grün = Gäste kommen hinüber, rot = knapp zu weit. */
const CONNECTED_COLOR = 0x2ecc71;
const NEAR_MISS_COLOR = 0xe74c3c;
/**
 * Fallen beide Punkte (fast) zusammen, z. B. eine eingerastete Piste an der Station, zeigt ein kleiner
 * gestrichelter Kreis mit diesem Radius (m) die Verbindung, weil eine Linie dann unsichtbar wäre. Die Stationen sind
 * 7–11 m breit (Halbmesser 3,5–5,5 m): 4,5 m umschließt eine Station knapp.
 */
const MARK_RADIUS = 4.5;
const MARK_SEGMENTS = 16;

export interface DashedLinesOptions {
  readonly color: number;
  /** Linienbreite in Pixeln. */
  readonly linewidth: number;
  readonly opacity: number;
  /** false: Linie wird auch hinter Gelände gezeichnet (für Werkzeug-Hervorhebung). */
  readonly depthTest: boolean;
  readonly renderOrder: number;
  /** false: durchgezogene Linie (Standard: gestrichelt). */
  readonly dashed?: boolean;
  /** Länge von Strich und Lücke in Metern (Standard `DASH_SIZE`/`GAP_SIZE`). */
  readonly dashSize?: number;
  readonly gapSize?: number;
}

/** Standard-Strichlänge und -Lücke (m) für große Umrisse (Reichweite, Garagenradius, Anstell-Zone). */
export const DASH_SIZE = 8;
export const GAP_SIZE = 6;
/** Verbindungsstellen sind kurz (Linie oder Kreis ≈ 6 m): halb so lange Striche, sonst sähe man nur einen Strich. */
export const CONNECTION_DASH_SIZE = 3;
export const CONNECTION_GAP_SIZE = 2.5;

export class DashedLines {
  readonly object: LineSegments2;
  private readonly material: LineMaterial;
  private geometry = new LineSegmentsGeometry();
  private key = '';

  constructor(
    private readonly terrain: Terrain,
    options: DashedLinesOptions,
  ) {
    this.material = new LineMaterial({
      color: options.color,
      linewidth: options.linewidth,
      dashed: options.dashed ?? true,
      dashSize: options.dashSize ?? DASH_SIZE,
      gapSize: options.gapSize ?? GAP_SIZE,
      transparent: true,
      opacity: options.opacity,
      depthTest: options.depthTest,
    });
    this.object = new LineSegments2(this.geometry, this.material);
    this.object.frustumCulled = false;
    this.object.renderOrder = options.renderOrder;
    this.object.visible = false;
  }

  /** Bildschirmgröße in Pixeln (für die Linienbreite). */
  setResolution(width: number, height: number): void {
    this.material.resolution.set(width, height);
  }

  /** Setzt die Linienzüge; baut nur neu, wenn sie sich oder das Gelände (Revision) geändert haben. */
  set(polylines: readonly (readonly Vec2[])[]): void {
    const key = `${this.terrain.revision}#` + polylines.map((line) => line.map((p) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`).join(' ')).join('|');
    if (key === this.key) return;
    this.key = key;
    const positions: number[] = [];
    for (const line of polylines) {
      const points = this.sample(line);
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        if (a && b) positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
    this.geometry.dispose();
    this.geometry = new LineSegmentsGeometry();
    this.object.geometry = this.geometry;
    if (positions.length === 0) {
      this.object.visible = false;
      return;
    }
    this.geometry.setPositions(positions);
    this.object.computeLineDistances();
    this.object.visible = true;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }

  private sample(line: readonly Vec2[]): { x: number; y: number; z: number }[] {
    const out: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < line.length; i++) {
      const b = line[i];
      if (!b) continue;
      const a = line[i - 1];
      if (a) {
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / SAMPLE_SPACING));
        for (let s = 1; s < n; s++) {
          const x = a.x + ((b.x - a.x) * s) / n;
          const z = a.z + ((b.z - a.z) * s) / n;
          out.push({ x, y: this.terrain.heightAt(x, z) + LIFT, z });
        }
      }
      out.push({ x: b.x, y: this.terrain.heightAt(b.x, b.z) + LIFT, z: b.z });
    }
    return out;
  }
}

/** Linienzug einer Verbindung: gerade Linie, bei (fast) gleichen Punkten ein kleiner Kreis um den Punkt. */
export function connectionPolyline(link: Pick<ConnectionLink, 'from' | 'to'>): Vec2[] {
  const { from, to } = link;
  if (Math.hypot(to.x - from.x, to.z - from.z) >= MARK_RADIUS) return [from, to];
  const circle: Vec2[] = [];
  for (let i = 0; i <= MARK_SEGMENTS; i++) {
    const angle = (i / MARK_SEGMENTS) * Math.PI * 2;
    circle.push({ x: to.x + Math.cos(angle) * MARK_RADIUS, z: to.z + Math.sin(angle) * MARK_RADIUS });
  }
  return circle;
}

/** Verbindungsstellen am Boden: grüne und rote gestrichelte Linien. */
export class ConnectionLines {
  readonly object = new THREE.Group();
  private readonly connected: DashedLines;
  private readonly nearMiss: DashedLines;

  constructor(terrain: Terrain, options: Omit<DashedLinesOptions, 'color'>) {
    const dash = { dashSize: CONNECTION_DASH_SIZE, gapSize: CONNECTION_GAP_SIZE };
    this.connected = new DashedLines(terrain, { ...dash, ...options, color: CONNECTED_COLOR });
    this.nearMiss = new DashedLines(terrain, { ...dash, ...options, color: NEAR_MISS_COLOR });
    this.object.name = 'connection-lines';
    this.object.add(this.connected.object, this.nearMiss.object);
  }

  setResolution(width: number, height: number): void {
    this.connected.setResolution(width, height);
    this.nearMiss.setResolution(width, height);
  }

  set(links: readonly ConnectionLink[]): void {
    this.connected.set(links.filter((link) => link.connected).map(connectionPolyline));
    this.nearMiss.set(links.filter((link) => !link.connected).map(connectionPolyline));
  }

  dispose(): void {
    this.object.removeFromParent();
    this.connected.dispose();
    this.nearMiss.dispose();
  }
}

/** Dauerhafte Verbindungsstellen im Gebiet (dünn, vom Gelände verdeckt). */
export function createPermanentConnectionLines(terrain: Terrain): ConnectionLines {
  return new ConnectionLines(terrain, { linewidth: 2, opacity: 0.9, depthTest: true, renderOrder: 5 });
}
