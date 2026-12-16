// Modell des Gipfelrestaurants (die Berghütte steht in hut-render.ts). Ein festes Modell, im Stil der Berghütte: Alles
// ist eine Geometrie mit Scheitelpunktfarben (`solid`) plus eine leuchtende für Fensterscheiben, Glas und Lichter
// (`glow`), damit viele Hütten wenige Zeichenaufrufe kosten. Vorderseite +z, Maße in Metern vor der Vergrößerung
// (`HUT_SCALE` in hut-render.ts). Reine Geometrie (Three.js), keine Spielregeln.
import * as THREE from 'three';
import { HUT_DOOR_GAP, SUMMIT_DECK_HEIGHT, SUMMIT_LOUNGE_Z, SUMMIT_DEPTH, SUMMIT_SOFA_DZ, SUMMIT_TABLE_X, SUMMIT_ROOF_FRONT, SUMMIT_TERRACE_BACK, SUMMIT_TERRACE_EXTRA_WIDTH, SUMMIT_TERRACE_FRONT, SUMMIT_WIDTH } from '../core/building-dims';
import { PartBuilder } from '../render/parts-render';
import { addFlagPole, BUILDING_COLORS, FOUNDATION_DEPTH, vec as v } from '../render/building-kit';
import { buildFarShell } from './building-far-render';
import { summitDetails } from './hut-detail';
import { addTerraceDetails } from './hut-detail-render';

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
  const W = SUMMIT_WIDTH;
  const D = SUMMIT_DEPTH;
  const hw = W / 2;
  const hd = D / 2;
  const PL = SUMMIT_DECK_HEIGHT;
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
  const roofFront = hd + SUMMIT_ROOF_FRONT;
  const roofBack = hd + 0.45;
  solid.rbox(v(0, ROOF_Y + 0.1, (roofFront - roofBack) / 2), v(W + 1.6, 0.4, roofFront + roofBack), 0.08, COLOR.roofDark, 0, 0.04);
  solid.rbox(v(0, ROOF_Y + 0.4, (roofFront - roofBack) / 2 - 0.1), v(W + 0.6, 0.24, roofFront + roofBack - 1.0), 0.08, COLOR.snow, 0, 0.04);
  for (const x of [-6.0, -2.0, 2.0, 6.0]) solid.tube(v(x, -FOUNDATION, roofFront - 0.3), v(x, ROOF_Y - 0.1, roofFront - 0.3), 0.13, 0.13, COLOR.steel, 8);

  // Terrasse auf Sockelhöhe mit Glasbrüstung rundum.
  // Grundriss der Platte (`SUMMIT_TERRACE_*`, core/building-dims.ts) ist zugleich das Hindernis des Fahrmodus.
  const deckBack = hd - SUMMIT_TERRACE_BACK;
  const deckFront = hd + SUMMIT_TERRACE_FRONT;
  const deckZ = (deckBack + deckFront) / 2;
  const deckDepth = deckFront - deckBack;
  solid.box(v(0, PL - 0.1, deckZ), v(W + SUMMIT_TERRACE_EXTRA_WIDTH, 0.2, deckDepth), 0, COLOR.concrete);
  const edgeZ = deckZ + deckDepth / 2 - 0.1;
  // Vorn hat die Brüstung vor dem Eingang eine Lücke (`HUT_DOOR_GAP`) mit Stufe: Hier gehen die Gäste hinein.
  const gapHalf = HUT_DOOR_GAP / 2;
  const frontLength = (W + 0.8) / 2 - gapHalf;
  for (const sx of [-1, 1]) {
    glow.box(v(sx * (gapHalf + frontLength / 2), PL + 0.6, edgeZ), v(frontLength, 1.0, 0.05), 0, COLOR.glass);
    solid.box(v(sx * (gapHalf + frontLength / 2), PL + 1.12, edgeZ), v(frontLength + 0.1, 0.07, 0.1), 0, COLOR.steel);
  }
  for (let i = 0; i <= 6; i++) {
    const px = -hw - 0.4 + ((W + 0.8) * i) / 6;
    if (Math.abs(px) < gapHalf + 0.05) continue;
    solid.box(v(px, PL + 0.55, edgeZ), v(0.07, 1.1, 0.07), 0, COLOR.steel);
  }
  solid.box(v(0, PL - 0.45, edgeZ + 0.3), v(HUT_DOOR_GAP, 0.3, 0.5), 0, COLOR.concreteDark);
  for (const sx of [-1, 1]) {
    glow.box(v(sx * (hw + 0.5), PL + 0.6, deckZ), v(0.05, 1.0, deckDepth - 0.3), 0, COLOR.glass);
    solid.box(v(sx * (hw + 0.5), PL + 1.12, deckZ), v(0.1, 0.07, deckDepth - 0.2), 0, COLOR.steel);
  }

  // Loungemöbel und zwei Heizpilze auf der Terrasse.
  const loungeZ = SUMMIT_LOUNGE_Z;
  for (const x of SUMMIT_TABLE_X) {
    solid.box(v(x, PL + 0.4, loungeZ), v(1.0, 0.07, 1.0), 0, COLOR.concreteDark);
    solid.tube(v(x, PL, loungeZ), v(x, PL + 0.4, loungeZ), 0.07, 0.07, COLOR.steel, 6);
    for (const dz of [-SUMMIT_SOFA_DZ, SUMMIT_SOFA_DZ]) {
      solid.box(v(x, PL + 0.3, loungeZ + dz), v(0.9, 0.12, 0.6), 0, COLOR.flagRed);
      solid.box(v(x, PL + 0.62, loungeZ + dz + Math.sign(dz) * 0.26), v(0.9, 0.5, 0.08), 0, COLOR.flagRed);
    }
  }
  for (const x of [-0.9, 0.9]) {
    solid.tube(v(x, PL, loungeZ + 0.6), v(x, PL + 2.3, loungeZ + 0.6), 0.05, 0.05, COLOR.steelLight, 6);
    solid.disc(v(x, PL + 2.3, loungeZ + 0.6), 0.38, 0.06, COLOR.steelLight);
    glow.disc(v(x, PL + 2.25, loungeZ + 0.6), 0.28, 0.04, 0xff8a3c);
  }

  // Ski der Terrassengäste im Schnee vor der Terrasse: je Tisch ein Paar, aufrecht.
  const skiColors = [0xc23b2e, 0x2f6fe0, 0x1f1f23, 0xe0b92f];
  SUMMIT_TABLE_X.forEach((x, i) => {
    for (const pair of [-0.07, 0.07]) solid.box(v(x + pair, 0.2, deckFront + 0.45), v(0.1, 1.6, 0.03), 0, skiColors[i % skiColors.length] ?? 0x1f1f23);
  });

  // Liegestühle mit Sonnenschirm an den Enden der Terrasse und Skiständer neben dem Gebäude (nur in der nahen Stufe).
  addTerraceDetails(solid, summitDetails());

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

