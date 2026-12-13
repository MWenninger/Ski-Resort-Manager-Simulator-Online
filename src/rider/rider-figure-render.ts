// Geometrie der Fahrerfigur (Zeichendatei, W4a, Mangel D1): runde, prozedurale Figur aus Drehkörpern, Kapseln und Zylindern, ohne
// Bild-Assets. Jede Stufe ist EINE Geometrie mit starren Knochengewichten (jeder Eckpunkt hängt mit Gewicht 1 an genau einem Knochen),
// gezeichnet als `SkinnedMesh`: ein Zeichenaufruf je Stufe, je Bild bewegen sich nur die Knochen. Teile im Raum ihres Knochens
// (Entwurfsmaß, Blick +z, lokal +x links). Farben als Eckpunktfarben; die Jacke (zwei Töne) wird beim Umfärben neu geschrieben.
// Nah rund 4.400 Dreiecke, mittel rund 700 (Grenzen in `rider-render.test.ts`).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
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
const PANTS = 0x2c333d;
const PANTS_DARK = 0x222830;
const BOOT = 0x262a31;
const BOOT_TRIM = 0x8f98a3;
const GLOVE = 0x1e2126;
const POLE = 0xb9c0c9;
const SKIN = 0xe9bf98;
const BUFF = 0x353a42;
const HELMET = 0x30353d;
const ACCENT = 0x3fb6c4;
const GOGGLE_FRAME = 0x17191d;
const LENS = 0xe0892b;
const SKI_TOP = 0x23272e;
const SKI_SIDE = 0xc9ced6;
const SKI_BASE = 0x121417;
const BINDING = 0x9aa3ad;
const BINDING_DARK = 0x2a2d33;

/** Platzhalter der Jackentöne in `add` (werden von `paintJacket` gesetzt). */
export const JACKET = -1;
export const JACKET_DARK = -2;
type Tone = number | ((x: number, y: number, z: number) => number);

/** Dunkler Jackenton: Hauptfarbe × 0,62 (Bündchen, Kragen, Schulterpasse). */
const DARK_FACTOR = 0.62;

/** Sammelt Teile mit Knochen und Farbe zu einer indizierten Geometrie. */
class SkinnedBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly bones: number[] = [];
  private readonly tones: number[] = [];
  private readonly indices: number[] = [];
  private readonly color = new THREE.Color();

  /** Fügt `geometry` (wird freigegeben) mit der Lage `matrix` im Raum des Knochens `bone` hinzu. */
  add(geometry: THREE.BufferGeometry, bone: number, tone: Tone, matrix?: THREE.Matrix4): void {
    if (matrix) geometry.applyMatrix4(matrix);
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    const pos = geometry.getAttribute('position');
    const nor = geometry.getAttribute('normal');
    const base = this.positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      this.positions.push(x, y, z);
      this.normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      const value = typeof tone === 'function' ? tone(x, y, z) : tone;
      if (value < 0) {
        this.colors.push(1, 1, 1);
        this.tones.push(value === JACKET ? 1 : 2);
      } else {
        this.color.setHex(value);
        this.colors.push(this.color.r, this.color.g, this.color.b);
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

  build(): { geometry: THREE.BufferGeometry; tones: Uint8Array } {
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
    return { geometry, tones: Uint8Array.from(this.tones) };
  }
}

/** Schreibt die Jackenfarbe `hex` (und ihren dunklen Ton) in die Eckpunktfarben einer Stufe. */
export function paintJacket(geometry: THREE.BufferGeometry, tones: Uint8Array, hex: number): void {
  const main = new THREE.Color(hex);
  const dark = main.clone().multiplyScalar(DARK_FACTOR);
  const colors = geometry.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < tones.length; i++) {
    const tone = tones[i];
    if (tone === 1) colors.setXYZ(i, main.r, main.g, main.b);
    else if (tone === 2) colors.setXYZ(i, dark.r, dark.g, dark.b);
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
 * Gliedmaße als geschlossener Drehkörper um −y: oben eine Halbkugel mit Radius `r0` um den Ursprung, unten eine mit `r1` um
 * (0, −length, 0), dazwischen ein Kegelstumpf (runde Gelenke ohne eigene Kugeln).
 */
function limb(length: number, r0: number, r1: number, radial: number, cap: number): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [];
  for (let i = 0; i <= cap; i++) {
    const a = -Math.PI / 2 + (i / cap) * (Math.PI / 2);
    points.push(new THREE.Vector2(Math.max(1e-4, r1 * Math.cos(a)), -length + r1 * Math.sin(a)));
  }
  for (let i = 0; i <= cap; i++) {
    const a = (i / cap) * (Math.PI / 2);
    points.push(new THREE.Vector2(Math.max(1e-4, r0 * Math.cos(a)), r0 * Math.sin(a)));
  }
  return new THREE.LatheGeometry(points, radial);
}

/** Drehkörper aus Profil (Radius, Höhe), unten nach oben. */
function lathe(profile: readonly (readonly [number, number])[], radial: number): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(Math.max(1e-4, r), y)),
    radial,
  );
}

