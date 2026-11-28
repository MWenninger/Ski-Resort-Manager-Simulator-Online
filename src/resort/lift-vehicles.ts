// Fahrzeuge der Lifte als Geometrie (Darstellung, ohne Zustand): Schlepplift-Bügel, Sessel (4er offen, 6er und 8er mit
// Haube) und Gondelkabine, jeweils ein eigener Nachbau nach Fotos und Renderings. Ursprung am Seil, Blick in +z,
// das Fahrzeug hängt direkt unter seinem Seilstrang (Mitte bei x = c, im Spiel 0). Weiße Teile bekommen die Instanzfarbe (Farbe je Fahrzeug),
// dunkle Teile behalten ihre Farbe. Glas (Fenster, Hauben) ist eine eigene, durchscheinende Geometrie.
import * as THREE from 'three';
import { DRAG_ROPE_HEIGHT, GONDOLA_CABIN_WIDTH, LIFT_LINE_SPECS } from '../core/geometry';
import type { LiftType } from '../core/state';
import { SEAT_CUSHION_HEIGHT } from '../core/station-layout';
import { SEAT_WIDTH } from '../core/station-layout';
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

/**
 * Sessel mit `seats` Plätzen (mittig unter der Mittellinie `c`); ab 6 Plätzen mit durchscheinender Haube. Die Maße folgen
 * den Figuren (Maßstab 2,5), die inzwischen sitzen: ein Platz ist SEAT_WIDTH breit, die Sitztiefe passt zu den
 * Oberschenkeln, das Polster liegt `SEAT_CUSHION_HEIGHT` über dem Sitzpunkt, die Lehne reicht bis zu den Schultern und die
 * Haube über die Mützen bis knapp unter das Seil (Sitzabstand `SEAT_OFFSET` 4,6 m).
 */
export function buildChair(c: number, seats: number): VehicleGeometry {
  const solid = new PartBuilder();
  const seatY = -LIFT_LINE_SPECS.chair4.riderOffset;
  const cushion = seatY + SEAT_CUSHION_HEIGHT;
  const width = seats * SEAT_WIDTH;
  const hooded = seats >= 6;
  // Haube bis knapp unter die Klemme (Oberkante 0,25 m unter dem Seil), Gehänge hinter der Lehne bis auf Schulterhöhe.
  const hoodTop = -0.25;
  const hangerJoin = seatY + 2.8;
  // Klemme am Seil und Gehänge: Rollenkopf, geneigte Stange zur Sesselmitte, senkrechte Stütze hinter der Lehne.
  solid.rbox(v(0, -0.2, 0), v(0.7, 0.6, 1.2), 0.14, STEEL);
  solid.tube(v(0, -0.4, 0), v(c, hangerJoin, -1.0), 0.13, 0.17, DARK);
  solid.tube(v(c, hangerJoin, -1.0), v(c, seatY + 0.6, -1.0), 0.17, 0.2, DARK);
  // Sitzfläche mit Polster, Rückenlehne leicht nach hinten geneigt, Fußraste.
  solid.rbox(v(c, seatY + 0.2, 0.15), v(width, 0.4, 1.8), 0.15, DARK);
  solid.rbox(v(c, cushion - 0.1, 0.15), v(width - 0.15, 0.2, 1.65), 0.1, WHITE);
  solid.rbox(v(c, seatY + 1.6, -0.85), v(width - 0.15, 2.2, 0.3), 0.12, WHITE, 0, -0.14);
  solid.rbox(v(c, seatY - 0.15, 1.0), v(width - 0.3, 0.12, 0.7), 0.05, DARK);
  // Armlehnen an den Enden.
  for (const side of [-1, 1]) {
    solid.rbox(v(c + side * (width / 2 + 0.03), seatY + 0.95, 0.1), v(0.2, 0.2, 1.5), 0.07, DARK);
    solid.rbox(v(c + side * (width / 2 + 0.03), seatY + 0.6, -0.2), v(0.18, 0.7, 0.18), 0.07, DARK);
  }
  // Sicherheitsbügel (heruntergeklappt) mit Gummigriff in der Mitte.
  solid.tube(v(c - width / 2 + 0.08, seatY + 0.8, -0.5), v(c - width / 2 + 0.08, seatY + 0.95, 1.2), 0.07, 0.07, DARK);
  solid.tube(v(c + width / 2 - 0.08, seatY + 0.8, -0.5), v(c + width / 2 - 0.08, seatY + 0.95, 1.2), 0.07, 0.07, DARK);
  solid.tube(v(c - width / 2 + 0.08, seatY + 0.95, 1.2), v(c + width / 2 - 0.08, seatY + 0.95, 1.2), 0.09, 0.09, RUBBER);
  if (!hooded) return { solid: solid.build() };
  // Haube: Tragrahmen an den Enden (hinten unten bis oben über den Köpfen), Glas als Halbzylinder über Rücken und Kopf.
  const hoodBase = seatY + 0.5;
  for (const side of [-1, 1]) {
    solid.tube(v(c + side * (width / 2 + 0.08), hoodBase, -1.6), v(c + side * (width / 2 + 0.08), hoodTop - 0.05, -0.2), 0.1, 0.1, DARK);
  }
  solid.tube(v(c - width / 2 - 0.08, hoodTop - 0.05, -0.2), v(c + width / 2 + 0.08, hoodTop - 0.05, -0.2), 0.1, 0.1, DARK);
  const glass = new PartBuilder();
  // Die Haube spannt sich quer über alle Plätze (Achse in x), sitzt über Rücken und Kopf.
  glass.vault(v(c, hoodBase, -0.2), width + 0.2, 1.7, hoodTop - hoodBase, Math.PI, GLASS_ORANGE, Math.PI / 2, 16);
  return { solid: solid.build(), glass: glass.build() };
}

