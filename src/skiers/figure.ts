// Geometrie der Skifahrer-Figur (Darstellung, ohne Zustand): 2,3 Entwurfseinheiten hoch (× `FIGURE_SCALE` 0,78 = 1,79 m),
// leicht in die Knie gegangen, Ursprung an den Füßen, Blick in +z. W4c: Look wie der Fahrer (`rider/`, runde Formen, Helm,
// Skibrille, Jacke, Hose, Handschuhe, Ski mit Bindung), aber billig: sechseckige Rohre ohne Deckel, Ellipsoide mit sechs
// Segmenten, Kästen ohne verdeckte Flächen (rund 260 Dreiecke stehend statt früher 332; es gibt Hunderte). Nichts wird aus
// `rider/` importiert (Architekturregel R1): der Look ist hier nachgebaut.
//
// Drei Geometrien, weil sie unterschiedlich gefärbt werden: `body` trägt nur die Jacke (weiß = Instanzfarbe nach Können, wird
// je Gast getönt), `head` Helm, Skibrille und Kinn, `ski` alles Übrige in festen Farben (Hose, Stiefel, Handschuhe, Stöcke,
// Ski, Bindung), damit die Instanzfarbe nur die Jacke färbt.
//
// Dazu die sitzende Figur für Fahrende im Sessel: Ursprung am Sitzpunkt der Fahrlinie (`riderPoint`), Gesäß auf
// dem Polster (`SEAT_CUSHION_HEIGHT` über dem Ursprung, in Figur-Einheiten geteilt durch `FIGURE_SCALE`), Oberkörper aufrecht,
// Oberschenkel waagerecht nach vorn, Unterschenkel und Ski hängen vor der Sitzkante; gleiche Teile und Farben wie stehend.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FIGURE_SCALE, SEAT_CUSHION_HEIGHT } from '../core/station-layout';
import { PartBuilder } from '../render/parts-render';

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

const PANTS = 0x2b3445;
const DARK = 0x1a1a1d;
const POLE = 0x30343a;
const SKI_TOP = 0x23262b;
const BINDING = 0xc9ccd1;
const JACKET = 0xffffff;
const SKIN = 0xf1c7a0;
const HELMET = 0xe8eaee;
const LENS = 0xe08a2c;

export interface FigureGeometry {
  readonly body: THREE.BufferGeometry;
  readonly head: THREE.BufferGeometry;
  readonly ski: THREE.BufferGeometry;
}

/** Rohr ohne Deckel (Anschlüsse verdecken Rumpf, Stiefel und Handschuh): 2 × `segments` Dreiecke, Radius `r0` bei `from`, `r1` bei `to`. */
function openTube(builder: PartBuilder, from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, color: number, segments = 6): void {
  const geometry = new THREE.CylinderGeometry(r1, r0, from.distanceTo(to), segments, 1, true);
  const rotation = new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), to.clone().sub(from).normalize());
  geometry.applyMatrix4(new THREE.Matrix4().compose(from.clone().add(to).multiplyScalar(0.5), rotation, v(1, 1, 1)));
  builder.add(geometry, color);
}

/** Ein Ski mit Spitze und Bindung (3 × 10 Dreiecke), Mitte des Skis bei (`x`, `y`, `z`), Länge samt Spitze rund 1,95 Einheiten. */
function addSki(builder: PartBuilder, x: number, y: number, z: number): void {
  builder.add(placedBox(v(x, y, z), v(0.1, 0.06, 1.65), SKI_TOP, [FACE.bottom]), SKI_TOP);
  builder.add(placedBox(v(x, y + 0.085, z + 0.97), v(0.1, 0.05, 0.36), SKI_TOP, [FACE.bottom], -0.46), SKI_TOP);
  builder.add(placedBox(v(x, y + 0.06, z - 0.02), v(0.13, 0.06, 0.2), BINDING, [FACE.bottom]), BINDING);
}

/** Helm, Skibrille und Kinn um den Oberkörper-Mittelpunkt (`torsoY`, `torsoZ`); höchster Punkt `torsoY` + 0,92 wie früher die Mütze. */
function addHead(head: PartBuilder, torsoY: number, torsoZ: number): void {
  head.ellipsoid(v(0, torsoY + 0.68, torsoZ + 0.08), v(0.225, 0.24, 0.25), HELMET, 0, 6);
  head.box(v(0, torsoY + 0.62, torsoZ + 0.3), v(0.3, 0.1, 0.1), 0, LENS);
  head.box(v(0, torsoY + 0.47, torsoZ + 0.21), v(0.2, 0.14, 0.14), 0, SKIN);
}

