// Gemeinsame Bausteine der Gebäudemodelle: Vektor-Kurzform, Palette, Fenster, Giebel, Satteldach und Fahnenmast.
// Hütte, Hotel, Gipfelrestaurant und Garage waren Copy-Paste-Varianten mit leicht verschiedenen Zahlen; die Zahlen kommen
// jetzt als Parameter, die Farben und Maße der Modelle bleiben gleich. Reine Geometrie (Three.js), keine Spielregeln.
import * as THREE from 'three';
import type { PartBuilder } from './parts-render';

/** Punkt im Raum (Kurzform für die Aufrufe des `PartBuilder`). */
export const vec = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** Der Sockel reicht so tief unter das Gelände (Hänge); gilt für Hütten, Hotels und das Gipfelrestaurant. */
export const FOUNDATION_DEPTH = 3.5;

/** Farben, die mehrere Gebäude teilen (Stein, Holz, Dach, Schnee, Fenster, Fahne). */
export const BUILDING_COLORS = {
  stone: 0xb7a98a,
  stoneDark: 0x8c8372,
  stoneLight: 0xcfc3a6,
  timber: 0x7a4b2b,
  timberDark: 0x5d3820,
  roof: 0x6d4529,
  roofEdge: 0x4e301b,
  snow: 0xf4f8fc,
  shutter: 0xb5352b,
  shutterDark: 0x8e2820,
  frame: 0xf1ede4,
  glow: 0xffd98a,
  balcony: 0xc88a44,
  balconyDark: 0x9c6a30,
  sign: 0xe3b94a,
  pole: 0xd8d8d8,
  flagRed: 0xc8372d,
  flagWhite: 0xf5f5f5,
} as const;

export interface WindowOptions {
  /** Rote Fensterläden links und rechts. */
  readonly shutters: boolean;
  /** Blumenkasten mit Blumen unter dem Fenster. */
  readonly flowers?: boolean;
  /** Chalet-Ausführung: Querstrebe, Fensterbank und Beschläge an den Läden. */
  readonly detail?: boolean;
}

/** Farben des Blumenkastens (nur Hütten). */
const FLOWER = { box: 0x6b4a2b, leaf: 0x3f7a39, red: 0xd23c3c, yellow: 0xf0c53b } as const;

/**
 * Fenster auf einer Wand: `face` ist die Blickrichtung der Wand (Drehung um die Höhenachse), `along` die Lage entlang der
 * Wand, `offset` der Abstand der Wandfläche von der Mitte. Rahmen und Läden in `solid`, die Scheibe in `glow`.
 */
export function windowOn(
  solid: PartBuilder,
  glow: PartBuilder,
  face: number,
  along: number,
  y: number,
  offset: number,
  w: number,
  h: number,
  options: WindowOptions,
): void {
  const cos = Math.cos(face);
  const sin = Math.sin(face);
  const at = (lx: number, ly: number, lz: number): THREE.Vector3 => vec(lx * cos + lz * sin, ly, -lx * sin + lz * cos);
  const c = BUILDING_COLORS;
  solid.box(at(along, y, offset + 0.04), vec(w + 0.3, h + 0.3, 0.1), face, c.frame);
  glow.box(at(along, y, offset + 0.1), vec(w, h, 0.06), face, c.glow);
  solid.box(at(along, y, offset + 0.14), vec(0.07, h, 0.05), face, c.frame);
  if (options.detail) {
    solid.box(at(along, y + 0.0, offset + 0.14), vec(w, 0.07, 0.05), face, c.frame);
    solid.box(at(along, y - h / 2 - 0.2, offset + 0.1), vec(w + 0.5, 0.12, 0.3), face, c.timberDark);
  }
  if (options.shutters) {
    for (const side of [-1, 1]) {
      solid.box(at(along + side * (w / 2 + 0.34), y, offset + 0.1), vec(0.5, h + 0.2, 0.08), face, c.shutter);
      if (options.detail) {
        solid.box(at(along + side * (w / 2 + 0.34), y + h * 0.15, offset + 0.15), vec(0.4, 0.05, 0.04), face, c.shutterDark);
        solid.box(at(along + side * (w / 2 + 0.34), y - h * 0.15, offset + 0.15), vec(0.4, 0.05, 0.04), face, c.shutterDark);
      }
    }
  }
  if (options.flowers) {
    solid.box(at(along, y - h / 2 - 0.42, offset + 0.3), vec(w + 0.3, 0.28, 0.3), face, FLOWER.box);
    for (let i = 0; i < 5; i++) {
      const fx = along - w / 2 + (w * (i + 0.5)) / 5;
      solid.box(at(fx, y - h / 2 - 0.2, offset + 0.3), vec(0.16, 0.16, 0.16), face, i % 2 === 0 ? FLOWER.red : FLOWER.yellow);
    }
    solid.box(at(along, y - h / 2 - 0.28, offset + 0.3), vec(w + 0.1, 0.12, 0.26), face, FLOWER.leaf);
  }
}

