// Geometrie der Fahrerfigur (Zeichendatei, W4a, neu in Paket G-F): prozedurale Figur ohne Bild-Assets. Beide Stufen entstehen aus
// derselben Bauanleitung (`buildFigure`) mit verschiedener Feinheit, die mittlere sieht der nahen daher ähnlich. Jede Stufe ist EINE
// Geometrie mit starren Knochengewichten (jeder Eckpunkt hängt mit Gewicht 1 an genau einem Knochen), gezeichnet als `SkinnedMesh`:
// ein Zeichenaufruf je Stufe, je Bild bewegen sich nur die Knochen. Teile liegen im Raum ihres Knochens (Entwurfsmaß, Blick +z, lokal
// +x links).
//
// Formen (Vorbild 2026-12-15: aufrecht, ruhig, matte Flächen): Rumpf, Becken, Glieder, Helm usw. sind Ringflächen (`loft`: je Reihe
// Höhe, Halbachsen, Versatz, Superellipse) mit gemeinsamen Nähten, also glatt schattiert; Gelenke sind Kugeln gleichen Radius an beiden
// Gliedern (Knie, Ellbogen: die Vereinigung zweier Kapseln hat außen keine Kante). Kleidung: weite Jacke bis über die Hüfte mit
// dunklem Querstreifen über Brust und Ärmel (Farbgrenzen über doppelte Reihen scharf), hoher weicher Kragen bis unter die Nase und
// Kapuzenwulst (beide am Kopf, in der Ich-Sicht mit ausgeblendet), Helm mit hellem Brillenband, kleine Handschuhe, weite gerade Hose,
// helle Skischuhe. Falten, Nähte, Glanzlichter: Helligkeit je Eckpunkt (`shade`), das Material bleibt das matte Lambert-Material
// (Leistung vor Detail, nah ≤ 4.400 Dreiecke).
//
// Eckpunkt-Attribut `color` = Farbe × Helligkeit. Die Jacke (zwei Töne) wird beim Umfärben neu geschrieben, die Helligkeit bleibt.
import * as THREE from 'three';
import {
  FOREARM,
  SHIN,
  SKI_TAIL,
  SKI_TAIL_FLAT,
  SKI_THICKNESS,
  SKI_TIP,
  SKI_TIP_FLAT,
  THIGH,
  THIGH_RADIUS,
  UPPER_ARM,
  skiBaseHeight,
  skiHalfWidth,
} from './rider-dims';

/** Knochen der Figur (Index = Platz im Skelett und im Attribut `skinIndex`). */
export const BONE = {
  pelvis: 0,
  torso: 1,
  head: 2,
  upperArmL: 3,
  forearmL: 4,
  handL: 5,
  upperArmR: 6,
  forearmR: 7,
  handR: 8,
  thighL: 9,
  shinL: 10,
  skiL: 11,
  thighR: 12,
  shinR: 13,
  skiR: 14,
} as const;
export const BONE_COUNT = 15;

// --- Farben (eigene Palette; Jacke aus den Einstellungen) ---
const PANTS = 0x2a313c;
const BOOT = 0xd6dade;
const BOOT_CUFF = 0xe2e5e9;
const BOOT_SOLE = 0x2a2d32;
const BUCKLE = 0x5c636c;
const METAL = 0xb4bcc6;
const GLOVE = 0x1c1f24;
const POLE = 0xa9b1bb;
const POLE_GRIP = 0x1a1c20;
const BASKET = 0xc9b04a;
const SKIN = 0xe0b08a;
const HELMET = 0x1f2329;
const ACCENT = 0x3fb6c4;
/** Helles Brillenband und Brillenrahmen (Vorbild: heller Streifen um den dunklen Helm). */
const STRAP = 0xe4e8ec;
const GOGGLE_FRAME = 0xd3d8de;
const LENS_TOP = 0x26303b;
const LENS_BOTTOM = 0x5b6b7e;
/** Querstreifen über Brust und Ärmel sowie Saumband: dunkles Anthrazit, unabhängig von der Jackenfarbe. */
const STRIPE = 0x30353c;
const SKI_TOP = 0x1d2128;
const SKI_SIDE = 0x4c535c;
const SKI_EDGE = 0xc2c8cf;
const SKI_BASE = 0x0e1013;
const BINDING = 0x9aa3ad;
const BINDING_DARK = 0x24272c;

/** Platzhalter der Jackentöne (werden von `paintJacket` gesetzt). */
export const JACKET = -1;
export const JACKET_DARK = -2;
type ToneFn = (x: number, y: number, z: number) => number;
type Tone = number | ToneFn;

/** Dunkler Jackenton: Hauptfarbe × 0,55 (Innenseite von Saum und Kragen). */
const DARK_FACTOR = 0.55;

/** Eigenschaften eines Teils: Helligkeit je Eckpunkt (Falten, Nähte, Glanzlicht; bleibt beim Umfärben der Jacke erhalten). */
interface Style {
  shade?: ToneFn;
}

/** Eine fertige Stufe: Geometrie plus je Eckpunkt Jackenton (0 keiner, 1 Haupt, 2 dunkel) und Helligkeit. */
export interface FigureGeometry {
  readonly geometry: THREE.BufferGeometry;
  readonly tones: Uint8Array;
  readonly shades: Float32Array;
}

