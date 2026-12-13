// Fahrzeuge der Lifte als Geometrie (Darstellung, ohne Zustand: echte Maße für einen 1,8-m-Menschen): Schlepplift-
// T-Bügel, Sessel (4er offen, 6er und 8er mit Haube) und Gondelkabine (8 Personen). Ursprung am Seil, Blick in +z, das Fahrzeug
// hängt direkt unter seinem Seilstrang (Mitte bei x = c, im Spiel 0). Weiße Teile bekommen die Instanzfarbe (Farbe je Fahrzeug),
// dunkle Teile behalten ihre Farbe. Glas (Fenster, Hauben) ist eine eigene, durchscheinende Geometrie. Alle Maße in Metern;
// die Lage folgt den Konstanten aus `core` (Sitzabstand `SEAT_OFFSET`, `SEAT_WIDTH`, `SEAT_CUSHION_HEIGHT`, Kabine
// `GONDOLA_CABIN_WIDTH`, `DRAG_ROPE_HEIGHT`), nie aus Kopien.
import * as THREE from 'three';
import { DRAG_ROPE_HEIGHT, GONDOLA_CABIN_WIDTH, LIFT_LINE_SPECS } from '../core/geometry';
import type { LiftType } from '../core/state';
import { SEAT_CUSHION_HEIGHT, SEAT_WIDTH } from '../core/station-layout';
import { PartBuilder } from '../render/parts-render';
import { vec as v } from '../render/building-kit';

export interface VehicleGeometry {
  /** Feste Teile (Farben aus Scheitelpunkten, weiß = Instanzfarbe). */
  readonly solid: THREE.BufferGeometry;
  /** Durchscheinende Teile, falls vorhanden. */
  readonly glass?: THREE.BufferGeometry;
}

const STEEL = 0x6f747b;
const DARK = 0x3c4046;
const BLACK = 0x17181a;
const RUBBER = 0x1e1f22;
const WHITE = 0xffffff;
const GLASS_ORANGE = 0xffb878;
const GLASS_SMOKE = 0x9fb6c8;

// Maße der sitzenden Figur (src/skiers/figure.ts, Entwurf mal 0,78): Rücken bei z ≈ −0,26, Gesäß bei z ≈ −0,11, Knie bei z ≈ +0,28,
// Mütze 1,33 m über dem Sitzpunkt; die Skier hängen 0,2 m unter dem Sitzpunkt.
/** Sessel: Sitztiefe, Dicke der Sitzfläche, Höhe der Rückenlehne über dem Polster, Lage der Lehne (z) und des Gehänges (z). */
export const CHAIR_SEAT_DEPTH = 0.52;
export const CHAIR_PAN_THICKNESS = 0.07;
export const CHAIR_BACK_HEIGHT = 0.6;
export const CHAIR_BACK_Z = -0.3;
export const CHAIR_HANGER_Z = -0.38;
/** Sessel: Haube über Plätze ab dieser Zahl; Haubenradius quer (z), Unterkante über dem Sitzpunkt, Oberkante unter dem Seil (m). */
export const CHAIR_HOOD_FROM_SEATS = 6;
export const CHAIR_HOOD_RADIUS = 0.62;
export const CHAIR_HOOD_BASE = 0.72;
export const CHAIR_HOOD_TOP_BELOW_ROPE = 0.38;
/** Sessel: Radius der Rohre (Gehänge, Rahmen, Bügel). */
export const CHAIR_HANGER_RADIUS = 0.032;
export const CHAIR_FRAME_RADIUS = 0.02;

/** Gondel: Tiefe der Kabine in Fahrtrichtung (4 Plätze je Seite à `SEAT_WIDTH`), Höhe des Körpers über dem Boden, Wandstärke (Rahmen). */
export const CABIN_DEPTH = 2.4;
export const CABIN_BODY_HEIGHT = 2.2;
export const CABIN_FRAME = 0.06;
export const CABIN_SKIRT = 0.12;
export const CABIN_BELT = 0.82;
export const CABIN_ROOF_RISE = 0.18;
export const CABIN_DOOR_WIDTH = 1.1;