/** Rohr zwischen zwei Punkten (Zylinder, wahlweise kegelig). */
function tube(from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, radial: number, open = false): THREE.BufferGeometry {
  const length = from.distanceTo(to);
  const geometry = new THREE.CylinderGeometry(r1, r0, length, radial, 1, open);
  const rotation = new THREE.Quaternion().setFromUnitVectors(UP, to.clone().sub(from).normalize());
  geometry.applyMatrix4(new THREE.Matrix4().compose(from.clone().add(to).multiplyScalar(0.5), rotation, new THREE.Vector3(1, 1, 1)));
  return geometry;
}

/** Zylinderausschnitt (Schale) um die y-Achse, Winkel ab +z (`start`, Länge `arc`), Höhe `height`, Mitte bei `center`. */
function band(center: THREE.Vector3, radius: number, height: number, start: number, arc: number, radial: number, scaleZ = 1): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(radius, radius, height, radial, 1, true, start, arc);
  geometry.applyMatrix4(place(center, null, v(1, 1, scaleZ)));
  return geometry;
}

function ellipsoid(center: THREE.Vector3, radii: THREE.Vector3, w: number, h: number): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, w, h);
  geometry.applyMatrix4(place(center, null, radii));
  return geometry;
}

function rbox(center: THREE.Vector3, size: THREE.Vector3, radius: number, segments: number, pitch = 0): THREE.BufferGeometry {
  const r = Math.min(radius, size.x / 2 - 1e-3, size.y / 2 - 1e-3, size.z / 2 - 1e-3);
  const geometry = new RoundedBoxGeometry(size.x, size.y, size.z, segments, Math.max(0.005, r));
  geometry.applyMatrix4(place(center, new THREE.Euler(pitch, 0, 0)));
  return geometry;
}

function box(center: THREE.Vector3, size: THREE.Vector3, pitch = 0): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(size.x, size.y, size.z);
  geometry.applyMatrix4(place(center, new THREE.Euler(pitch, 0, 0)));
  return geometry;
}

/**
 * Ski als Band entlang z: Lauffläche nach `skiBaseHeight` (Schaufel und Ende aufgebogen), Breite nach `skiHalfWidth` (tailliert,
 * an Spitze und Ende gerundet), Dicke unter der Bindung `SKI_THICKNESS`, zu den Enden dünner. Vier Flächen mit eigenen Eckpunkten
 * (scharfe Kanten), Oberseite, Wangen und Lauffläche in eigenen Farben; Endkappen vorn und hinten.
 */