/** Sammelt Teile mit Knochen und Farbe zu einer indizierten Geometrie. */
class SkinnedBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly bones: number[] = [];
  private readonly tones: number[] = [];
  private readonly shades: number[] = [];
  private readonly indices: number[] = [];
  private readonly color = new THREE.Color();
  private readonly p = new THREE.Vector3();
  private readonly n = new THREE.Vector3();

  /** Fügt `geometry` (wird freigegeben) mit der Lage `matrix` im Raum des Knochens `bone` hinzu. */
  add(geometry: THREE.BufferGeometry, bone: number, tone: Tone, style: Style = {}, matrix?: THREE.Matrix4): void {
    if (matrix) geometry.applyMatrix4(matrix);
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    const pos = geometry.getAttribute('position');
    const nor = geometry.getAttribute('normal');
    const base = this.positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      const p = this.p.set(pos.getX(i), pos.getY(i), pos.getZ(i));
      const n = this.n.set(nor.getX(i), nor.getY(i), nor.getZ(i));
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(n.x, n.y, n.z);
      const shade = style.shade ? style.shade(p.x, p.y, p.z) : 1;
      const value = typeof tone === 'function' ? tone(p.x, p.y, p.z) : tone;
      this.shades.push(shade);
      if (value < 0) {
        this.colors.push(shade, shade, shade);
        this.tones.push(value === JACKET ? 1 : 2);
      } else {
        this.color.setHex(value);
        this.colors.push(this.color.r * shade, this.color.g * shade, this.color.b * shade);
        this.tones.push(0);
      }
      this.bones.push(bone);
    }
    if (geometry.index) {
      const index = geometry.index;
      for (let i = 0; i < index.count; i++) this.indices.push(base + index.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) this.indices.push(base + i);
    }
    geometry.dispose();
  }

  build(): FigureGeometry {
    const geometry = new THREE.BufferGeometry();
    const count = this.positions.length / 3;
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    const skinIndex = new Uint16Array(count * 4);
    const skinWeight = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      skinIndex[i * 4] = this.bones[i]!;
      skinWeight[i * 4] = 1;
    }
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    geometry.setIndex(this.indices);
    return { geometry, tones: Uint8Array.from(this.tones), shades: Float32Array.from(this.shades) };
  }
}

/** Schreibt die Jackenfarbe `hex` (und ihren dunklen Ton) in die Eckpunktfarben einer Stufe, mit der gespeicherten Helligkeit. */
export function paintJacket(figure: FigureGeometry, hex: number): void {
  const main = new THREE.Color(hex);
  const dark = main.clone().multiplyScalar(DARK_FACTOR);
  const colors = figure.geometry.getAttribute('color') as THREE.BufferAttribute;
  const { tones, shades } = figure;
  for (let i = 0; i < tones.length; i++) {
    const tone = tones[i];
    if (tone === 0) continue;
    const c = tone === 1 ? main : dark;
    const s = shades[i]!;
    colors.setXYZ(i, c.r * s, c.g * s, c.b * s);
  }
  colors.needsUpdate = true;
}

// --- Formen ---

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);

/** Lage: verschieben, drehen (Euler XYZ), skalieren. */
function place(position: THREE.Vector3, rotation: THREE.Euler | null = null, scale: THREE.Vector3 | null = null): THREE.Matrix4 {
  return new THREE.Matrix4().compose(position, new THREE.Quaternion().setFromEuler(rotation ?? new THREE.Euler()), scale ?? new THREE.Vector3(1, 1, 1));
}

/**
 * Gitterfläche aus `rows` × `cols` Punkten (`at(i, j)`); `wrap` schließt die Spalten zum Ring (ohne doppelte Naht, daher glatt).
 * Reihen laufen mit wachsendem i nach oben, Spalten mit wachsendem j gegen den Uhrzeigersinn von oben gesehen (von +z nach +x):
 * so zeigen die Normalen nach außen.
 */
function grid(rows: number, cols: number, wrap: boolean, at: (i: number, j: number, out: THREE.Vector3) => void): THREE.BufferGeometry {
  const positions = new Float32Array(rows * cols * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      at(i, j, p);
      positions.set([p.x, p.y, p.z], (i * cols + j) * 3);
    }
  }
  const index: number[] = [];
  const spans = wrap ? cols : cols - 1;
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < spans; j++) {
      const j1 = (j + 1) % cols;
      const a = i * cols + j;
      const b = i * cols + j1;
      const c = (i + 1) * cols + j;
      const d = (i + 1) * cols + j1;
      index.push(a, b, c, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Reihe einer Ringfläche: Höhe, Halbachsen quer (x) und längs (z), Versatz nach vorn, Superellipse (2 = Ellipse, größer = kantiger). */
interface Ring {
  y: number;
  rx: number;
  rz: number;
  z?: number;
  n?: number;
}

/** Superellipse: Vorzeichen bleibt, Betrag hoch 2/n. */
function se(s: number, n: number): number {
  return Math.sign(s) * Math.abs(s) ** (2 / n);
}

/** Punkt einer Ringfläche bei Winkel `theta` (ab +z, positiv nach +x) auf dem Ring `r`, um `lift` nach außen versetzt. */
function ringPoint(r: Ring, theta: number, lift: number, out: THREE.Vector3): THREE.Vector3 {
  const n = r.n ?? 2;
  const sx = se(Math.sin(theta), n);
  const cz = se(Math.cos(theta), n);
  // Abheben entlang der Ellipsen-Normale (für kleine Werte genau genug).
  const nx = r.rx > 1e-6 ? sx / r.rx : 0;
  const nz = r.rz > 1e-6 ? cz / r.rz : 0;
  const len = Math.hypot(nx, nz) || 1;
  return out.set(r.rx * sx + (lift * nx) / len, r.y, (r.z ?? 0) + r.rz * cz + (lift * nz) / len);
}

/** Ringfläche aus Reihen (unten nach oben), `radial` Spalten. */
function loft(rings: readonly Ring[], radial: number): THREE.BufferGeometry {
  return grid(rings.length, radial, true, (i, j, out) => ringPoint(rings[i]!, (j / radial) * Math.PI * 2, 0, out));
}

/**
 * Glied als Ringfläche um −y: oben eine Halbkugel mit Radius `r0` um den Ursprung, unten eine mit `r1` um (0, −length, 0), dazwischen
 * `mid` Reihen mit dem Radius aus `shape(t)` (t = 0 unten … 1 oben, ohne `shape` linear). `rz` streckt den Querschnitt nach vorn.
 */
function limbRings(length: number, r0: number, r1: number, cap: number, mid: number, shape?: (t: number) => number, rz = 1): Ring[] {
  const rings: Ring[] = [];
  for (let k = 0; k <= cap; k++) {
    const a = -Math.PI / 2 + (k / cap) * (Math.PI / 2);
    const r = r1 * Math.cos(a);
    rings.push({ y: -length + r1 * Math.sin(a), rx: r, rz: r * rz });
  }
  for (let k = 1; k <= mid; k++) {
    const t = k / (mid + 1);
    const r = shape ? shape(t) : r1 + (r0 - r1) * t;
    rings.push({ y: -length + length * t, rx: r, rz: r * rz });
  }
  for (let k = 0; k <= cap; k++) {
    const a = (k / cap) * (Math.PI / 2);
    const r = r0 * Math.cos(a);
    rings.push({ y: r0 * Math.sin(a), rx: r, rz: r * rz });
  }
  return rings;
}

/** Ellipsoid als Ringfläche (Mitte, Halbachsen), `rings` Reihen von Pol zu Pol. */
function ellipsoidRings(center: THREE.Vector3, radii: THREE.Vector3, count: number): Ring[] {
  const out: Ring[] = [];
  for (let k = 0; k <= count; k++) {
    const a = -Math.PI / 2 + (k / count) * Math.PI;
    out.push({ y: center.y + radii.y * Math.sin(a), rx: radii.x * Math.cos(a), rz: radii.z * Math.cos(a), z: center.z });
  }
  return out;
}

/** Rohr zwischen zwei Punkten (Zylinder, wahlweise kegelig). */
function tube(from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, radial: number, open = false): THREE.BufferGeometry {
  const length = from.distanceTo(to);
  const geometry = new THREE.CylinderGeometry(r1, r0, length, radial, 1, open);
  const rotation = new THREE.Quaternion().setFromUnitVectors(UP, to.clone().sub(from).normalize());
  geometry.applyMatrix4(new THREE.Matrix4().compose(from.clone().add(to).multiplyScalar(0.5), rotation, new THREE.Vector3(1, 1, 1)));
  return geometry;
}

/** Drehkörper aus Profil (Radius, Höhe), unten nach oben. */
function lathe(profile: readonly (readonly [number, number])[], radial: number): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(Math.max(1e-4, r), y)),
    radial,
  );
}