/** Schlepplift: Höhe der Querstange über dem Boden, Breite (zwei Personen) und Rohrradien. */
export const DRAG_BAR_HEIGHT = 1;
export const DRAG_BAR_WIDTH = 2 * SEAT_WIDTH;
export const DRAG_ROD_RADIUS = 0.02;

/**
 * Sessel mit `seats` Plätzen (mittig unter der Mittellinie `c`); ab `CHAIR_HOOD_FROM_SEATS` Plätzen mit durchscheinender Haube.
 * Ein Platz ist `SEAT_WIDTH` breit, das Polster liegt `SEAT_CUSHION_HEIGHT` über dem Sitzpunkt (`SEAT_OFFSET` unter dem Seil), die
 * Lehne reicht bis zu den Schultern und die Haube über die Mützen bis `CHAIR_HOOD_TOP_BELOW_ROPE` unter das Seil. Das Gehänge
 * läuft von der Klemme am Seil hinter der Lehne zum Gestell.
 */
export function buildChair(c: number, seats: number): VehicleGeometry {
  const solid = new PartBuilder();
  const seatY = -LIFT_LINE_SPECS.chair4.riderOffset;
  const cushion = seatY + SEAT_CUSHION_HEIGHT;
  const width = seats * SEAT_WIDTH;
  const half = width / 2;
  const hooded = seats >= CHAIR_HOOD_FROM_SEATS;
  const fr = CHAIR_FRAME_RADIUS;
  // Klemme am Seil (Laufwerk) und Gehänge: Klemmenkörper, geneigtes Rohr hinter die Lehne, senkrechtes Rohr zum Gestell.
  // Billige Kästen statt abgerundeter Kanten (rbox = 108 Dreiecke je Teil): Klemmenkörper mit zwei Backen und Klemmschraube.
  solid.box(v(c, -0.11, 0), v(0.13, 0.17, 0.38), 0, STEEL);
  solid.box(v(c, -0.03, 0), v(0.17, 0.04, 0.3), 0, DARK);
  solid.tube(v(c - 0.07, -0.11, 0), v(c + 0.07, -0.11, 0), 0.015, 0.015, BLACK, 4);
  solid.tube(v(c, -0.17, 0), v(c, seatY + CHAIR_BACK_HEIGHT + 0.3, CHAIR_HANGER_Z), CHAIR_HANGER_RADIUS, CHAIR_HANGER_RADIUS, DARK, 6);
  solid.tube(v(c, seatY + CHAIR_BACK_HEIGHT + 0.3, CHAIR_HANGER_Z), v(c, seatY + 0.08, CHAIR_HANGER_Z), CHAIR_HANGER_RADIUS, CHAIR_HANGER_RADIUS, DARK, 6);
  // Sitzfläche (Instanzfarbe) auf zwei Längsholmen, Rückenlehne leicht nach hinten geneigt mit Rahmen.
  solid.box(v(c, cushion - CHAIR_PAN_THICKNESS / 2, CHAIR_BACK_Z + CHAIR_SEAT_DEPTH / 2), v(width - 0.02, CHAIR_PAN_THICKNESS, CHAIR_SEAT_DEPTH), 0, WHITE);
  // Polster (dunkel) auf der Sitzfläche und an der Lehne.
  solid.box(v(c, cushion + 0.012, CHAIR_BACK_Z + CHAIR_SEAT_DEPTH / 2 + 0.02), v(width - 0.08, 0.024, CHAIR_SEAT_DEPTH - 0.1), 0, DARK);
  for (const side of [-1, 1]) {
    solid.tube(v(c + side * (half - 0.04), seatY + 0.1, CHAIR_BACK_Z), v(c + side * (half - 0.04), seatY + 0.1, CHAIR_BACK_Z + CHAIR_SEAT_DEPTH), fr, fr, DARK, 4);
  }
  solid.box(v(c, cushion + CHAIR_BACK_HEIGHT / 2 + 0.02, CHAIR_BACK_Z), v(width - 0.04, CHAIR_BACK_HEIGHT, 0.05), 0, WHITE, -0.12);
  solid.box(v(c, cushion + CHAIR_BACK_HEIGHT / 2 + 0.02, CHAIR_BACK_Z + 0.035), v(width - 0.1, CHAIR_BACK_HEIGHT - 0.14, 0.025), 0, DARK, -0.12);
  solid.tube(v(c - half + 0.02, cushion, CHAIR_BACK_Z), v(c - half + 0.02, cushion + CHAIR_BACK_HEIGHT, CHAIR_BACK_Z - 0.07), fr, fr, DARK, 4);
  solid.tube(v(c + half - 0.02, cushion, CHAIR_BACK_Z), v(c + half - 0.02, cushion + CHAIR_BACK_HEIGHT, CHAIR_BACK_Z - 0.07), fr, fr, DARK, 4);
  solid.tube(v(c - half + 0.02, cushion + CHAIR_BACK_HEIGHT, CHAIR_BACK_Z - 0.07), v(c + half - 0.02, cushion + CHAIR_BACK_HEIGHT, CHAIR_BACK_Z - 0.07), fr, fr, DARK, 4);
  // Fußraste unter den Stiefeln (die Skier hängen 0,2 m unter dem Sitzpunkt).
  solid.box(v(c, seatY - 0.27, 0.38), v(width - 0.1, 0.025, 0.14), 0, DARK);
  solid.tube(v(c - half + 0.1, seatY + 0.1, CHAIR_BACK_Z + CHAIR_SEAT_DEPTH), v(c - half + 0.1, seatY - 0.27, 0.38), fr, fr, DARK, 4);
  solid.tube(v(c + half - 0.1, seatY + 0.1, CHAIR_BACK_Z + CHAIR_SEAT_DEPTH), v(c + half - 0.1, seatY - 0.27, 0.38), fr, fr, DARK, 4);
  // Armlehnen an den Enden.
  for (const side of [-1, 1]) {
    const x = c + side * (half + 0.015);
    solid.tube(v(x, cushion + 0.2, CHAIR_BACK_Z + 0.02), v(x, cushion + 0.2, 0.22), 0.022, 0.022, DARK, 5);
    solid.tube(v(x, cushion + 0.2, 0.22), v(x, seatY + 0.1, 0.22), fr, fr, DARK, 4);
  }
  // Sicherheitsbügel (heruntergeklappt) über Oberschenkeln und Knien: Arme von der Lehne, Querrohr mit Gummi.
  const barY = seatY + 0.46;
  const barZ = 0.44;
  for (const side of [-1, 1]) {
    solid.tube(v(c + side * (half - 0.05), cushion + 0.32, CHAIR_BACK_Z - 0.03), v(c + side * (half - 0.05), barY, barZ), fr, fr, DARK, 4);
  }
  solid.tube(v(c - half + 0.05, barY, barZ), v(c + half - 0.05, barY, barZ), 0.026, 0.026, RUBBER, 5);
  if (!hooded) return { solid: solid.build() };
  // Haube: Tragrahmen an den Enden (Halbellipse über Rücken und Kopf), Firstrohr, Glas als Halbzylinder quer über alle Plätze.
  const hoodBase = seatY + CHAIR_HOOD_BASE;
  const hoodTop = -CHAIR_HOOD_TOP_BELOW_ROPE;
  const rise = hoodTop - hoodBase;
  const ring = [-1, -0.7, -0.35, 0, 0.35, 0.7, 1];
  for (const side of [-1, 1]) {
    const x = c + side * (half + 0.01);
    let prev: THREE.Vector3 | null = null;
    for (const f of ring) {
      const point = v(x, hoodBase + rise * Math.sqrt(Math.max(0, 1 - f * f)), f * CHAIR_HOOD_RADIUS);
      if (prev) solid.tube(prev, point, fr, fr, DARK, 4);
      prev = point;
    }
  }
  solid.tube(v(c - half - 0.01, hoodTop, 0), v(c + half + 0.01, hoodTop, 0), fr, fr, DARK, 4);
  const glass = new PartBuilder();
  // Die Haube spannt sich quer über alle Plätze (Achse in x).
  glass.vault(v(c, hoodBase, 0), width + 0.02, CHAIR_HOOD_RADIUS, rise, Math.PI, GLASS_ORANGE, Math.PI / 2, 16);
  return { solid: solid.build(), glass: glass.build() };
}