export function buildFigureGeometry(): FigureGeometry {
  const body = new PartBuilder();
  const gear = new PartBuilder();
  for (const side of [-1, 1]) {
    openTube(gear, v(side * 0.17, 0.12, 0.1), v(side * 0.17, 0.95, 0.2), 0.11, 0.14, PANTS);
    gear.box(v(side * 0.17, 0.12, 0.14), v(0.2, 0.22, 0.42), 0, DARK);
    openTube(body, v(side * 0.33, 1.62, 0.12), v(side * 0.3, 1.2, 0.55), 0.1, 0.085, JACKET);
    gear.box(v(side * 0.3, 1.14, 0.6), v(0.14, 0.14, 0.16), 0, DARK);
    openTube(gear, v(side * 0.3, 1.14, 0.6), v(side * 0.46, 0.05, -0.1), 0.025, 0.02, POLE, 4);
    // Länge samt Spitze rund 1,95 Einheiten = 1,5 m gezeichnet (real 1,5 bis 1,7 m): Maß unverändert.
    addSki(gear, side * 0.17, 0.04, 0.1);
  }
  body.ellipsoid(v(0, 1.35, 0.17), v(0.36, 0.52, 0.27), JACKET, 0, 6);
  const head = new PartBuilder();
  addHead(head, 1.35, 0.17);
  return { body: body.build(), head: head.build(), ski: gear.build() };
}

/** Höhe des Polsters über dem Ursprung der sitzenden Figur, in Figur-Einheiten. */
export const SEATED_HIP_HEIGHT = SEAT_CUSHION_HEIGHT / FIGURE_SCALE;
/** Mütze über der Hüfte der sitzenden Figur, in Figur-Einheiten. */
const SEATED_HEAD_ABOVE_HIP = 1.48;
/** Höchster Punkt (Mütze) der sitzenden Figur über ihrem Ursprung, in Figur-Einheiten (für Tests: Platz unter Haube und Seil). */
export const SEATED_TOP = SEATED_HIP_HEIGHT + SEATED_HEAD_ABOVE_HIP;

/**
 * Sitzende Figur (Fahrende im Sessel), gleiche Teilung wie `buildFigureGeometry`. Ursprung = Sitzpunkt der Fahrlinie, Blick in
 * +z (Fahrtrichtung). Rund 2,2 Einheiten (1,7 m bei `FIGURE_SCALE` 0,78) vom Sitzpunkt bis zur Mütze, Rücken an der Lehne, Knie an der
 * Sitzkante; das Gesäß sitzt auf dem Polster (`SEATED_HIP_HEIGHT`).
 */
export function buildSeatedFigureGeometry(): FigureGeometry {
  const hip = SEATED_HIP_HEIGHT;
  const thighY = hip + 0.12;
  const torsoY = hip + 0.56;
  const body = new PartBuilder();
  const gear = new PartBuilder();
  for (const side of [-1, 1]) {
    // Oberschenkel waagerecht nach vorn, Unterschenkel hängt vor der Sitzkante, Stiefel.
    openTube(gear, v(side * 0.17, thighY, -0.14), v(side * 0.17, thighY + 0.02, 0.36), 0.14, 0.12, PANTS);
    openTube(gear, v(side * 0.17, thighY - 0.01, 0.38), v(side * 0.17, -0.1, 0.44), 0.11, 0.1, PANTS);
    gear.box(v(side * 0.17, -0.12, 0.5), v(0.2, 0.22, 0.42), 0, DARK);
    // Arme nach vorn, Hände auf den Oberschenkeln, Stöcke hängen schräg nach vorn hinunter.
    openTube(body, v(side * 0.33, torsoY + 0.27, -0.02), v(side * 0.3, thighY + 0.24, 0.3), 0.1, 0.085, JACKET);
    gear.box(v(side * 0.3, thighY + 0.2, 0.34), v(0.14, 0.14, 0.16), 0, DARK);
    openTube(gear, v(side * 0.3, thighY + 0.2, 0.34), v(side * 0.42, -0.35, 0.6), 0.025, 0.02, POLE, 4);
    addSki(gear, side * 0.17, -0.26, 0.55);
  }
  body.ellipsoid(v(0, torsoY, -0.06), v(0.36, 0.5, 0.27), JACKET, 0, 6);
  const head = new PartBuilder();
  addHead(head, torsoY, -0.06);
  return { body: body.build(), head: head.build(), ski: gear.build() };
}

// ---- Einfache Figuren (W1L-e): Zwischenstufe zwischen voller Figur und Punkt ----
// Gleiche Teilung (Körper mit Instanzfarbe, Kopf, Ski) und gleiche Maße wie die vollen Figuren, aber nur Kästen und ein
// Oktaeder als Kopf; Flächen, die nie jemand sieht (Unterseiten, verdeckte Deckel), fehlen. Rund 40 Dreiecke statt 150.

/** Flächen von `BoxGeometry` in ihrer Reihenfolge: +x, −x, +y, −y, +z, −z. */
const FACE = { right: 0, left: 1, top: 2, bottom: 3, front: 4, back: 5 } as const;
type Face = (typeof FACE)[keyof typeof FACE];

