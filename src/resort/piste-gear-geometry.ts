// Geometrie der Pistenausstattung als reine Zahlenfelder, ohne Three.js: ein einziges Netz für Schilder, Wegweiser, Polster
// und Netze (ein Zeichenaufruf, Material mit Textur-Atlas und Scheitelpunktfarben) und das Urbild der Markierungsstange (Instanzen).
// Höhen werden je „Anker“ (ein Fußpunkt auf dem Boden) gesetzt: setzt die gezeichnete Bodenfläche neu (Fein-Bereich im Fahrmodus),
// verschiebt `shiftAnchors` die Eckpunkte des Ankers starr auf die neue Höhe. Die Zeichnung steht in `piste-gear-render.ts`.
import { leftOf } from '../core/geometry';
import {
  DIRECTION_BOARD_OFFSET,
  DIRECTION_GAP,
  DIRECTION_HEIGHT,
  DIRECTION_TOP,
  DIRECTION_WIDTH,
  NET_HEIGHT,
  PAD_HEIGHT,
  POLE_HEIGHT,
  SIGN_BOTTOM,
  SIGN_HEIGHT,
  SIGN_POST_HEIGHT,
  SIGN_WIDTH,
  type PisteGear,
} from './piste-gear';
import type { AtlasCell, AtlasLayout } from './piste-gear-atlas';

export type Rgb = readonly [number, number, number];

/** Hex-Farbe (sRGB) als lineare Werte, wie `THREE.Color` sie für Scheitelpunktfarben liefert. */
export function linearRgb(hex: number): Rgb {
  const channel = (v: number): number => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [channel((hex >> 16) & 255), channel((hex >> 8) & 255), channel(hex & 255)];
}

const WHITE: Rgb = [1, 1, 1];
const POST = linearRgb(0x4a4f55);
const PAD = linearRgb(0xe8731a);
const NET_POST = linearRgb(0x8a8f95);
/** Abstand der Schauflächen von der Mittelebene des Bretts (m, Pfosten sind dünner). */
const BOARD_FACE = 0.06;
const POST_HALF = 0.05;
/** So tief (m) reichen Pfosten unter den Boden (die Bodenfläche wechselt zwischen grob und fein um Dezimeter). */
const SINK = 0.5;
/** Unterkante des Netzes über dem Boden (m). */
const NET_BOTTOM = 0.15;

/** Ein Anker: Fußpunkt auf dem Boden, die Bodenhöhe beim Bauen und der Bereich seiner Eckpunkte. */
export interface GearAnchor {
  readonly x: number;
  readonly z: number;
  baseY: number;
  readonly first: number;
  count: number;
}

export interface GearMeshData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
  readonly anchors: GearAnchor[];
}