/**
 * Gondelkabine (8 Personen, 4 je Längsseite): `GONDOLA_CABIN_WIDTH` breit, `CABIN_DEPTH` lang, `CABIN_BODY_HEIGHT` hoch plus flaches
 * Dach; Wandstärke der Rahmen `CABIN_FRAME` (6 cm). Der Boden liegt auf Höhe des Sitzpunkts (`riderOffset`, Gäste stehen und
 * sitzen darin), das Gehänge reicht vom Dach zur Klemme am Seil. Unten Sockel und weißer Körper, darüber das Fensterband mit
 * Rahmen, Türfugen an den Längsseiten (Tür `CABIN_DOOR_WIDTH` breit), Skihalter außen, innen zwei Bänke.
 */
export function buildCabin(c: number): VehicleGeometry {
  const solid = new PartBuilder();
  const floor = -LIFT_LINE_SPECS.gondola.riderOffset;
  const width = GONDOLA_CABIN_WIDTH;
  const depth = CABIN_DEPTH;
  const fw = CABIN_FRAME;
  const bodyTop = floor + CABIN_BODY_HEIGHT;
  const roofTop = bodyTop + CABIN_ROOF_RISE;
  const bellyTop = floor + CABIN_SKIRT + CABIN_BELT;
  // Gehänge: Klemmenkörper mit zwei Laufrollen am Seil, Rohr bis zur Dachmitte, Dachbeschlag.
  solid.box(v(c, -0.1, 0), v(0.18, 0.18, 0.5), 0, STEEL);
  solid.tube(v(c, -0.18, 0), v(c, roofTop - 0.04, 0), 0.045, 0.06, STEEL, 8);
  solid.box(v(c, roofTop - 0.03, 0), v(0.5, 0.07, 0.7), 0, DARK);
  // Dach: flache Kappe über dem Dachrand.
  solid.ellipsoid(v(c, bodyTop + 0.04, 0), v(width / 2 + 0.02, CABIN_ROOF_RISE, depth / 2 + 0.02), WHITE, 0, 12);
  solid.rbox(v(c, bodyTop - 0.04, 0), v(width + 0.06, 0.1, depth + 0.06), 0.03, WHITE);
  // Sockel (dunkel) und weißer Körper unter den Fenstern.
  solid.box(v(c, floor + CABIN_SKIRT / 2, 0), v(width - 0.04, CABIN_SKIRT, depth - 0.04), 0, DARK);
  solid.rbox(v(c, floor + CABIN_SKIRT + CABIN_BELT / 2, 0), v(width, CABIN_BELT, depth), 0.05, WHITE);
  // Fensterband: Eckpfosten und Türpfosten (Rahmen), Brüstungs- und Dachschiene, Türschiene, Skihalter außen.
  const windowBottom = bellyTop;
  const windowTop = bodyTop - 0.08;
  const windowMid = (windowBottom + windowTop) / 2;
  const windowHeight = windowTop - windowBottom;
  for (const sx of [-1, 1]) {
    const x = c + sx * (width / 2 - fw / 2);
    for (const sz of [-1, 1]) {
      solid.box(v(x, windowMid, sz * (depth / 2 - fw / 2)), v(fw, windowHeight, fw), 0, WHITE);
      solid.box(v(x, windowMid, sz * CABIN_DOOR_WIDTH / 2), v(fw * 0.6, windowHeight, fw * 0.6), 0, BLACK);
    }
    solid.box(v(x, windowTop + 0.04, 0), v(fw, 0.08, depth), 0, WHITE);
    solid.box(v(x, windowBottom + 0.02, 0), v(fw * 0.8, 0.04, depth), 0, WHITE);
    solid.box(v(c + sx * (width / 2 + 0.01), bodyTop - 0.04, 0), v(0.03, 0.04, depth - 0.1), 0, BLACK);
    solid.box(v(c + sx * (width / 2 + 0.015), bellyTop - CABIN_BELT / 2 - 0.05, 0), v(0.04, 0.42, 0.85), 0, DARK);
  }
  for (const sz of [-1, 1]) {
    solid.box(v(c, windowMid, sz * (depth / 2 - fw / 2)), v(width - 0.1, windowHeight, fw * 0.6), 0, WHITE);
  }
  // Innenraum: zwei Bänke an den Längsseiten (Sitzfläche und Lehne), sichtbar durch das Rauchglas.
  for (const sx of [-1, 1]) {
    solid.box(v(c + sx * (width / 2 - 0.27), floor + CABIN_SKIRT + 0.32, 0), v(0.4, 0.06, depth - 0.2), 0, DARK);
    solid.box(v(c + sx * (width / 2 - 0.08), floor + CABIN_SKIRT + 0.62, 0), v(0.05, 0.55, depth - 0.2), 0, DARK);
  }
  // Fensterglas als durchscheinender Kasten.
  const glass = new PartBuilder();
  glass.box(v(c, windowMid, 0), v(width - 0.02, windowHeight, depth - 0.02), 0, GLASS_SMOKE);
  return { solid: solid.build(), glass: glass.build() };
}

