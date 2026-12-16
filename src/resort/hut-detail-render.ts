// Terrassen-Kleinteile der Hütten als Geometrie: Liegestuhl, Sonnenschirm und Skiständer mit Ski. Lage und Zahl
// kommen aus `hut-detail.ts` (rein); die Teile werden in die nahe Stufe der Hüttenmodelle eingebaut (ein Mesh, kein zusätzlicher
// Zeichenaufruf) und fehlen daher in der Fernstufe von selbst. Eckpunktfarben, kein eigenes Material.
import { PartBuilder } from '../render/parts-render';
import { vec as v } from '../render/building-kit';
import {
  LOUNGER_COLORS,
  LOUNGER_LENGTH,
  LOUNGER_WIDTH,
  RACK_DEPTH,
  SKI_COLORS,
  UMBRELLA_COLORS,
  UMBRELLA_RADIUS,
  type Lounger,
  type SkiRack,
  type TerraceDetails,
  type Umbrella,
} from './hut-detail';

const WOOD = 0x93603a;
const WOOD_DARK = 0x5d3820;
const POLE = 0xd8d8d8;
/** Neigung der Rückenlehne des Liegestuhls (rad). */
const BACK_TILT = 0.9;
/** Höhe des Schirmdachs über dem Boden (m): Rand und Spitze. */
const CANOPY_EDGE = 2.15;
const CANOPY_TOP = 2.6;

/** Liegestuhl (Holzgestell, Polster, hochgestellte Lehne am Kopfende, `z` kleiner = zur Hauswand hin). */
function addLounger(solid: PartBuilder, lounger: Lounger): void {
  const { x, z, y } = lounger;
  const cushion = LOUNGER_COLORS[lounger.color] ?? LOUNGER_COLORS[0] ?? 0xffffff;
  const halfW = LOUNGER_WIDTH / 2;
  const halfL = LOUNGER_LENGTH / 2;
  // Beine an den vier Ecken, Sitzfläche und Lehne.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) solid.box(v(x + sx * (halfW - 0.04), y + 0.15, z + sz * (halfL - 0.1)), v(0.05, 0.3, 0.05), 0, WOOD_DARK);
  solid.box(v(x, y + 0.31, z + 0.3), v(LOUNGER_WIDTH, 0.05, LOUNGER_LENGTH * 0.55), 0, WOOD);
  solid.box(v(x, y + 0.35, z + 0.3), v(LOUNGER_WIDTH - 0.08, 0.05, LOUNGER_LENGTH * 0.55 - 0.08), 0, cushion);
  solid.box(v(x, y + 0.52, z - halfL * 0.55), v(LOUNGER_WIDTH - 0.04, 0.05, LOUNGER_LENGTH * 0.45), 0, cushion, BACK_TILT);
}

/** Sonnenschirm: Stock und kegelförmiges Dach, Schirmmitte um `shiftX` neben dem Stock. */
function addUmbrella(solid: PartBuilder, umbrella: Umbrella): void {
  const { x, z, y } = umbrella;
  const color = UMBRELLA_COLORS[umbrella.color] ?? UMBRELLA_COLORS[0] ?? 0xffffff;
  const cx = x + umbrella.shiftX;
  solid.tube(v(x, y, z), v(x, y + CANOPY_TOP, z), 0.03, 0.025, POLE, 6);
  solid.tube(v(cx, y + CANOPY_EDGE, z), v(cx, y + CANOPY_TOP, z), UMBRELLA_RADIUS, 0.04, color, 10);
  solid.box(v(cx, y + CANOPY_TOP + 0.04, z), v(0.07, 0.08, 0.07), 0, POLE);
}

/** Skiständer: drei Pfosten, zwei Querlatten, die Paare lehnen an der oberen Latte (Lehne nach hinten, −z). */
function addRack(solid: PartBuilder, rack: SkiRack): void {
  const { x, z, length } = rack;
  const half = length / 2;
  for (const px of [-half, 0, half]) solid.box(v(x + px, 0.2, z), v(0.08, 1.4, 0.08), 0, WOOD_DARK);
  for (const [ry, rz] of [[0.3, 0.0], [0.85, 0.0]] as const) solid.box(v(x, ry, z + rz), v(length + 0.1, 0.07, RACK_DEPTH * 0.3), 0, WOOD);
  const n = rack.pairs.length;
  const step = (length - 0.3) / Math.max(1, n);
  rack.pairs.forEach((colorIndex, i) => {
    const px = x - half + 0.25 + step * (i + 0.5);
    const color = SKI_COLORS[colorIndex] ?? SKI_COLORS[0] ?? 0x1f1f23;
    for (const pair of [-0.045, 0.045]) solid.box(v(px + pair, 0.78, z + 0.12), v(0.07, 1.7, 0.03), 0, color, -0.12);
  });
}

/** Alle Terrassen-Kleinteile einer Hütte in den Baukasten `solid` einbauen. */
export function addTerraceDetails(solid: PartBuilder, details: TerraceDetails): void {
  for (const lounger of details.loungers) addLounger(solid, lounger);
  for (const umbrella of details.umbrellas) addUmbrella(solid, umbrella);
  addRack(solid, details.rack);
}