class Builder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];
  readonly anchors: GearAnchor[] = [];
  private current: GearAnchor | null = null;

  constructor(private readonly ground: (x: number, z: number) => number) {}

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  /** Beginnt einen Anker bei (x, z); alle folgenden Eckpunkte gehören dazu, bis der nächste beginnt. */
  anchor(x: number, z: number): void {
    this.close();
    this.current = { x, z, baseY: this.ground(x, z), first: this.vertexCount, count: 0 };
  }

  private close(): void {
    if (this.current && this.current.count > 0) this.anchors.push(this.current);
    this.current = null;
  }

  finish(): GearMeshData {
    this.close();
    return {
      positions: Float32Array.from(this.positions),
      normals: Float32Array.from(this.normals),
      uvs: Float32Array.from(this.uvs),
      colors: Float32Array.from(this.colors),
      indices: Uint32Array.from(this.indices),
      anchors: this.anchors,
    };
  }

  /** Ein Eckpunkt; `rel` ist die Höhe über dem Boden des aktuellen Ankers. */
  private vertex(x: number, rel: number, z: number, n: readonly [number, number, number], u: number, v: number, color: Rgb): number {
    const anchor = this.current;
    if (!anchor) throw new Error('piste-gear-geometry: Eckpunkt ohne Anker');
    anchor.count += 1;
    this.positions.push(x, anchor.baseY + rel, z);
    this.normals.push(n[0], n[1], n[2]);
    this.uvs.push(u, v);
    this.colors.push(color[0], color[1], color[2]);
    return this.vertexCount - 1;
  }

  private triangles(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, c, a, c, d);
  }

  /**
   * Viereck mit Ecken `bl`, `br`, `tr`, `tl` (Fußpunkt (x, z), relative Höhe), gegen den Uhrzeigersinn von der Seite gesehen, auf die
   * `normal` zeigt. Texturkoordinaten aus der Zelle (`bl` unten links).
   */
  quad(
    bl: readonly [number, number, number],
    br: readonly [number, number, number],
    tr: readonly [number, number, number],
    tl: readonly [number, number, number],
    normal: readonly [number, number, number],
    cell: AtlasCell,
    color: Rgb,
  ): void {
    const a = this.vertex(bl[0], bl[1], bl[2], normal, cell.u0, cell.v0, color);
    const b = this.vertex(br[0], br[1], br[2], normal, cell.u1, cell.v0, color);
    const c = this.vertex(tr[0], tr[1], tr[2], normal, cell.u1, cell.v1, color);
    const d = this.vertex(tl[0], tl[1], tl[2], normal, cell.u0, cell.v1, color);
    this.triangles(a, b, c, d);
  }

  /** Senkrechter Quader (vier Seiten und Deckel, ohne Boden): Mitte (cx, cz), Achse u = (ux, uz), halbe Ausdehnung hu, hv, Höhen y0 bis y1 über dem Boden. */
  box(cx: number, cz: number, y0: number, y1: number, ux: number, uz: number, hu: number, hv: number, color: Rgb, cell: AtlasCell): void {
    const vx = -uz;
    const vz = ux;
    const at = (a: number, b: number): [number, number] => [cx + ux * a + vx * b, cz + uz * a + vz * b];
    // Ecken gegen den Uhrzeigersinn von oben (Karte: x rechts, z nach unten ist im Raum von oben gesehen im Uhrzeigersinn: unten geprüft im Test).
    const corners: [number, number][] = [at(-hu, -hv), at(hu, -hv), at(hu, hv), at(-hu, hv)];
    const sideNormals: [number, number, number][] = [
      [-vx, 0, -vz],
      [ux, 0, uz],
      [vx, 0, vz],
      [-ux, 0, -uz],
    ];
    for (let i = 0; i < 4; i++) {
      const p = corners[i] as [number, number];
      const q = corners[(i + 1) % 4] as [number, number];
      // Seite p → q, gesehen von außen: links p, rechts q (Blick gegen die Normale).
      this.quad([q[0], y0, q[1]], [p[0], y0, p[1]], [p[0], y1, p[1]], [q[0], y1, q[1]], sideNormals[i] as [number, number, number], cell, color);
    }
    const c0 = corners[0] as [number, number];
    const c1 = corners[1] as [number, number];
    const c2 = corners[2] as [number, number];
    const c3 = corners[3] as [number, number];
    this.quad([c0[0], y1, c0[1]], [c3[0], y1, c3[1]], [c2[0], y1, c2[1]], [c1[0], y1, c1[1]], [0, 1, 0], cell, color);
  }

  /** Netzfeld zwischen zwei Fußpunkten: jede Seite hängt an einem eigenen Anker und folgt dem Boden an ihrem Pfosten. */
  netPanel(x0: number, z0: number, x1: number, z1: number, normal: readonly [number, number, number], cell: AtlasCell): void {
    this.anchor(x0, z0);
    const a = this.vertex(x0, NET_BOTTOM, z0, normal, cell.u0, cell.v0, WHITE);
    const b = this.vertex(x0, NET_HEIGHT, z0, normal, cell.u0, cell.v1, WHITE);
    this.anchor(x1, z1);
    const c = this.vertex(x1, NET_HEIGHT, z1, normal, cell.u1, cell.v1, WHITE);
    const d = this.vertex(x1, NET_BOTTOM, z1, normal, cell.u1, cell.v0, WHITE);
    this.indices.push(a, d, c, a, c, b);
  }

  /** Beschriftetes Brett, beidseitig lesbar: Mitte (cx, cz), Schauseite nach (nx, nz), Breite, Höhen y0 bis y1; die Rückseite zeigt `back`. */
  board(cx: number, cz: number, y0: number, y1: number, nx: number, nz: number, width: number, front: AtlasCell, back: AtlasCell): void {
    const r = leftOf({ x: nx, z: nz });
    const half = width / 2;
    const face = (sign: 1 | -1, cell: AtlasCell): void => {
      const fx = cx + nx * BOARD_FACE * sign;
      const fz = cz + nz * BOARD_FACE * sign;
      // Rechts im Blick des Betrachters: `r` von vorn, −`r` von hinten.
      const rx = r.x * sign;
      const rz = r.z * sign;
      this.quad(
        [fx - rx * half, y0, fz - rz * half],
        [fx + rx * half, y0, fz + rz * half],
        [fx + rx * half, y1, fz + rz * half],
        [fx - rx * half, y1, fz - rz * half],
        [nx * sign, 0, nz * sign],
        cell,
        WHITE,
      );
    };
    face(1, front);
    face(-1, back);
  }
}

