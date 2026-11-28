// Geometrie der Skifahrer-Figur (Darstellung, ohne Zustand): ~2 m groß, leicht in die Knie gegangen, Ursprung an den Füßen,
// Blick in +z. Etwas runder als früher, aber bewusst einfach (rund 150 Dreiecke je Figur, es gibt Tausende): Körper mit
// Jacke und Mütze in der Farbe nach Können (weiß = Instanzfarbe), Hose, Stiefel, Handschuhe und Stöcke dunkel; Kopf mit
// Gesicht (ohne Skibrille); zwei Ski mit aufgebogener Spitze. Drei Geometrien, weil Körper (Instanzfarbe), Kopf und Ski
// unterschiedlich gefärbt werden.
//
// Dazu die sitzende Figur für Fahrende im Sessel: Ursprung am Sitzpunkt der Fahrlinie (`riderPoint`), Gesäß auf
// dem Polster (`SEAT_CUSHION_HEIGHT` über dem Ursprung, in Figur-Einheiten geteilt durch `FIGURE_SCALE`), Oberkörper aufrecht,
// Oberschenkel waagerecht nach vorn, Unterschenkel und Ski hängen vor der Sitzkante; gleiche Teile und Farben wie stehend.
import * as THREE from 'three';
import { FIGURE_SCALE, SEAT_CUSHION_HEIGHT } from '../core/station-layout';
import { PartBuilder } from '../render/parts-render';

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

const PANTS = 0x6a707a;
const DARK = 0x1a1a1d;
const POLE = 0x30343a;
const JACKET = 0xffffff;
const SKIN = 0xf1c7a0;

export interface FigureGeometry {
  readonly body: THREE.BufferGeometry;
  readonly head: THREE.BufferGeometry;
  readonly ski: THREE.BufferGeometry;
}

export function buildFigureGeometry(): FigureGeometry {
  const body = new PartBuilder();
  for (const side of [-1, 1]) {
    body.tube(v(side * 0.17, 0.12, 0.1), v(side * 0.17, 0.95, 0.2), 0.11, 0.14, PANTS, 6);
    body.box(v(side * 0.17, 0.12, 0.14), v(0.2, 0.22, 0.42), 0, DARK);
    body.tube(v(side * 0.37, 1.62, 0.12), v(side * 0.3, 1.2, 0.55), 0.1, 0.085, JACKET, 6);
    body.box(v(side * 0.3, 1.14, 0.6), v(0.14, 0.14, 0.16), 0, DARK);
    body.tube(v(side * 0.3, 1.14, 0.6), v(side * 0.46, 0.05, -0.1), 0.025, 0.02, POLE, 4);
  }
  body.ellipsoid(v(0, 1.35, 0.17), v(0.36, 0.52, 0.27), JACKET, 0, 6);
  body.ellipsoid(v(0, 2.07, 0.24), v(0.26, 0.2, 0.27), JACKET, 0, 6);
  const head = new PartBuilder();
  head.ellipsoid(v(0, 1.92, 0.27), v(0.2, 0.2, 0.2), SKIN, 0, 6);
  const ski = new PartBuilder();
  for (const side of [-1, 1]) {
    ski.box(v(side * 0.17, 0.04, 0.1), v(0.1, 0.06, 1.65), 0, POLE);
    ski.beam(v(side * 0.17, 0.05, 0.92), v(side * 0.17, 0.2, 1.22), 0.07, POLE);
  }
  return { body: body.build(), head: head.build(), ski: ski.build() };
}

/** Höhe des Polsters über dem Ursprung der sitzenden Figur, in Figur-Einheiten. */
export const SEATED_HIP_HEIGHT = SEAT_CUSHION_HEIGHT / FIGURE_SCALE;
/** Mütze über der Hüfte der sitzenden Figur, in Figur-Einheiten. */
const SEATED_HEAD_ABOVE_HIP = 1.48;
/** Höchster Punkt (Mütze) der sitzenden Figur über ihrem Ursprung, in Figur-Einheiten (für Tests: Platz unter Haube und Seil). */
export const SEATED_TOP = SEATED_HIP_HEIGHT + SEATED_HEAD_ABOVE_HIP;

/**
 * Sitzende Figur (Fahrende im Sessel), gleiche Teilung wie `buildFigureGeometry`. Ursprung = Sitzpunkt der Fahrlinie, Blick in
 * +z (Fahrtrichtung). Rund 4,25 m vom Sitzpunkt bis zur Mütze (Maßstab 2,5), Rücken an der Lehne (z ≈ −0,85 m), Knie an der
 * Sitzkante (z ≈ +1 m).
 */
export function buildSeatedFigureGeometry(): FigureGeometry {
  const hip = SEATED_HIP_HEIGHT;
  const thighY = hip + 0.12;
  const torsoY = hip + 0.56;
  const body = new PartBuilder();
  for (const side of [-1, 1]) {
    // Oberschenkel waagerecht nach vorn, Unterschenkel hängt vor der Sitzkante, Stiefel.
    body.tube(v(side * 0.17, thighY, -0.14), v(side * 0.17, thighY + 0.02, 0.36), 0.14, 0.12, PANTS, 6);
    body.tube(v(side * 0.17, thighY - 0.01, 0.38), v(side * 0.17, -0.1, 0.44), 0.11, 0.1, PANTS, 6);
    body.box(v(side * 0.17, -0.12, 0.5), v(0.2, 0.22, 0.42), 0, DARK);
    // Arme nach vorn, Hände auf den Oberschenkeln, Stöcke hängen schräg nach vorn hinunter.
    body.tube(v(side * 0.37, torsoY + 0.27, -0.02), v(side * 0.3, thighY + 0.24, 0.3), 0.1, 0.085, JACKET, 6);
    body.box(v(side * 0.3, thighY + 0.2, 0.34), v(0.14, 0.14, 0.16), 0, DARK);
    body.tube(v(side * 0.3, thighY + 0.2, 0.34), v(side * 0.42, -0.35, 0.6), 0.025, 0.02, POLE, 4);
  }
  body.ellipsoid(v(0, torsoY, -0.06), v(0.36, 0.5, 0.27), JACKET, 0, 6);
  body.ellipsoid(v(0, torsoY + 0.72, 0.01), v(0.26, 0.2, 0.27), JACKET, 0, 6);
  const head = new PartBuilder();
  head.ellipsoid(v(0, torsoY + 0.57, 0.04), v(0.2, 0.2, 0.2), SKIN, 0, 6);
  const ski = new PartBuilder();
  for (const side of [-1, 1]) {
    ski.box(v(side * 0.17, -0.26, 0.55), v(0.1, 0.06, 1.65), 0, POLE);
    ski.beam(v(side * 0.17, -0.25, 1.37), v(side * 0.17, -0.1, 1.67), 0.07, POLE);
  }
  return { body: body.build(), head: head.build(), ski: ski.build() };
}