/** Nicht indizierte, gefärbte Box ohne die Flächen `skip` (je 2 Dreiecke). */
function openBox(center: THREE.Vector3, size: THREE.Vector3, color: number, skip: readonly Face[]): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(size.x, size.y, size.z).toNonIndexed();
  box.translate(center.x, center.y, center.z);
  const out = new THREE.BufferGeometry();
  const keep: number[] = [];
  for (let face = 0; face < 6; face++) if (!skip.includes(face as Face)) keep.push(face);
  for (const name of ['position', 'normal', 'uv'] as const) {
    const source = box.getAttribute(name);
    const array = new Float32Array(keep.length * 6 * source.itemSize);
    keep.forEach((face, slot) => {
      for (let vertex = 0; vertex < 6; vertex++) {
        for (let c = 0; c < source.itemSize; c++) array[(slot * 6 + vertex) * source.itemSize + c] = source.getComponent(face * 6 + vertex, c);
      }
    });
    out.setAttribute(name, new THREE.BufferAttribute(array, source.itemSize));
  }
  const tint = new THREE.Color(color);
  const colors = new Float32Array(keep.length * 6 * 3);
  for (let i = 0; i < keep.length * 6; i++) {
    colors[i * 3] = tint.r;
    colors[i * 3 + 1] = tint.g;
    colors[i * 3 + 2] = tint.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  box.dispose();
  return out;
}

/** Gefärbte, nicht indizierte Box wie `openBox`, um ihre Mitte um die Querachse gekippt (`pitch`, negativ = +z nach oben). */
function placedBox(center: THREE.Vector3, size: THREE.Vector3, color: number, skip: readonly Face[], pitch = 0): THREE.BufferGeometry {
  const box = openBox(v(0, 0, 0), size, color, skip);
  box.rotateX(pitch);
  box.translate(center.x, center.y, center.z);
  return box;
}

/** Kopf als Oktaeder (8 Dreiecke) mit Radius `radius` um `center`, gefärbt. */
function octahedron(center: THREE.Vector3, radius: number, color: number): THREE.BufferGeometry {
  const geometry = new THREE.OctahedronGeometry(radius, 0);
  geometry.translate(center.x, center.y, center.z);
  const count = geometry.getAttribute('position').count;
  const tint = new THREE.Color(color);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = tint.r;
    colors[i * 3 + 1] = tint.g;
    colors[i * 3 + 2] = tint.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('Figuren-Geometrie konnte nicht erzeugt werden');
  return merged;
}

/** Ski der einfachen Figuren: ein flacher Kasten statt zweier Ski mit Spitze; Länge samt Spitze 1,95 Einheiten wie die vollen Ski. */
function simpleSki(y: number, z: number, extra: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeParts([openBox(v(0, y, z + 0.15), v(0.44, 0.06, 1.95), SKI_TOP, [FACE.bottom]), ...extra]);
}

/** Einfache stehende Figur (36 Dreiecke): Hosen- und Jackenkasten, Oktaeder als Kopf, ein Skikasten. */
export function buildSimpleFigureGeometry(): FigureGeometry {
  // Nur die Jacke trägt die Instanzfarbe; die Hose liegt in der Ski-Geometrie (feste Farbe, wie bei der vollen Figur).
  const body = mergeParts([openBox(v(0, 1.35, 0.17), v(0.72, 1.0, 0.5), JACKET, [FACE.bottom])]);
  const head = mergeParts([octahedron(v(0, 2.02, 0.25), 0.26, HELMET)]);
  return { body, head, ski: simpleSki(0.04, 0.1, [openBox(v(0, 0.475, 0.14), v(0.56, 0.85, 0.34), PANTS, [FACE.top, FACE.bottom])]) };
}

/** Einfache sitzende Figur (46 Dreiecke): gleiche Maße wie `buildSeatedFigureGeometry`, passt in denselben Sessel. */
export function buildSimpleSeatedFigureGeometry(): FigureGeometry {
  const hip = SEATED_HIP_HEIGHT;
  const thighY = hip + 0.12;
  const torsoY = hip + 0.56;
  const body = mergeParts([openBox(v(0, torsoY, -0.06), v(0.72, 1.0, 0.5), JACKET, [FACE.bottom])]);
  const head = mergeParts([octahedron(v(0, torsoY + 0.66, 0.02), 0.26, HELMET)]);
  const legs = [
    // Oberschenkel waagerecht, Unterschenkel hängen vor der Sitzkante.
    openBox(v(0, thighY + 0.01, 0.11), v(0.56, 0.28, 0.5), PANTS, [FACE.bottom]),
    openBox(v(0, (thighY - 0.12 - 0.22) / 2, 0.42), v(0.56, thighY - 0.12 + 0.22, 0.26), PANTS, [FACE.top, FACE.bottom]),
  ];
  return { body, head, ski: simpleSki(-0.26, 0.55, legs) };
}