/** Alle Teile der Ausstattung außer den Stangen als ein Netz; `ground` liefert die Höhe der gezeichneten Bodenfläche. */
export function buildGearMesh(gear: PisteGear, atlas: AtlasLayout, ground: (x: number, z: number) => number): GearMeshData {
  const b = new Builder(ground);
  const solid = atlas.solid;

  for (const sign of gear.signs) {
    b.anchor(sign.x, sign.z);
    const axis = leftOf({ x: sign.nx, z: sign.nz });
    for (const side of [-1, 1]) {
      b.box(sign.x + axis.x * side * (SIGN_WIDTH / 2 - 0.12), sign.z + axis.z * side * (SIGN_WIDTH / 2 - 0.12), -SINK, SIGN_POST_HEIGHT, axis.x, axis.z, POST_HALF, POST_HALF, POST, solid);
    }
    const cell = atlas.cellFor('sign', sign.pisteId);
    b.board(sign.x, sign.z, SIGN_BOTTOM, SIGN_BOTTOM + SIGN_HEIGHT, sign.nx, sign.nz, SIGN_WIDTH, cell, cell);
  }

  for (const sign of gear.directions) {
    b.anchor(sign.x, sign.z);
    const axis = leftOf({ x: sign.nx, z: sign.nz });
    b.box(sign.x, sign.z, -SINK, DIRECTION_TOP + 0.1, axis.x, axis.z, 0.06, 0.06, POST, solid);
    sign.boards.forEach((board, k) => {
      const top = DIRECTION_TOP - k * (DIRECTION_HEIGHT + DIRECTION_GAP);
      const frontKind = board.arrow === 'left' ? 'arrowLeft' : 'arrowRight';
      const backKind = board.arrow === 'left' ? 'arrowRight' : 'arrowLeft';
      b.board(sign.x + axis.x * DIRECTION_BOARD_OFFSET, sign.z + axis.z * DIRECTION_BOARD_OFFSET, top - DIRECTION_HEIGHT, top, sign.nx, sign.nz, DIRECTION_WIDTH, atlas.cellFor(frontKind, board.pisteId), atlas.cellFor(backKind, board.pisteId));
    });
  }

  for (const pad of gear.pads) {
    b.anchor(pad.x, pad.z);
    b.box(pad.x, pad.z, -0.2, PAD_HEIGHT, pad.dirX, pad.dirZ, pad.width / 2, pad.width / 2, PAD, solid);
  }

  // Netze: je Pfosten ein Anker, je Feld ein Viereck zwischen zwei Ankern (jede Seite folgt dem Boden an ihrem Pfosten).
  let lastEnd: { x: number; z: number } | null = null;
  for (const net of gear.nets) {
    const length = Math.hypot(net.x1 - net.x0, net.z1 - net.z0);
    if (length < 1e-6) continue;
    const dx = (net.x1 - net.x0) / length;
    const dz = (net.z1 - net.z0) / length;
    const normal: [number, number, number] = [-dz, 0, dx];
    if (!lastEnd || Math.hypot(lastEnd.x - net.x0, lastEnd.z - net.z0) > 0.05) {
      b.anchor(net.x0, net.z0);
      b.box(net.x0, net.z0, -SINK, NET_HEIGHT + 0.3, dx, dz, 0.04, 0.04, NET_POST, solid);
    }
    b.anchor(net.x1, net.z1);
    b.box(net.x1, net.z1, -SINK, NET_HEIGHT + 0.3, dx, dz, 0.04, 0.04, NET_POST, solid);
    b.netPanel(net.x0, net.z0, net.x1, net.z1, normal, atlas.net);
    lastEnd = { x: net.x1, z: net.z1 };
  }
  return b.finish();
}

