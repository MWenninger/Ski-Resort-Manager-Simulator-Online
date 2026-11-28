// Modell des Gipfelrestaurants (die Berghütte steht in hut-render.ts). Ein festes Modell, im Stil der Berghütte: Alles
// ist eine Geometrie mit Scheitelpunktfarben (`solid`) plus eine leuchtende für Fensterscheiben, Glas und Lichter
// (`glow`), damit viele Hütten wenige Zeichenaufrufe kosten. Vorderseite +z, Maße in Metern vor der Vergrößerung
// (`HUT_SCALE` in hut-render.ts). Reine Geometrie (Three.js), keine Spielregeln.
import * as THREE from 'three';
import { PartBuilder } from '../render/parts-render';
import { addFlagPole, BUILDING_COLORS, FOUNDATION_DEPTH, vec as v } from '../render/building-kit';

/** Fertige Geometrien eines Modells: festes Material mit Licht und leuchtendes Material. */
export interface HutGeometry {
  readonly solid: THREE.BufferGeometry;
  readonly glow: THREE.BufferGeometry;
}

const FOUNDATION = FOUNDATION_DEPTH;

const COLOR = {
  logDark: BUILDING_COLORS.timberDark,
  snow: BUILDING_COLORS.snow,
  steel: 0x3a3f45,
  steelLight: 0x8d949c,
  flagRed: BUILDING_COLORS.flagRed,
  flagWhite: BUILDING_COLORS.flagWhite,
  concrete: 0xb9bcc0,
  concreteDark: 0x8f9296,
  larch: 0xb88a5a,
  roofDark: 0x4a5058,
  glass: 0xa9d6ee,
};

// ------------------------------------------------------------------ Gipfelrestaurant

/**
 * Gipfelrestaurant: moderner Bau (13 × 8,5 m) auf einem Betonsockel mit Holzverkleidung hinten, durchgehender Glasfront
 * und Glasseiten vorn, weit auskragendem Flachdach mit Schnee auf schlanken Stahlstützen, Panorama-Terrasse mit
 * Glasbrüstung, Loungemöbeln und Heizpilzen, Aussichtskubus auf dem Dach mit Fahne und Antenne.
 */