function box(center: THREE.Vector3, size: THREE.Vector3, rotation: THREE.Euler | null = null): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(size.x, size.y, size.z);
  geometry.applyMatrix4(place(center, rotation));
  return geometry;
}

/**
 * Gebogener Streifen mit rechteckigem Querschnitt entlang einer Ellipse um die y-Achse (Brillenrahmen, Helmband): Winkel `t0`..`t1`
 * (ab +z), Höhen `ys` (aufsteigend, Reihen für Farbstreifen), innen Halbachsen `rx`/`rz` um `cz`, Dicke `depth`.
 */
function arcBand(t0: number, t1: number, ys: readonly number[], rx: number, rz: number, cz: number, depth: number, cols: number): THREE.BufferGeometry {
  // Querschnitt als Ring von Punkten (außen von unten nach oben, dann innen von oben nach unten), entlang des Bogens gefegt.
  const section: [number, number][] = [];
  for (const y of ys) section.push([depth, y]);
  for (let k = ys.length - 1; k >= 0; k--) section.push([0, ys[k]!]);
  const positions: number[] = [];
  const index: number[] = [];
  const per = section.length;
  for (let j = 0; j <= cols; j++) {
    const t = t0 + ((t1 - t0) * j) / cols;
    const s = Math.sin(t);
    const c = Math.cos(t);
    const nx = s / rx;
    const nz = c / rz;
    const len = Math.hypot(nx, nz);
    for (const [d, y] of section) positions.push(rx * s + (d * nx) / len, y, cz + rz * c + (d * nz) / len);
    if (j > 0) {
      for (let k = 0; k < per; k++) {
        const k1 = (k + 1) % per;
        const a = (j - 1) * per + k;
        const b = (j - 1) * per + k1;
        const e = j * per + k;
        const f = j * per + k1;
        index.push(a, e, b, b, e, f);
      }
    }
  }
  // Endkappen (Fächer über den konvexen Querschnitt).
  for (let k = 1; k < per - 1; k++) {
    index.push(0, k, k + 1);
    const e = cols * per;
    index.push(e, e + k + 1, e + k);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  // Flache Schattierung je Seite: die Kanten des Rechtecks bleiben scharf.
  const flat = geometry.toNonIndexed();
  geometry.dispose();
  flat.computeVertexNormals();
  return flat;
}

// --- Ski ---

/**
 * Ski als Band entlang z: Lauffläche nach `skiBaseHeight` (Schaufel und Ende aufgebogen), Breite nach `skiHalfWidth` (tailliert,
 * an Spitze und Ende gerundet), Dicke unter der Bindung `SKI_THICKNESS`, zu den Enden dünner. Getrennte Flächen (scharfe Kanten):
 * Oberseite (nah mit Mittelstreifen), Wangen, Belag; Endkappen vorn und hinten.
 */
function addSki(builder: SkinnedBuilder, bone: number, stations: readonly number[], detail: boolean): void {
  const rows = stations.map((z) => {
    let w = skiHalfWidth(z);
    if (z > SKI_TIP - 0.06) w *= 0.42 + 0.58 * Math.sqrt(Math.max(0, (SKI_TIP - z) / 0.06));
    if (z < SKI_TAIL + 0.03) w *= 0.7 + 0.3 * Math.sqrt(Math.max(0, (z - SKI_TAIL) / 0.03));
    const yb = skiBaseHeight(z);
    const fromBinding = Math.min(1, Math.abs(z) / (z > 0 ? SKI_TIP : -SKI_TAIL));
    const t = SKI_THICKNESS * (1 - 0.6 * fromBinding * fromBinding);
    return { z, w, yb, yt: yb + t };
  });
  type Row = (typeof rows)[number];
  const strip = (pick: (r: Row) => THREE.Vector3[], tone: Tone): void => {
    const positions: number[] = [];
    const index: number[] = [];
    let per = 0;
    rows.forEach((row, i) => {
      const points = pick(row);
      per = points.length;
      for (const p of points) positions.push(p.x, p.y, p.z);
      if (i > 0) {
        for (let k = 0; k < per - 1; k++) {
          const a = (i - 1) * per + k;
          index.push(a, a + per, a + 1, a + 1, a + per, a + per + 1);
        }
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    builder.add(geometry, bone, tone);
  };
  // Oberseite (Normale +y): Mittelstreifen in der Akzentfarbe, Schaufel und Ende in Akzent, dazwischen dunkel.
  const topTone: ToneFn = (x, _y, z) => {
    if (z > SKI_TIP_FLAT - 0.04 || z < SKI_TAIL_FLAT + 0.02) return ACCENT;
    return Math.abs(x) < skiHalfWidth(z) * 0.34 && z > -0.3 ? ACCENT : SKI_TOP;
  };
  if (detail) {
    strip((r) => [v(-r.w, r.yt, r.z), v(-r.w * 0.35, r.yt, r.z), v(-r.w * 0.33, r.yt, r.z), v(r.w * 0.33, r.yt, r.z), v(r.w * 0.35, r.yt, r.z), v(r.w, r.yt, r.z)], topTone);
  } else {
    strip((r) => [v(-r.w, r.yt, r.z), v(r.w, r.yt, r.z)], (_x, _y, z) => (z > SKI_TIP_FLAT - 0.04 ? ACCENT : SKI_TOP));
  }
  strip((r) => [v(r.w, r.yb, r.z), v(-r.w, r.yb, r.z)], SKI_BASE);
  // Wangen (links +x, rechts −x), unten hell als Stahlkante.
  const sideTone: ToneFn = (_x, y, z) => (y < skiBaseHeight(z) + 0.004 ? SKI_EDGE : SKI_SIDE);
  strip((r) => [v(r.w, r.yt, r.z), v(r.w, r.yb, r.z)], sideTone);
  strip((r) => [v(-r.w, r.yb, r.z), v(-r.w, r.yt, r.z)], sideTone);
  const cap = (r: Row, front: boolean): void => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-r.w, r.yb, r.z, r.w, r.yb, r.z, r.w, r.yt, r.z, -r.w, r.yt, r.z], 3));
    geometry.setIndex(front ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
    geometry.computeVertexNormals();
    builder.add(geometry, bone, SKI_SIDE);
  };
  cap(rows[0]!, false);
  cap(rows[rows.length - 1]!, true);
}

/** Stützstellen des Skis: dicht an den Aufbiegungen, locker in der Mitte. */
function skiStations(midCount: number, tipCount: number): number[] {
  const z: number[] = [SKI_TAIL, (SKI_TAIL + SKI_TAIL_FLAT) / 2];
  for (let i = 0; i <= midCount; i++) z.push(SKI_TAIL_FLAT + ((SKI_TIP_FLAT - SKI_TAIL_FLAT) * i) / midCount);
  for (let i = 1; i <= tipCount; i++) z.push(SKI_TIP_FLAT + ((SKI_TIP - SKI_TIP_FLAT) * i) / tipCount);
  return z;
}

// --- Maße der Kleidung (Reihen der Ringflächen, im Raum des jeweiligen Knochens) ---

/** Grenzen am Rumpf: Saumband unten (dunkel) und Querstreifen über die Brust (dunkel); doppelte Reihen geben scharfe Kanten. */
const HEM_TOP = -0.1305;
const STRIPE_LOW = 0.2005;
const STRIPE_HIGH = 0.2805;

/**
 * Rumpf (weite Jacke) ab Beckenmitte: Saum weit unter der Hüfte und vorn weit (die gebeugten Oberschenkel stoßen nicht durch),
 * innen eine Lippe zum geschlossenen Boden; gerader, kastiger Körper, runde Schultern, oben geschlossen (Kragen und Kapuze sitzen
 * am Kopf). Querschnitt leicht kantig (n 2,4 bis 2,6).
 */
const TORSO_RINGS: readonly Ring[] = [
  { y: -0.03, rx: 0, rz: 0, z: 0.005 },
  { y: -0.115, rx: 0.15, rz: 0.118, z: 0.012 },
  { y: -0.163, rx: 0.213, rz: 0.172, z: 0.024, n: 2.4 },
  { y: -0.156, rx: 0.223, rz: 0.181, z: 0.024, n: 2.4 },
  { y: -0.131, rx: 0.224, rz: 0.18, z: 0.023, n: 2.4 },
  { y: -0.13, rx: 0.224, rz: 0.18, z: 0.023, n: 2.4 },
  { y: -0.05, rx: 0.218, rz: 0.17, z: 0.017, n: 2.4 },
  { y: 0.06, rx: 0.209, rz: 0.16, z: 0.01, n: 2.4 },
  { y: 0.2, rx: 0.212, rz: 0.156, z: 0.007, n: 2.5 },
  { y: 0.201, rx: 0.212, rz: 0.156, z: 0.007, n: 2.5 },
  { y: 0.28, rx: 0.214, rz: 0.152, z: 0.005, n: 2.5 },
  { y: 0.281, rx: 0.214, rz: 0.152, z: 0.005, n: 2.5 },
  { y: 0.36, rx: 0.211, rz: 0.143, z: 0.001, n: 2.6 },
  { y: 0.415, rx: 0.197, rz: 0.13, z: -0.004, n: 2.5 },
  { y: 0.455, rx: 0.152, rz: 0.108, z: -0.006, n: 2.2 },
  { y: 0.482, rx: 0.09, rz: 0.078, z: -0.004 },
  { y: 0.497, rx: 0, rz: 0 },
];
/** Für die mittlere Stufe: die tragenden Reihen (Saum, Streifen, Schultern). */
const TORSO_RINGS_MID: readonly Ring[] = [0, 2, 5, 7, 9, 11, 12, 13, 15, 16].map((i) => TORSO_RINGS[i]!);

const torsoTone: ToneFn = (_x, y) => {
  if (y < -0.12) return y < HEM_TOP ? STRIPE : JACKET;
  return y > STRIPE_LOW && y < STRIPE_HIGH ? STRIPE : JACKET;
};
/** Innenlippe des Saums: dunkler Jackenton (Schatten unter der Jacke). */
const torsoToneFull: ToneFn = (x, y, z) => (y > -0.12 && y < -0.02 ? JACKET_DARK : torsoTone(x, y, z));

/** Becken (Hose): Gesäß und Hüfte, unten bis in den Schritt, oben unter der Jacke. */
const PELVIS_RINGS: readonly Ring[] = [
  { y: -0.145, rx: 0, rz: 0, z: -0.012 },
  { y: -0.128, rx: 0.115, rz: 0.092, z: -0.014 },
  { y: -0.075, rx: 0.17, rz: 0.116, z: -0.014, n: 2.3 },
  { y: 0.0, rx: 0.15, rz: 0.098, z: -0.01, n: 2.3 },
  { y: 0.06, rx: 0.12, rz: 0.08, z: -0.005 },
  { y: 0.09, rx: 0, rz: 0 },
];

/**
 * Oberschenkel (weite Hose): am oberen Ende `THIGH_RADIUS` (darauf sitzt die Figur im Lift), zum Knie kaum schlanker; Knie-Radius =
 * oberer Radius des Unterschenkels. Die Hüftkugel selbst ist kleiner (`HIP_CAP_RADIUS`), damit sie seitlich nicht durch die Jacke sticht.
 */
const KNEE_RADIUS = 0.082;
const HIP_CAP_RADIUS = 0.084;
const thighShape = (t: number): number => {
  const base = KNEE_RADIUS + (THIGH_RADIUS - KNEE_RADIUS) * Math.sqrt(t);
  return t > 0.85 ? base + (HIP_CAP_RADIUS - THIGH_RADIUS) * ((t - 0.85) / 0.15) : base;
};

/** Unterschenkel (weite, gerade Hose) bis knapp über den Schuh; unten offen mit Innenlippe, darunter sieht der helle Schaft heraus. */
const PANTS_HEM = -SHIN + 0.125;
function shinRings(cap: number, detail: boolean): Ring[] {
  const rings: Ring[] = [{ y: PANTS_HEM + 0.02, rx: 0, rz: 0, z: 0.004 }];
  if (detail) rings.push({ y: PANTS_HEM + 0.008, rx: 0.068, rz: 0.072, z: 0.004 });
  rings.push({ y: PANTS_HEM, rx: 0.088, rz: 0.093, z: 0.006 }, { y: PANTS_HEM + 0.02, rx: 0.09, rz: 0.094, z: 0.006 });
  rings.push({ y: -0.2, rx: 0.086, rz: 0.088, z: 0.003 });
  if (detail) rings.push({ y: -0.09, rx: 0.083, rz: 0.084 });
  for (let k = 0; k <= cap; k++) {
    const a = (k / cap) * (Math.PI / 2);
    const r = KNEE_RADIUS * Math.cos(a);
    rings.push({ y: KNEE_RADIUS * Math.sin(a), rx: r, rz: r });
  }
  return rings;
}

/** Schaft des Skischuhs am Unterschenkel (vom Knöchel bis unter den Hosenabschluss), leicht nach vorn geneigt. */
const BOOT_CUFF_RINGS: readonly Ring[] = [
  { y: -SHIN - 0.03, rx: 0, rz: 0, z: 0.004 },
  { y: -SHIN - 0.028, rx: 0.062, rz: 0.075, z: 0.004, n: 2.3 },
  { y: -SHIN + 0.06, rx: 0.067, rz: 0.08, z: 0.008, n: 2.3 },
  { y: -SHIN + 0.15, rx: 0.07, rz: 0.081, z: 0.012, n: 2.3 },
  { y: -SHIN + 0.2, rx: 0.07, rz: 0.08, z: 0.014, n: 2.3 },
  { y: -SHIN + 0.205, rx: 0, rz: 0, z: 0.014 },
];

/** Schale des Skischuhs am Ski (Fußteil): runde Kappe vorn, zum Rist und zur Ferse ansteigend; unten die Sohle (dunkel). */
const BOOT_SOLE_Y = SKI_THICKNESS + 0.012;
const BOOT_SHELL_RINGS: readonly Ring[] = [
  { y: BOOT_SOLE_Y, rx: 0, rz: 0, z: 0.012 },
  { y: BOOT_SOLE_Y + 0.001, rx: 0.053, rz: 0.154, z: 0.012, n: 4 },
  { y: BOOT_SOLE_Y + 0.008, rx: 0.055, rz: 0.157, z: 0.012, n: 4 },
  { y: BOOT_SOLE_Y + 0.01, rx: 0.057, rz: 0.158, z: 0.012, n: 4 },
  { y: BOOT_SOLE_Y + 0.052, rx: 0.058, rz: 0.156, z: 0.008, n: 3.6 },
  { y: BOOT_SOLE_Y + 0.085, rx: 0.056, rz: 0.122, z: -0.018, n: 3 },
  { y: BOOT_SOLE_Y + 0.108, rx: 0.052, rz: 0.088, z: -0.032, n: 2.6 },
  { y: BOOT_SOLE_Y + 0.116, rx: 0, rz: 0, z: -0.032 },
];

/** Ärmel: Schulterkugel und Ellbogen; der Querstreifen der Brust läuft im Stand auf gleicher Höhe über den Oberarm. */
const SHOULDER_RADIUS = 0.076;
const ELBOW_RADIUS = 0.066;
const WRIST_RADIUS = 0.058;
/** Streifen am Oberarm (Armraum): Brust-Streifen minus Schulterhöhe `SHOULDER_Y` (0,4). */
const ARM_STRIPE_LOW = STRIPE_LOW - 0.4;
const ARM_STRIPE_HIGH = STRIPE_HIGH - 0.4;

/** Oberarm als Ringfläche: unten Ellbogenkugel, oben Schulterkugel, dazwischen (nah) doppelte Reihen an den Streifenkanten. */
function upperArmRings(cap: number, near: boolean): Ring[] {
  const radius = (y: number): number => ELBOW_RADIUS + (SHOULDER_RADIUS - ELBOW_RADIUS) * Math.sqrt(Math.max(0, (y + UPPER_ARM) / UPPER_ARM));
  const rings: Ring[] = [];
  for (let k = 0; k <= cap; k++) {
    const a = -Math.PI / 2 + (k / cap) * (Math.PI / 2);
    const r = ELBOW_RADIUS * Math.cos(a);
    rings.push({ y: -UPPER_ARM + ELBOW_RADIUS * Math.sin(a), rx: r, rz: r * 0.97 });
  }
  const cuts = near ? [ARM_STRIPE_LOW - 0.0005, ARM_STRIPE_LOW + 0.0005, ARM_STRIPE_HIGH - 0.0005, ARM_STRIPE_HIGH + 0.0005] : [(ARM_STRIPE_LOW + ARM_STRIPE_HIGH) / 2];
  for (const y of cuts) rings.push({ y, rx: radius(y), rz: radius(y) * 0.97 });
  for (let k = 0; k <= cap; k++) {
    const a = (k / cap) * (Math.PI / 2);
    const r = SHOULDER_RADIUS * Math.cos(a);
    rings.push({ y: SHOULDER_RADIUS * Math.sin(a), rx: r, rz: r * 0.97 });
  }
  return rings;
}

/** Feinheit einer Stufe. */
interface Detail {
  near: boolean;
  torsoRadial: number;
  limbRadial: number;
  cap: number;
  limbMid: number;
  headRadial: number;
}

const NEAR: Detail = { near: true, torsoRadial: 14, limbRadial: 10, cap: 2, limbMid: 2, headRadial: 14 };
const MID: Detail = { near: false, torsoRadial: 6, limbRadial: 5, cap: 1, limbMid: 0, headRadial: 6 };

/** Glockenkurve um `c` mit Halbbreite `w` (für Schattierung in Eckpunktfarben). */
const bell = (x: number, c: number, w: number): number => Math.max(0, 1 - ((x - c) / w) ** 2);

/**
 * Hoher, weicher Kragen (Schlauchtuch-Form) am Kopf: unten weit im Rumpf, oben eng am Gesicht, vorn bis knapp unter die Brille
 * (Nase), innen eine Lippe. `lift` hebt die Vorderkante an (Anteil nach cos θ).
 */
const COLLAR_RINGS: readonly Ring[] = [
  { y: -0.06, rx: 0.15, rz: 0.13, z: -0.012 },
  { y: -0.015, rx: 0.135, rz: 0.12, z: 0.0 },
  { y: 0.035, rx: 0.114, rz: 0.11, z: 0.012 },
  { y: 0.078, rx: 0.103, rz: 0.104, z: 0.017 },
  { y: 0.09, rx: 0.097, rz: 0.098, z: 0.018 },
  { y: 0.082, rx: 0.086, rz: 0.088, z: 0.018 },
  { y: 0.05, rx: 0.078, rz: 0.082, z: 0.018 },
];
const COLLAR_RINGS_MID: readonly Ring[] = [0, 2, 4, 6].map((i) => COLLAR_RINGS[i]!);
const COLLAR_FRONT_LIFT = 0.016;

function collarGeometry(rings: readonly Ring[], radial: number): THREE.BufferGeometry {
  return grid(rings.length, radial, true, (i, j, out) => {
    const theta = (j / radial) * Math.PI * 2;
    ringPoint(rings[i]!, theta, 0, out);
    // Obere Reihen: vorn höher (bis unter die Nase), hinten tiefer (dort liegt die Kapuze).
    const top = Math.min(1, Math.max(0, (rings[i]!.y - 0.02) / 0.06));
    out.y += top * COLLAR_FRONT_LIFT * Math.cos(theta);
  });
}

/** Kapuze hinter dem Kragen (am Kopf, damit sie in der Ich-Sicht mit verschwindet): flacher, runder Wulst auf Nacken und Schultern. */
const HOOD_CENTER = new THREE.Vector3(0, -0.012, -0.098);
const HOOD_RADII = new THREE.Vector3(0.118, 0.078, 0.068);

/** Baut eine Stufe der Figur. */
function buildFigure(d: Detail): FigureGeometry {
  const b = new SkinnedBuilder();
  const near = d.near;
  const r = d.limbRadial;

  // --- Becken (Hose), Gesäßfalte etwas dunkler ---
  b.add(loft(near ? PELVIS_RINGS : PELVIS_RINGS.filter((_, i) => i !== 1 && i !== 4), near ? 12 : 6), BONE.pelvis, PANTS, {
    shade: (_x, y, z) => (z < 0 ? 1 - 0.15 * bell(y, -0.1, 0.05) : 1),
  });

  // --- Rumpf (weite Jacke): Saumband und Brust-Streifen dunkel, Seitennähte und Mitte vorn als Eckpunkt-Schattierung ---
  b.add(loft(near ? TORSO_RINGS : TORSO_RINGS_MID, d.torsoRadial), BONE.torso, near ? torsoToneFull : torsoTone, {
    shade: near
      ? (x, y, z) => {
          const a = Math.abs(Math.atan2(x, z));
          const side = Math.abs(a - Math.PI / 2) < 0.2 ? 0.9 : 1;
          const zip = a < 0.05 && y < 0.47 ? 0.82 : 1;
          return side * zip;
        }
      : undefined,
  });

  // --- Kopf: Kragen und Kapuze (am Kopf, damit sie in der Ich-Sicht mit verschwinden), Gesicht, Helm, Brille, Band ---
  b.add(collarGeometry(near ? COLLAR_RINGS : COLLAR_RINGS_MID, near ? 12 : 6), BONE.head, (x, y, z) => (y > 0.03 && Math.hypot(x / 0.09, (z - 0.018) / 0.092) < 1 ? JACKET_DARK : JACKET), {
    shade: near ? (_x, y, z) => (z > 0 ? 1 - 0.1 * bell(y, 0.04, 0.05) : 1) : undefined,
  });
  // Kapuze: runder Wulst hinter dem Kragen.
  b.add(loft(ellipsoidRings(HOOD_CENTER, HOOD_RADII, near ? 4 : 2), near ? 8 : 4), BONE.head, JACKET, {
    shade: near ? (_x, y) => 0.9 + 0.1 * Math.min(1, Math.max(0, (y - HOOD_CENTER.y) / HOOD_RADII.y + 0.5)) : undefined,
  });
  if (near) b.add(loft(ellipsoidRings(v(0, 0.14, 0.035), v(0.072, 0.09, 0.082), 4), 8), BONE.head, SKIN);
  // Helmschale: Kuppel, vorn hoch über der Brille, an Seiten und Hinterkopf tief (Ohren); innen eine Lippe als Kantendicke.
  const helmetRows = near ? 5 : 3;
  const hRx = 0.127;
  const hRy = 0.132;
  const hRz = 0.144;
  const hCy = 0.128;
  const hCz = -0.01;
  const rimPhi = (theta: number): number => 1.1 + 0.85 * ((1 - Math.cos(theta)) / 2) ** 0.8;
  const helmetCols = d.headRadial;
  b.add(
    grid(helmetRows + 2, helmetCols, true, (i, j, out) => {
      // Reihe 0 = innere Lippe, 1 = Rand, zuletzt der Scheitel (Reihen laufen nach oben, Normalen nach außen).
      const k = helmetRows + 1 - i;
      const theta = (j / helmetCols) * Math.PI * 2;
      const u = Math.min(k, helmetRows) / helmetRows;
      const phi = Math.max(1e-3, u) * rimPhi(theta);
      const lip = k > helmetRows ? 0.92 : 1;
      out.set(hRx * lip * Math.sin(phi) * Math.sin(theta), hCy + hRy * Math.cos(phi) + (k > helmetRows ? 0.006 : 0), hCz + hRz * lip * Math.sin(phi) * Math.cos(theta));
    }),
    BONE.head,
    HELMET,
    // Glanzlicht oben als hellere Eckpunkte (das Material bleibt matt).
    { shade: near ? (_x, y) => 1 + 0.6 * Math.max(0, (y - hCy - 0.09) / 0.04) : undefined },
  );
  // Brille: heller Rahmen (Bogen mit Dicke), gewölbtes dunkles Glas mit Verlauf, helles Band um den Helm.
  const gY0 = 0.137;
  const gY1 = 0.192;
  const gRx = 0.129;
  const gRz = 0.13;
  if (near) b.add(arcBand(-1.15, 1.15, [gY0, gY1], gRx, gRz, 0.0, 0.014, 8), BONE.head, GOGGLE_FRAME);
  const lensCols = near ? 8 : 4;
  const lensRows = near ? 2 : 1;
  b.add(
    grid(lensRows + 1, lensCols + 1, false, (i, j, out) => {
      const t = -0.98 + (1.96 * j) / lensCols;
      const h = i / lensRows;
      const y = gY0 + 0.006 + (gY1 - gY0 - 0.012) * h;
      const bulge = 0.0155 + 0.004 * Math.cos(t * 1.4) * Math.sin(Math.PI * h);
      const nx = Math.sin(t) / gRx;
      const nz = Math.cos(t) / gRz;
      const len = Math.hypot(nx, nz);
      out.set(gRx * Math.sin(t) + (bulge * nx) / len, y, gRz * Math.cos(t) + (bulge * nz) / len);
    }),
    BONE.head,
    (_x, y) => {
      const h = (y - gY0) / (gY1 - gY0);
      return new THREE.Color(LENS_BOTTOM).lerp(new THREE.Color(LENS_TOP), Math.min(1, Math.max(0, h))).getHex();
    },
    { shade: (_x, y) => 1 + 0.3 * bell(y, (gY0 + gY1) / 2, 0.01) },
  );
  if (near) b.add(arcBand(1.1, Math.PI * 2 - 1.1, [0.145, 0.185], 0.126, 0.148, -0.009, 0.005, 6), BONE.head, STRAP);

  // --- Arme, Hände, Stöcke ---
  for (const sx of [1, -1]) {
    const L = sx === 1;
    const upper = L ? BONE.upperArmL : BONE.upperArmR;
    const fore = L ? BONE.forearmL : BONE.forearmR;
    const hand = L ? BONE.handL : BONE.handR;
    const thigh = L ? BONE.thighL : BONE.thighR;
    const shin = L ? BONE.shinL : BONE.shinR;
    const ski = L ? BONE.skiL : BONE.skiR;

    // Oberarm (weiter Ärmel) mit dem Querstreifen; Armbeuge vorn etwas dunkler.
    b.add(loft(upperArmRings(d.cap, near), r), upper, (_x, y) => (y > ARM_STRIPE_LOW && y < ARM_STRIPE_HIGH ? STRIPE : JACKET), {
      shade: near ? (_x, y, z) => 1 - 0.1 * bell(y, -UPPER_ARM, 0.07) * Math.max(0, z / ELBOW_RADIUS) : undefined,
    });
    // Unterarm: Ellbogenkugel wie am Oberarm, gerader weiter Ärmel bis zum Handgelenk (unten geschlossen, die Stulpe steckt darin).
    const sleeve = FOREARM - 0.03;
    const foreRings = limbRings(sleeve, ELBOW_RADIUS, WRIST_RADIUS, d.cap, d.limbMid, (t) => WRIST_RADIUS + (ELBOW_RADIUS - WRIST_RADIUS) * t, 0.97);
    b.add(loft(foreRings, r), fore, JACKET, {
      shade: near ? (_x, y, z) => 1 - 0.1 * bell(y, 0, 0.06) * Math.max(0, z / ELBOW_RADIUS) : undefined,
    });
    // Kleiner Handschuh: kurze Stulpe im Ärmel, Faust um den Griff, Daumen über dem Griff.
    const F = FOREARM;
    if (near) {
      const gauntlet: Ring[] = [
        { y: -F - 0.004, rx: 0, rz: 0 },
        { y: -F - 0.002, rx: 0.04, rz: 0.04 },
        { y: -F + 0.01, rx: 0.046, rz: 0.046 },
        { y: -F + 0.04, rx: 0.048, rz: 0.048 },
        { y: -F + 0.045, rx: 0, rz: 0 },
      ];
      b.add(loft(gauntlet, 8), fore, GLOVE);
    }
    b.add(loft(ellipsoidRings(v(0, -0.04, 0.006), v(0.037, 0.05, 0.043), near ? 4 : 2), near ? 8 : 4), hand, GLOVE, {
      shade: near ? (_x, _y, z) => (z < -0.022 ? 1.5 : 1) : undefined,
    });
    if (near) {
      b.add(loft(limbRings(0.036, 0.016, 0.014, 2, 0), 5), hand, GLOVE, {}, place(v(-sx * 0.022, -0.008, 0.028), new THREE.Euler(0.9, 0, -sx * 0.55)));
      // Griff, Schaft, Teller, Spitze.
      b.add(
        lathe(
          [
            [0.0, -0.12],
            [0.017, -0.115],
            [0.02, -0.04],
            [0.021, 0.03],
            [0.021, 0.044],
            [0.0, 0.05],
          ],
          6,
        ),
        hand,
        POLE_GRIP,
      );
      b.add(tube(v(0, -0.115, 0), v(0, -1.03, 0), 0.0095, 0.0072, 6, true), hand, POLE);
      b.add(
        lathe(
          [
            [0.009, -0.952],
            [0.047, -0.946],
            [0.051, -0.94],
            [0.048, -0.935],
            [0.012, -0.928],
          ],
          6,
        ),
        hand,
        BASKET,
      );
      b.add(new THREE.ConeGeometry(0.0085, 0.045, 6), hand, METAL, {}, place(v(0, -1.05, 0), new THREE.Euler(Math.PI, 0, 0)));
    } else {
      b.add(tube(v(0, 0.05, 0), v(0, -1.05, 0), 0.011, 0.008, 4, true), hand, POLE);
    }

    // --- Bein: Oberschenkel, Unterschenkel (weite Hose, Kniekehle dunkler), heller Schuh ---
    const thighRings = limbRings(THIGH, HIP_CAP_RADIUS, KNEE_RADIUS, d.cap, d.limbMid + (near ? 1 : 0), thighShape, 1.02);
    b.add(loft(thighRings, r), thigh, PANTS, {
      shade: near ? (_x, y, z) => 1 - 0.12 * bell(y, -THIGH, 0.08) * Math.max(0, -z / 0.07) : undefined,
    });
    b.add(loft(shinRings(d.cap, near), r), shin, PANTS, {
      shade: near ? (_x, y, z) => (1 - 0.12 * bell(y, 0, 0.07) * Math.max(0, -z / 0.07)) * (y < PANTS_HEM + 0.025 ? 0.85 : 1) : undefined,
    });

    // Schaft des Schuhs, Schale am Ski (Sohle dunkel), Schnallen; Bindung: Platte, Vorderbacken, Fersenautomat.
    b.add(loft(near ? BOOT_CUFF_RINGS : BOOT_CUFF_RINGS.filter((_, i) => i !== 2 && i !== 3), near ? 8 : 4), shin, BOOT_CUFF);
    const sole = SKI_THICKNESS + 0.012;
    b.add(loft(near ? BOOT_SHELL_RINGS : BOOT_SHELL_RINGS.filter((_, i) => i === 0 || i === 3 || i === 5 || i === 7), near ? 10 : 5), ski, (_x, y) => (y < sole + 0.009 ? BOOT_SOLE : BOOT));
    if (near) {
      b.add(box(v(sx * 0.05, -SHIN + 0.03, 0.045), v(0.03, 0.014, 0.05), new THREE.Euler(0, sx * 0.6, 0)), shin, BUCKLE);
      b.add(box(v(0, SKI_THICKNESS + 0.006, 0), v(0.064, 0.012, 0.44)), ski, BINDING_DARK);
      b.add(box(v(0, SKI_THICKNESS + 0.023, 0.205), v(0.07, 0.022, 0.06)), ski, BINDING);
      b.add(box(v(0, SKI_THICKNESS + 0.032, -0.2), v(0.07, 0.04, 0.075)), ski, BINDING);
      b.add(box(v(0, SKI_THICKNESS + 0.05, -0.245), v(0.03, 0.012, 0.05), new THREE.Euler(-0.4, 0, 0)), ski, BINDING_DARK);
    }
    addSki(b, ski, near ? skiStations(5, 4) : skiStations(1, 2), near);
  }
  return b.build();
}

/** Nahe Stufe (höchstens 4.400 Dreiecke wie vor G-F, Grenzen in `rider-render.test.ts`). */
export function buildNearGeometry(): FigureGeometry {
  return buildFigure(NEAR);
}

/** Mittlere Stufe (höchstens 800 Dreiecke): dieselbe Bauanleitung, grobe Teilung, ohne Kleinteile. */
export function buildMidGeometry(): FigureGeometry {
  return buildFigure(MID);
}

/** Dreiecke einer indizierten Geometrie. */
export function triangleCount(geometry: THREE.BufferGeometry): number {
  return (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
}