function addSki(builder: SkinnedBuilder, bone: number, stations: readonly number[]): void {
  const rows = stations.map((z) => {
    let w = skiHalfWidth(z);
    // Gerundete Spitze und gerundetes Ende.
    if (z > SKI_TIP - 0.06) w *= 0.45 + 0.55 * Math.sqrt(Math.max(0, (SKI_TIP - z) / 0.06));
    if (z < SKI_TAIL + 0.03) w *= 0.7 + 0.3 * Math.sqrt(Math.max(0, (z - SKI_TAIL) / 0.03));
    const yb = skiBaseHeight(z);
    const fromBinding = Math.min(1, Math.abs(z) / (z > 0 ? SKI_TIP : -SKI_TAIL));
    const t = SKI_THICKNESS * (1 - 0.6 * fromBinding * fromBinding);
    return { z, w, yb, yt: yb + t };
  });
  const strip = (pick: (r: (typeof rows)[number]) => [THREE.Vector3, THREE.Vector3], tone: Tone): void => {
    const positions: number[] = [];
    const index: number[] = [];
    rows.forEach((row, i) => {
      const [a, b] = pick(row);
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
      if (i > 0) {
        const p = (i - 1) * 2;
        index.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    builder.add(geometry, bone, tone);
  };
  // Oberseite (Normale +y): Schaufel-Drittel in der Akzentfarbe.
  strip((r) => [v(-r.w, r.yt, r.z), v(r.w, r.yt, r.z)], (_x, _y, z) => (z > 0.42 && z < SKI_TIP - 0.02 ? ACCENT : SKI_TOP));
  strip((r) => [v(r.w, r.yb, r.z), v(-r.w, r.yb, r.z)], SKI_BASE);
  strip((r) => [v(r.w, r.yt, r.z), v(r.w, r.yb, r.z)], SKI_SIDE);
  strip((r) => [v(-r.w, r.yb, r.z), v(-r.w, r.yt, r.z)], SKI_SIDE);
  // Endkappen.
  const cap = (r: (typeof rows)[number], front: boolean): void => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-r.w, r.yb, r.z, r.w, r.yb, r.z, r.w, r.yt, r.z, -r.w, r.yt, r.z], 3));
    geometry.setIndex(front ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
    geometry.computeVertexNormals();
    builder.add(geometry, bone, SKI_SIDE);
  };
  cap(rows[0]!, false);
  cap(rows[rows.length - 1]!, true);
}

/** Stützstellen des nahen Skis: dicht an den Aufbiegungen, locker in der Mitte. */
function skiStations(midCount: number, tipCount: number): number[] {
  const z: number[] = [SKI_TAIL, (SKI_TAIL + SKI_TAIL_FLAT) / 2];
  for (let i = 0; i <= midCount; i++) z.push(SKI_TAIL_FLAT + ((SKI_TIP_FLAT - SKI_TAIL_FLAT) * i) / midCount);
  for (let i = 1; i <= tipCount; i++) z.push(SKI_TIP_FLAT + ((SKI_TIP - SKI_TIP_FLAT) * i) / tipCount);
  return z;
}

/** Profil des Rumpfs (Radius, Höhe ab Taille), elliptisch gestaucht (z × 0,66). */
const TORSO_PROFILE: readonly (readonly [number, number])[] = [
  [0.0, -0.07],
  [0.15, -0.065],
  [0.16, -0.02],
  [0.162, 0.08],
  [0.175, 0.2],
  [0.18, 0.29],
  [0.17, 0.37],
  [0.14, 0.43],
  [0.1, 0.48],
  [0.07, 0.515],
  [0.0, 0.525],
];
const TORSO_DEPTH = 0.7;

/** Jacke: Saum unten und Schulterpasse im dunklen Ton. */
const torsoTone = (_x: number, y: number): number => (y < -0.04 || y > 0.37 ? JACKET_DARK : JACKET);