/**
 * Fernstufe des Gipfelrestaurants: Sockel, Hauptbau in Lärchenholz, auskragendes Flachdach mit Schnee und Terrassenplatte
 * in denselben Maßen wie das volle Modell; Glas, Möbel, Kubus und Fahne weggelassen.
 */
export function buildSummitFar(): THREE.BufferGeometry {
  const PL = 1.2;
  const HEIGHT = 3.9;
  const hd = SUMMIT_DEPTH / 2;
  const ROOF_Y = PL + HEIGHT + 0.2;
  return buildFarShell(
    {
      width: SUMMIT_WIDTH,
      depth: SUMMIT_DEPTH,
      foundation: FOUNDATION,
      foundationColor: COLOR.concreteDark,
      bands: [
        { height: PL, color: COLOR.concrete },
        { height: HEIGHT, color: COLOR.larch },
      ],
      roof: { kind: 'none' },
    },
    (solid) => {
      const roofFront = hd + SUMMIT_ROOF_FRONT;
      const roofBack = hd + 0.45;
      solid.box(v(0, ROOF_Y + 0.1, (roofFront - roofBack) / 2), v(SUMMIT_WIDTH + 1.6, 0.4, roofFront + roofBack), 0, COLOR.roofDark);
      solid.box(v(0, ROOF_Y + 0.4, (roofFront - roofBack) / 2 - 0.1), v(SUMMIT_WIDTH + 0.6, 0.24, roofFront + roofBack - 1.0), 0, COLOR.snow);
      const deckBack = hd - SUMMIT_TERRACE_BACK;
      const deckFront = hd + SUMMIT_TERRACE_FRONT;
      solid.box(v(0, PL - 0.1, (deckBack + deckFront) / 2), v(SUMMIT_WIDTH + SUMMIT_TERRACE_EXTRA_WIDTH, 0.2, deckFront - deckBack), 0, COLOR.concrete);
    },
  );
}