/**
 * Schlepplift-Bügel (T-Bügel): Klemme mit Federgehäuse am Seil, dünne Stange nach unten bis `DRAG_BAR_HEIGHT` über dem Boden
 * (Seilhöhe `DRAG_ROPE_HEIGHT`), Querbügel für zwei Skifahrer (`2 · SEAT_WIDTH`) mit Gummi an den Enden.
 */
export function buildDragBar(c: number): VehicleGeometry {
  const solid = new PartBuilder();
  const bar = -(DRAG_ROPE_HEIGHT - DRAG_BAR_HEIGHT);
  const half = DRAG_BAR_WIDTH / 2;
  solid.box(v(c, -0.09, 0), v(0.12, 0.16, 0.3), 0, STEEL);
  solid.box(v(c, -0.02, 0), v(0.16, 0.04, 0.24), 0, DARK); // Klemmbacke
  solid.tube(v(c, -0.17, 0), v(c, -0.6, 0), 0.04, 0.04, DARK, 8); // Federgehäuse
  solid.tube(v(c, -0.58, 0), v(c, bar, 0), DRAG_ROD_RADIUS, DRAG_ROD_RADIUS, STEEL, 6);
  solid.box(v(c, bar + 0.03, 0), v(0.07, 0.07, 0.07), 0, DARK);
  solid.tube(v(c - half, bar, 0), v(c + half, bar, 0), DRAG_ROD_RADIUS, DRAG_ROD_RADIUS, WHITE, 6);
  solid.tube(v(c - half, bar, 0), v(c - half + 0.16, bar, 0), 0.03, 0.03, RUBBER, 6);
  solid.tube(v(c + half - 0.16, bar, 0), v(c + half, bar, 0), 0.03, 0.03, RUBBER, 6);
  return { solid: solid.build() };
}