/** Nahe Stufe (~4.400 Dreiecke). */
export function buildNearGeometry(): { geometry: THREE.BufferGeometry; tones: Uint8Array } {
  const b = new SkinnedBuilder();

  // Becken (Hose), elliptisch.
  b.add(
    lathe(
      [
        [0.0, -0.12],
        [0.12, -0.115],
        [0.17, -0.07],
        [0.18, -0.01],
        [0.165, 0.05],
        [0.0, 0.07],
      ],
      14,
    ),
    BONE.pelvis,
    PANTS,
    place(v(0, 0, -0.005), null, v(1, 1, 0.74)),
  );

  // Rumpf (Jacke) mit Kragen.
  b.add(lathe(TORSO_PROFILE, 16), BONE.torso, torsoTone, place(v(0, 0, 0.0), null, v(1, 1, TORSO_DEPTH)));
  b.add(tube(v(0, 0.46, 0.01), v(0, 0.55, 0.015), 0.085, 0.075, 14, true), BONE.torso, JACKET_DARK);

  // Kopf: Schlauchtuch, Gesicht, Helm (Drehkörper), Brillenrahmen, Glas, Band.
  b.add(tube(v(0, -0.02, 0.0), v(0, 0.09, 0.01), 0.068, 0.064, 12), BONE.head, BUFF);
  b.add(ellipsoid(v(0, 0.14, 0.03), v(0.083, 0.1, 0.092), 12, 8), BONE.head, SKIN);
  b.add(
    lathe(
      [
        [0.122, 0.0],
        [0.13, 0.03],
        [0.128, 0.065],
        [0.112, 0.1],
        [0.08, 0.128],
        [0.04, 0.142],
        [0.0, 0.146],
      ],
      16,
    ),
    BONE.head,
    HELMET,
    place(v(0, 0.125, -0.008), null, v(1, 1, 1.12)),
  );
  b.add(band(v(0, 0.165, 0.0), 0.131, 0.058, -1.05, 2.1, 12, 1.1), BONE.head, GOGGLE_FRAME);
  b.add(band(v(0, 0.166, 0.0), 0.135, 0.042, -0.85, 1.7, 10, 1.1), BONE.head, LENS);
  b.add(band(v(0, 0.165, 0.0), 0.1335, 0.03, 1.05, 2 * Math.PI - 2.1, 14, 1.12), BONE.head, ACCENT);

  for (const side of ['L', 'R'] as const) {
    const upper = side === 'L' ? BONE.upperArmL : BONE.upperArmR;
    const fore = side === 'L' ? BONE.forearmL : BONE.forearmR;
    const hand = side === 'L' ? BONE.handL : BONE.handR;
    const thigh = side === 'L' ? BONE.thighL : BONE.thighR;
    const shin = side === 'L' ? BONE.shinL : BONE.shinR;
    const ski = side === 'L' ? BONE.skiL : BONE.skiR;
    const sx = side === 'L' ? 1 : -1;

    // Arm: Oberarm, Unterarm (Jacke), Bündchen.
    b.add(limb(UPPER_ARM, 0.064, 0.054, 10, 3), upper, JACKET);
    b.add(limb(FOREARM, 0.053, 0.046, 10, 3), fore, JACKET);
    b.add(tube(v(0, -FOREARM + 0.07, 0), v(0, -FOREARM + 0.01, 0), 0.052, 0.05, 10, true), fore, JACKET_DARK);

    // Hand mit Stock: Handschuh, Daumen, Griff, Schaft, Teller, Spitze.
    b.add(ellipsoid(v(0, -0.045, 0.008), v(0.042, 0.062, 0.05), 10, 6), hand, GLOVE);
    b.add(limb(0.035, 0.016, 0.014, 6, 2), hand, GLOVE, place(v(-sx * 0.03, -0.03, 0.03), new THREE.Euler(0.6, 0, sx * 0.4)));
    b.add(lathe([[0.0, -0.1], [0.018, -0.098], [0.02, -0.02], [0.022, 0.03], [0.016, 0.05], [0.0, 0.052]], 8), hand, GLOVE, place(v(0, -0.03, 0)));
    b.add(tube(v(0, -0.12, 0), v(0, -1.04, 0), 0.0095, 0.0075, 6, true), hand, POLE);
    b.add(new THREE.CylinderGeometry(0.045, 0.045, 0.008, 10), hand, GLOVE, place(v(0, -0.94, 0)));
    b.add(new THREE.ConeGeometry(0.008, 0.04, 6), hand, BINDING_DARK, place(v(0, -1.06, 0), new THREE.Euler(Math.PI, 0, 0)));

    // Bein: Oberschenkel, Unterschenkel (Hose), Schaft des Schuhs am Unterschenkel.
    b.add(limb(THIGH, THIGH_RADIUS, 0.072, 12, 3), thigh, PANTS);
    b.add(limb(SHIN, 0.068, 0.054, 12, 3), shin, PANTS);
    b.add(tube(v(0, -SHIN - 0.02, 0.0), v(0, -SHIN + 0.17, 0.005), 0.068, 0.071, 12), shin, BOOT);
    b.add(tube(v(0, -SHIN + 0.15, 0.005), v(0, -SHIN + 0.185, 0.006), 0.073, 0.073, 12, true), shin, PANTS_DARK);
    b.add(box(v(sx * 0.0, -SHIN + 0.08, 0.072), v(0.05, 0.014, 0.012)), shin, BOOT_TRIM);
    b.add(box(v(sx * 0.0, -SHIN + 0.13, 0.073), v(0.05, 0.014, 0.012)), shin, BOOT_TRIM);

    // Ski mit Bindung und Schuhschale.
    addSki(b, ski, skiStations(10, 6));
    b.add(box(v(0, SKI_THICKNESS + 0.006, 0.0), v(0.066, 0.012, 0.42)), ski, BINDING_DARK);
    b.add(rbox(v(0, SKI_THICKNESS + 0.03, 0.2), v(0.07, 0.04, 0.07), 0.015, 1), ski, BINDING);
    b.add(rbox(v(0, SKI_THICKNESS + 0.035, -0.19), v(0.076, 0.05, 0.08), 0.018, 1), ski, BINDING);
    b.add(rbox(v(0, 0.1, 0.02), v(0.112, 0.12, 0.31), 0.04, 2), ski, BOOT);
    b.add(box(v(sx * 0.057, 0.12, 0.06), v(0.006, 0.014, 0.05)), ski, BOOT_TRIM);
  }
  return b.build();
}