export function buildSummitRestaurant(): HutGeometry {
  const solid = new PartBuilder();
  const glow = new PartBuilder();
  const W = 13;
  const D = 8.5;
  const hw = W / 2;
  const hd = D / 2;
  const PL = 1.2;
  const HEIGHT = 3.9;
  const ROOF_Y = PL + HEIGHT + 0.2;

  // Sockel (tief im Hang) und sichtbarer Betonsockel.
  solid.box(v(0, -FOUNDATION / 2 - 0.4, 0), v(W, FOUNDATION, D), 0, COLOR.concreteDark);
  solid.box(v(0, (PL - FOUNDATION) / 2, 0), v(W - 0.3, PL + FOUNDATION, D - 0.3), 0, COLOR.concrete);
  for (let i = 0; i < 7; i++) solid.box(v(-hw + 1.0 + i * 1.85, PL / 2, hd - 0.12), v(0.06, PL, 0.06), 0, COLOR.concreteDark);

  // Hauptbau: Rückwand und hintere Seitenwände in Lärchenholz, vorn Glas zwischen Stahlpfosten.
  solid.box(v(0, PL + HEIGHT / 2, -hd + 0.3), v(W - 0.6, HEIGHT, 0.5), 0, COLOR.larch);
  for (let i = 0; i < 10; i++) solid.box(v(-hw + 0.9 + i * 1.25, PL + HEIGHT / 2, -hd + 0.03), v(0.07, HEIGHT, 0.06), 0, COLOR.logDark);
  for (const sx of [-1, 1]) {
    solid.box(v(sx * (hw - 0.55), PL + HEIGHT / 2, -1.6), v(0.5, HEIGHT, 5.0), 0, COLOR.larch);
    glow.box(v(sx * (hw - 0.3), PL + 1.85, 2.6), v(0.06, 3.5, 2.9), 0, COLOR.glass);
    solid.box(v(sx * (hw - 0.28), PL + HEIGHT / 2, 4.05), v(0.14, HEIGHT, 0.14), 0, COLOR.steel);
  }
  const frontZ = hd - 0.25;
  glow.box(v(0, PL + 1.9, frontZ), v(W - 1.0, 3.5, 0.06), 0, COLOR.glass);
  for (let i = 0; i <= 9; i++) solid.box(v(-hw + 0.5 + ((W - 1.0) * i) / 9, PL + HEIGHT / 2, frontZ + 0.04), v(0.1, HEIGHT, 0.12), 0, COLOR.steel);
  solid.box(v(0, PL + 2.7, frontZ + 0.04), v(W - 0.8, 0.1, 0.12), 0, COLOR.steel);
  solid.box(v(0, PL + 0.1, frontZ + 0.04), v(W - 0.8, 0.2, 0.14), 0, COLOR.steel);
  // Eingang: dunkle Tür zwischen den Pfosten mit Griff.
  solid.box(v(0, PL + 1.2, frontZ + 0.08), v(1.6, 2.4, 0.08), 0, COLOR.steel);
  glow.box(v(0, PL + 1.5, frontZ + 0.13), v(1.3, 1.7, 0.04), 0, COLOR.glass);
  solid.box(v(0.55, PL + 1.2, frontZ + 0.2), v(0.05, 0.7, 0.05), 0, COLOR.steelLight);

  // Weit auskragendes Flachdach (vorn leicht abfallend) mit Schnee, schlanke Stahlstützen an der Vorderkante.
  const roofFront = hd + 2.4;
  const roofBack = hd + 0.45;
  solid.rbox(v(0, ROOF_Y + 0.1, (roofFront - roofBack) / 2), v(W + 1.6, 0.4, roofFront + roofBack), 0.08, COLOR.roofDark, 0, 0.04);
  solid.rbox(v(0, ROOF_Y + 0.4, (roofFront - roofBack) / 2 - 0.1), v(W + 0.6, 0.24, roofFront + roofBack - 1.0), 0.08, COLOR.snow, 0, 0.04);
  for (const x of [-6.0, -2.0, 2.0, 6.0]) solid.tube(v(x, -FOUNDATION, roofFront - 0.3), v(x, ROOF_Y - 0.1, roofFront - 0.3), 0.13, 0.13, COLOR.steel, 8);

  // Terrasse auf Sockelhöhe mit Glasbrüstung rundum.
  const deckZ = (hd - 0.5 + roofFront) / 2 + 0.2;
  const deckDepth = roofFront - (hd - 0.5) + 0.4;
  solid.box(v(0, PL - 0.1, deckZ), v(W + 1.2, 0.2, deckDepth), 0, COLOR.concrete);
  const edgeZ = deckZ + deckDepth / 2 - 0.1;
  glow.box(v(0, PL + 0.6, edgeZ), v(W + 0.8, 1.0, 0.05), 0, COLOR.glass);
  solid.box(v(0, PL + 1.12, edgeZ), v(W + 1.0, 0.07, 0.1), 0, COLOR.steel);
  for (let i = 0; i <= 6; i++) solid.box(v(-hw - 0.4 + ((W + 0.8) * i) / 6, PL + 0.55, edgeZ), v(0.07, 1.1, 0.07), 0, COLOR.steel);
  for (const sx of [-1, 1]) {
    glow.box(v(sx * (hw + 0.5), PL + 0.6, deckZ), v(0.05, 1.0, deckDepth - 0.3), 0, COLOR.glass);
    solid.box(v(sx * (hw + 0.5), PL + 1.12, deckZ), v(0.1, 0.07, deckDepth - 0.2), 0, COLOR.steel);
  }

  // Loungemöbel und zwei Heizpilze auf der Terrasse.
  const loungeZ = hd + 1.4;
  for (const x of [-5.2, -2.9, 2.9, 5.2]) {
    solid.box(v(x, PL + 0.4, loungeZ), v(1.0, 0.07, 1.0), 0, COLOR.concreteDark);
    solid.tube(v(x, PL, loungeZ), v(x, PL + 0.4, loungeZ), 0.07, 0.07, COLOR.steel, 6);
    for (const dz of [-0.95, 0.95]) {
      solid.box(v(x, PL + 0.3, loungeZ + dz), v(0.9, 0.12, 0.6), 0, COLOR.flagRed);
      solid.box(v(x, PL + 0.62, loungeZ + dz + Math.sign(dz) * 0.26), v(0.9, 0.5, 0.08), 0, COLOR.flagRed);
    }
  }
  for (const x of [-0.9, 0.9]) {
    solid.tube(v(x, PL, loungeZ + 0.6), v(x, PL + 2.3, loungeZ + 0.6), 0.05, 0.05, COLOR.steelLight, 6);
    solid.disc(v(x, PL + 2.3, loungeZ + 0.6), 0.38, 0.06, COLOR.steelLight);
    glow.disc(v(x, PL + 2.25, loungeZ + 0.6), 0.28, 0.04, 0xff8a3c);
  }

  // Aussichtskubus auf dem Dach (hinten links) mit Glasband, Flachdach und Schnee.
  const cubeX = -3.0;
  const cubeZ = -2.2;
  const cubeY = ROOF_Y + 0.6;
  solid.box(v(cubeX, cubeY + 0.95, cubeZ), v(4.6, 1.9, 3.6), 0, COLOR.larch);
  glow.box(v(cubeX, cubeY + 1.0, cubeZ + 1.82), v(4.0, 1.0, 0.05), 0, COLOR.glass);
  solid.box(v(cubeX, cubeY + 2.0, cubeZ), v(5.0, 0.25, 4.0), 0, COLOR.roofDark);
  solid.box(v(cubeX, cubeY + 2.2, cubeZ), v(4.6, 0.2, 3.6), 0, COLOR.snow);

  // Fahne und Antenne auf dem Dach.
  const flagX = 4.6;
  const flagZ = -2.6;
  addFlagPole(solid, v(flagX, cubeY, flagZ), 4.2, 3.7, [0.08, 0.06]);
  const antennaX = 0.8;
  solid.tube(v(antennaX, cubeY + 2.0, cubeZ), v(antennaX, cubeY + 5.0, cubeZ), 0.06, 0.03, COLOR.flagRed, 6);
  for (let i = 0; i < 3; i++) solid.tube(v(antennaX, cubeY + 2.5 + i, cubeZ), v(antennaX, cubeY + 2.9 + i, cubeZ), 0.065, 0.065, COLOR.flagWhite, 6);

  return { solid: solid.build(), glow: glow.build() };
}