export interface GableSpec {
  /** Breite des Gebäudes (m), die Giebel stehen an seinen beiden Schmalseiten bei ±width/2. */
  readonly width: number;
  /** Tiefe des Giebeldreiecks an der Traufe (m). */
  readonly span: number;
  /** Höhe der Dachspitze über der Traufe (m), ohne die 0,25 m Zugabe. */
  readonly rise: number;
  /** Höhe der Wandoberkante. */
  readonly wallTop: number;
}

/** Giebel an den Schmalseiten (Dreiecksprismen, 0,4 m dick). */
export function addGables(solid: PartBuilder, spec: GableSpec, color: number): void {
  for (const sx of [-1, 1]) {
    const shape = new THREE.Shape();
    shape.moveTo(-spec.span / 2, 0);
    shape.lineTo(spec.span / 2, 0);
    shape.lineTo(0, spec.rise + 0.25);
    shape.closePath();
    const gable = new THREE.ExtrudeGeometry(shape, { depth: 0.4, bevelEnabled: false });
    gable.rotateY(Math.PI / 2);
    gable.translate(sx * (spec.width / 2) - 0.2, spec.wallTop, 0);
    solid.add(gable, color);
  }
}

export interface GabledRoofSpec {
  /** Breite des Gebäudes entlang des Firsts (m). */
  readonly width: number;
  /** Halbe Tiefe der Wand bis zur Traufe (m); dazu kommt der Überstand. */
  readonly halfDepth: number;
  readonly overhang: number;
  readonly rise: number;
  readonly wallTop: number;
  readonly thickness: number;
}

/** Satteldach als zwei gekippte Platten mit Schneehaube, Randbrett an der Traufe und Schnee auf dem First. */
export function addGabledRoof(solid: PartBuilder, spec: GabledRoofSpec): void {
  const c = BUILDING_COLORS;
  const halfSpan = spec.halfDepth + spec.overhang;
  const pitch = Math.atan2(spec.rise + 0.1, halfSpan);
  const slopeLength = Math.hypot(halfSpan, spec.rise + 0.1);
  const roofWidth = spec.width + 2 * spec.overhang + 0.4;
  for (const sz of [-1, 1]) {
    const cz = (sz * halfSpan) / 2;
    const cy = spec.wallTop + (spec.rise + 0.1) / 2 + 0.05;
    solid.rbox(vec(0, cy, cz), vec(roofWidth, spec.thickness, slopeLength), 0.06, c.roof, 0, sz * pitch);
    // Schneehaube: etwas schmaler, leicht höher, am First dicker.
    solid.rbox(vec(0, cy + 0.2, cz * 0.93), vec(roofWidth - 1.8, 0.22, slopeLength - 1.3), 0.06, c.snow, 0, sz * pitch);
    // Randbrett an der Traufe.
    solid.box(vec(0, spec.wallTop - 0.05, sz * (halfSpan - 0.05)), vec(roofWidth, 0.22, 0.14), 0, c.roofEdge);
  }
  solid.box(vec(0, spec.wallTop + spec.rise + 0.28, 0), vec(roofWidth - 0.2, 0.2, 0.5), 0, c.snow);
}

/**
 * Fahnenmast mit rot-weiß-roter Fahne: Mast von `base` bis `base.y + height`, die Fahne hängt rechts davon, ihre
 * Oberkante liegt `flagTop` über `base.y`. `radii` sind die Radien am Fuß und an der Spitze.
 */
export function addFlagPole(solid: PartBuilder, base: THREE.Vector3, height: number, flagTop: number, radii: readonly [number, number] = [0.09, 0.07]): void {
  const c = BUILDING_COLORS;
  solid.tube(base, vec(base.x, base.y + height, base.z), radii[0], radii[1], c.pole, 6);
  for (let i = 0; i < 3; i++) solid.box(vec(base.x + 0.8, base.y + flagTop - i * 0.28, base.z), vec(1.4, 0.28, 0.05), 0, i === 1 ? c.flagWhite : c.flagRed);
}