/** Mittlere Stufe (~700 Dreiecke): dieselben Knochen, grobe Formen. */
export function buildMidGeometry(): { geometry: THREE.BufferGeometry; tones: Uint8Array } {
  const b = new SkinnedBuilder();
  b.add(ellipsoid(v(0, -0.02, 0), v(0.18, 0.11, 0.13), 8, 5), BONE.pelvis, PANTS);
  b.add(lathe(TORSO_PROFILE.filter((_, i) => i % 2 === 0 || i === TORSO_PROFILE.length - 1), 10), BONE.torso, torsoTone, place(v(0, 0, 0), null, v(1, 1, TORSO_DEPTH)));
  b.add(ellipsoid(v(0, 0.13, 0.02), v(0.085, 0.1, 0.095), 8, 5), BONE.head, SKIN);
  b.add(ellipsoid(v(0, 0.17, -0.005), v(0.13, 0.12, 0.145), 10, 5), BONE.head, HELMET);
  b.add(band(v(0, 0.165, 0), 0.136, 0.05, -0.95, 1.9, 5, 1.1), BONE.head, LENS);
  for (const side of ['L', 'R'] as const) {
    const L = side === 'L';
    b.add(limb(UPPER_ARM, 0.062, 0.052, 6, 1), L ? BONE.upperArmL : BONE.upperArmR, JACKET);
    b.add(limb(FOREARM, 0.052, 0.045, 6, 1), L ? BONE.forearmL : BONE.forearmR, JACKET);
    const hand = L ? BONE.handL : BONE.handR;
    b.add(box(v(0, -0.045, 0.005), v(0.08, 0.1, 0.09)), hand, GLOVE);
    b.add(tube(v(0, -0.02, 0), v(0, -1.05, 0), 0.01, 0.009, 4, true), hand, POLE);
    b.add(limb(THIGH, THIGH_RADIUS, 0.072, 8, 1), L ? BONE.thighL : BONE.thighR, PANTS);
    b.add(limb(SHIN, 0.068, 0.056, 8, 1), L ? BONE.shinL : BONE.shinR, PANTS);
    const ski = L ? BONE.skiL : BONE.skiR;
    addSki(b, ski, skiStations(3, 3));
    b.add(box(v(0, 0.1, 0.02), v(0.11, 0.13, 0.31)), ski, BOOT);
  }
  return b.build();
}

/** Dreiecke einer indizierten Geometrie. */
export function triangleCount(geometry: THREE.BufferGeometry): number {
  return (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
}