/**
 * Gondelkabine (8 Personen): runder weißer Körper, Fensterband, Türfugen, gewölbtes Dach, Seilklemme, Skihalter.
 * Innenhöhe und -breite passen zu den Figuren (Maßstab 2,5), die auf dem Kabinenboden stehen.
 */
export function buildCabin(c: number): VehicleGeometry {
  const solid = new PartBuilder();
  const floor = -LIFT_LINE_SPECS.gondola.riderOffset - 0.1;
  const roofTop = -0.7;
  const width = GONDOLA_CABIN_WIDTH;
  const depth = 5.4;
  const bodyTop = roofTop - 0.5;
  // Gehänge: Klemme am Seil (Laufwerk mit zwei Rollen) und kurze geneigte Stange zur Dachmitte.
  solid.rbox(v(0, -0.25, 0), v(0.9, 0.6, 1.6), 0.16, STEEL);
  solid.rbox(v(0, -0.6, 0), v(0.55, 0.3, 0.9), 0.1, DARK);
  solid.tube(v(0, -0.45, 0), v(c, roofTop - 0.05, 0), 0.17, 0.26, STEEL);
  solid.rbox(v(c, roofTop - 0.2, 0), v(1.4, 0.4, 1.4), 0.16, DARK);
  // Dach: gewölbte Kappe, darunter der Dachrand.
  solid.ellipsoid(v(c, bodyTop + 0.02, 0), v(width / 2 + 0.05, 0.6, depth / 2 + 0.05), WHITE, 0, 14);
  solid.rbox(v(c, bodyTop - 0.1, 0), v(width + 0.15, 0.35, depth + 0.15), 0.16, WHITE, 0, 0, 2);
  // Unterer Körper (weiß, farbig je Kabine) und dunkler Sockel.
  solid.rbox(v(c, floor + 0.95, 0), v(width, 1.5, depth), 0.4, WHITE, 0, 0, 2);
  solid.rbox(v(c, floor + 0.25, 0), v(width - 0.2, 0.5, depth - 0.2), 0.2, DARK);
  // Rahmen der Fenster: Eckpfosten und Mittelstreben (Fenster in der Mitte der Kabine), Türfugen an den Längsseiten.
  const windowBottom = floor + 1.8;
  const windowTop = bodyTop - 0.25;
  const windowMid = (windowBottom + windowTop) / 2;
  const windowHeight = windowTop - windowBottom;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      solid.rbox(v(c + sx * (width / 2 - 0.05), windowMid, sz * (depth / 2 - 0.05)), v(0.2, windowHeight + 0.06, 0.2), 0.06, BLACK);
    }
    for (const z of [-0.9, 0, 0.9]) {
      solid.rbox(v(c + sx * (width / 2 - 0.03), windowMid, z), v(0.12, windowHeight, 0.09), 0.04, BLACK);
    }
    solid.rbox(v(c + sx * (width / 2 - 0.03), windowTop, 0), v(0.12, 0.12, depth - 0.25), 0.04, BLACK);
    solid.rbox(v(c + sx * (width / 2 - 0.03), windowBottom, 0), v(0.12, 0.12, depth - 0.25), 0.04, BLACK);
    // Skihalter außen am unteren Rand.
    solid.rbox(v(c + sx * (width / 2 + 0.22), floor + 1.1, 0), v(0.4, 0.75, 2.2), 0.1, DARK);
  }
  solid.rbox(v(c, windowTop, depth / 2 - 0.05), v(width - 0.12, 0.12, 0.12), 0.04, BLACK);
  solid.rbox(v(c, windowTop, -depth / 2 + 0.05), v(width - 0.12, 0.12, 0.12), 0.04, BLACK);
  // Fensterglas als durchscheinender Kasten.
  const glass = new PartBuilder();
  glass.rbox(v(c, windowMid, 0), v(width - 0.08, windowHeight, depth - 0.08), 0.12, GLASS_SMOKE);
  return { solid: solid.build(), glass: glass.build() };
}

/** Schlepplift-Bügel (T-Bügel): Klemme mit Federgehäuse am Seil, Stange nach unten zur Mitte, Querbügel für zwei Skifahrer. */
export function buildDragBar(c: number): VehicleGeometry {
  const solid = new PartBuilder();
  const bar = -(DRAG_ROPE_HEIGHT - 1.2);
  solid.rbox(v(0, -0.25, 0), v(0.65, 0.55, 0.9), 0.12, STEEL);
  solid.tube(v(0, -0.55, 0), v(c * 0.2, -1.1, 0), 0.26, 0.26, DARK, 10); // Federgehäuse
  solid.tube(v(c * 0.2, -1.05, 0), v(c, bar, 0), 0.1, 0.1, STEEL);
  solid.rbox(v(c, bar, 0), v(0.3, 0.3, 0.4), 0.07, DARK);
  solid.tube(v(c - 1.3, bar, 0), v(c + 1.3, bar, 0), 0.1, 0.1, WHITE);
  solid.tube(v(c - 1.3, bar, 0), v(c - 0.85, bar, 0), 0.14, 0.14, RUBBER);
  solid.tube(v(c + 0.85, bar, 0), v(c + 1.3, bar, 0), 0.14, 0.14, RUBBER);
  return { solid: solid.build() };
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