/**
 * Setzt die Höhen aller Anker neu auf `ground` (nur Anker in `regions`, wenn angegeben; Rand `margin` m). Gibt zurück, ob sich
 * Eckpunkte bewegt haben.
 */
export function shiftAnchors(
  data: GearMeshData,
  ground: (x: number, z: number) => number,
  regions?: readonly { readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number }[],
  margin = 1,
): boolean {
  let changed = false;
  for (const anchor of data.anchors) {
    if (regions && !regions.some((r) => anchor.x >= r.x0 - margin && anchor.x <= r.x1 + margin && anchor.z >= r.z0 - margin && anchor.z <= r.z1 + margin)) continue;
    const y = ground(anchor.x, anchor.z);
    const dy = y - anchor.baseY;
    if (Math.abs(dy) < 1e-4) continue;
    for (let i = anchor.first; i < anchor.first + anchor.count; i++) data.positions[i * 3 + 1] = (data.positions[i * 3 + 1] as number) + dy;
    anchor.baseY = y;
    changed = true;
  }
  return changed;
}

// ---------------------------------------------------------------------------------------------------------------------
// Markierungsstange (Urbild der Instanzen)

/** Seiten des Querschnitts, Radius (m) und Tiefe unter dem Boden (m). */
export const POLE_SIDES = 6;
export const POLE_RADIUS = 0.055;
const POLE_SINK = 0.2;
/** Länge des farbigen Kopfstücks (m) und Helligkeit des unteren Teils gegenüber der Pistenfarbe. */
export const POLE_BAND = 0.6;
const POLE_BODY_SHADE = 0.55;

export interface PoleMeshData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Helligkeitsfaktor je Eckpunkt (Grauwert); mal Instanzfarbe ergibt die Farbe: unten gedämpft, oben die volle Pistenfarbe. */
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
}

/** Urbild der Stange: sechseckiges Rohr von `POLE_SINK` unter dem Boden bis `POLE_HEIGHT`, oben die Farbe, Deckel oben. */
export function buildPoleMesh(): PoleMeshData {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const bandY = POLE_HEIGHT - POLE_BAND;
  const ring = (y: number, shade: number): number => {
    const first = positions.length / 3;
    for (let i = 0; i < POLE_SIDES; i++) {
      const angle = (i / POLE_SIDES) * Math.PI * 2;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      positions.push(c * POLE_RADIUS, y, s * POLE_RADIUS);
      normals.push(c, 0, s);
      colors.push(shade, shade, shade);
    }
    return first;
  };
  const join = (lower: number, upper: number): void => {
    for (let i = 0; i < POLE_SIDES; i++) {
      const j = (i + 1) % POLE_SIDES;
      // Von außen gesehen gegen den Uhrzeigersinn (Winkel wächst von +x nach +z).
      indices.push(lower + i, upper + j, lower + j, lower + i, upper + i, upper + j);
    }
  };
  const r0 = ring(-POLE_SINK, POLE_BODY_SHADE);
  const r1 = ring(bandY, POLE_BODY_SHADE);
  const r2 = ring(bandY, 1);
  const r3 = ring(POLE_HEIGHT, 1);
  join(r0, r1);
  join(r2, r3);
  // Deckel: eigene Eckpunkte mit Normale nach oben.
  const cap = positions.length / 3;
  for (let i = 0; i < POLE_SIDES; i++) {
    const angle = (i / POLE_SIDES) * Math.PI * 2;
    positions.push(Math.cos(angle) * POLE_RADIUS, POLE_HEIGHT, Math.sin(angle) * POLE_RADIUS);
    normals.push(0, 1, 0);
    colors.push(1, 1, 1);
  }
  for (let i = 1; i < POLE_SIDES - 1; i++) indices.push(cap, cap + i + 1, cap + i);
  return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), colors: Float32Array.from(colors), indices: Uint32Array.from(indices) };
}