/**
 * Vereinfachte Fahrzeuge (Detailstufe mittel und fern, W1L-b; `lift-lod.ts`). Ursprung, Lage und Maße wie die vollen Modelle,
 * damit Fahrzeug und sitzende Gäste (gleicher Seilanker, gleicher Vergrößerungsfaktor) beim Wechsel der Stufe nicht springen:
 * Sitzfläche und Lehne liegen genau dort, wo sie im vollen Modell liegen, nur als einfache Kästen. Nur die festen Teile: Glas
 * (Haube, Kabinenfenster) zeichnet die mittlere Stufe mit derselben Geometrie wie nah (`buildVehicle(…).glass`).
 * - mittel: Sessel mit Gehänge, Sitzfläche und Lehne, Gondel aus Körper, Dach und Gehänge, Schlepplift-Bügel aus Stange und Querbügel;
 * - fern: Sessel nur Sitzfläche und Lehne, Gondel ein Kasten, Schlepplift-Bügel entfällt (`null`).
 */
export function buildVehicleLod(type: LiftType, c: number, detail: 'mid' | 'far'): THREE.BufferGeometry | null {
  const solid = new PartBuilder();
  if (type === 'drag') {
    if (detail === 'far') return null;
    const bar = -(DRAG_ROPE_HEIGHT - DRAG_BAR_HEIGHT);
    solid.box(v(c, (bar - 0.17) / 2, 0), v(2 * DRAG_ROD_RADIUS, -0.17 - bar, 2 * DRAG_ROD_RADIUS), 0, STEEL);
    solid.box(v(c, bar, 0), v(DRAG_BAR_WIDTH, 2 * DRAG_ROD_RADIUS, 2 * DRAG_ROD_RADIUS), 0, WHITE);
    return solid.build();
  }
  if (type === 'gondola') {
    const floor = -LIFT_LINE_SPECS.gondola.riderOffset;
    const width = GONDOLA_CABIN_WIDTH;
    const bodyTop = floor + CABIN_BODY_HEIGHT;
    const roofTop = bodyTop + CABIN_ROOF_RISE;
    if (detail === 'far') {
      solid.box(v(c, (floor + roofTop) / 2, 0), v(width, roofTop - floor, CABIN_DEPTH), 0, WHITE);
      return solid.build();
    }
    const bellyTop = floor + CABIN_SKIRT + CABIN_BELT;
    solid.tube(v(c, -0.18, 0), v(c, roofTop - 0.04, 0), 0.045, 0.06, STEEL, 4);
    solid.box(v(c, (bodyTop - 0.09 + roofTop) / 2, 0), v(width + 0.06, roofTop - bodyTop + 0.09, CABIN_DEPTH + 0.06), 0, WHITE);
    solid.box(v(c, (floor + bellyTop) / 2, 0), v(width, bellyTop - floor, CABIN_DEPTH), 0, WHITE);
    return solid.build();
  }
  const seats = type === 'chair4' ? 4 : type === 'chair6' ? 6 : 8;
  const seatY = -LIFT_LINE_SPECS.chair4.riderOffset;
  const cushion = seatY + SEAT_CUSHION_HEIGHT;
  const width = seats * SEAT_WIDTH;
  solid.box(v(c, cushion - CHAIR_PAN_THICKNESS / 2, CHAIR_BACK_Z + CHAIR_SEAT_DEPTH / 2), v(width - 0.02, CHAIR_PAN_THICKNESS, CHAIR_SEAT_DEPTH), 0, WHITE);
  solid.box(v(c, cushion + CHAIR_BACK_HEIGHT / 2 + 0.02, CHAIR_BACK_Z), v(width - 0.04, CHAIR_BACK_HEIGHT, 0.05), 0, WHITE, -0.12);
  if (detail === 'far') return solid.build();
  solid.tube(v(c, -0.17, 0), v(c, seatY + CHAIR_BACK_HEIGHT + 0.3, CHAIR_HANGER_Z), CHAIR_HANGER_RADIUS, CHAIR_HANGER_RADIUS, DARK, 4);
  solid.tube(v(c, seatY + CHAIR_BACK_HEIGHT + 0.3, CHAIR_HANGER_Z), v(c, seatY + 0.08, CHAIR_HANGER_Z), CHAIR_HANGER_RADIUS, CHAIR_HANGER_RADIUS, DARK, 4);
  return solid.build();
}

export function buildVehicle(type: LiftType, cableOffset: number): VehicleGeometry {
  switch (type) {
    case 'drag':
      return buildDragBar(cableOffset);
    case 'chair4':
      return buildChair(cableOffset, 4);
    case 'chair6':
      return buildChair(cableOffset, 6);
    case 'chair8':
      return buildChair(cableOffset, 8);
    case 'gondola':
      return buildCabin(cableOffset);
  }
}
