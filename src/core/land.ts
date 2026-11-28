// Landbesitz (Kartenerweiterung): Die Karte ist 6.000 m × 4.000 m. Die Grundkarte (die mittleren
// 4.000 m) gehört dem Spieler von Anfang an; links und rechts davon liegt je ein Streifen von 1.000 m, der in Blöcken von
// 1.000 m × 1.000 m gekauft wird (je Seite vier Blöcke, vom Gipfel bis zum Tal). Gebaut und geformt werden darf nur auf
// eigenem Land; nicht gekauftes Land ist sichtbar und mit der Kamera erreichbar. Reine Regeln, ohne Three.js und DOM.
// Der Preis eines Blocks hängt vom Gelände ab und steht in src/resort/land.ts.
import type { Vec2 } from './state';
import { TERRAIN_BASE_WIDTH, TERRAIN_HALF_DEPTH, TERRAIN_HALF_WIDTH, TERRAIN_MAP_DEPTH, TERRAIN_MAP_WIDTH } from './terrain-edits';

/** Kantenlänge eines Blocks in Metern. */
export const LAND_BLOCK_SIZE = 1000;
/** Blöcke je Achse: x (Spalten, von links nach rechts) und z (Reihen, vom Gipfel zum Tal). */
export const LAND_COLS = TERRAIN_MAP_WIDTH / LAND_BLOCK_SIZE;
export const LAND_ROWS = TERRAIN_MAP_DEPTH / LAND_BLOCK_SIZE;
/** Spalten der Grundkarte (einschließlich): sie gehören von Anfang an dazu. */
export const LAND_BASE_FIRST_COL = (LAND_COLS - TERRAIN_BASE_WIDTH / LAND_BLOCK_SIZE) / 2;
export const LAND_BASE_LAST_COL = LAND_BASE_FIRST_COL + TERRAIN_BASE_WIDTH / LAND_BLOCK_SIZE - 1;

const HALF_X = TERRAIN_HALF_WIDTH;
const HALF_Z = TERRAIN_HALF_DEPTH;
const BASE_HALF = TERRAIN_BASE_WIDTH / 2;

/** Gekaufte Blöcke im Zustand (`GameState.land`). Die Grundkarte steht nicht darin, sie gehört immer dazu. */
export interface LandState {
  /** Ids der gekauften Blöcke (`"spalte,reihe"`), in Kaufreihenfolge. */
  blocks: string[];
}

export interface LandBlock {
  /** Spalte 0 .. LAND_COLS − 1 (0 = ganz links) und Reihe 0 .. LAND_ROWS − 1 (0 = oben am Gipfel). */
  cx: number;
  rz: number;
}

export interface LandRect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export function createLand(): LandState {
  return { blocks: [] };
}

export function blockId(cx: number, rz: number): string {
  return `${cx},${rz}`;
}

/** Block aus der Id; null bei ungültiger Id oder außerhalb des Blockrasters. */
export function parseBlockId(id: string): LandBlock | null {
  const match = /^(\d+),(\d+)$/.exec(id);
  if (!match) return null;
  const cx = Number(match[1]);
  const rz = Number(match[2]);
  if (cx >= LAND_COLS || rz >= LAND_ROWS || blockId(cx, rz) !== id) return null;
  return { cx, rz };
}

/** Gehört der Block zur Grundkarte (nicht käuflich)? */
export function isBaseBlock(cx: number, rz: number): boolean {
  return cx >= LAND_BASE_FIRST_COL && cx <= LAND_BASE_LAST_COL && rz >= 0 && rz < LAND_ROWS;
}

/** Rechteck eines Blocks in Metern. */
export function blockBounds(cx: number, rz: number): LandRect {
  return {
    x0: -HALF_X + cx * LAND_BLOCK_SIZE,
    z0: -HALF_Z + rz * LAND_BLOCK_SIZE,
    x1: -HALF_X + (cx + 1) * LAND_BLOCK_SIZE,
    z1: -HALF_Z + (rz + 1) * LAND_BLOCK_SIZE,
  };
}

/** Block, in dem der Punkt liegt (an einer Blockgrenze der höhere Index, am äußersten Kartenrand der letzte); null außerhalb der Karte. */
export function blockAtPoint(x: number, z: number): LandBlock | null {
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > HALF_X || Math.abs(z) > HALF_Z) return null;
  const cx = Math.min(LAND_COLS - 1, Math.floor((x + HALF_X) / LAND_BLOCK_SIZE));
  const rz = Math.min(LAND_ROWS - 1, Math.floor((z + HALF_Z) / LAND_BLOCK_SIZE));
  return { cx, rz };
}

/** Alle käuflichen Blöcke (außerhalb der Grundkarte), von links nach rechts und von oben nach unten. */
export function purchasableBlocks(): LandBlock[] {
  const blocks: LandBlock[] = [];
  for (let cx = 0; cx < LAND_COLS; cx++) {
    for (let rz = 0; rz < LAND_ROWS; rz++) if (!isBaseBlock(cx, rz)) blocks.push({ cx, rz });
  }
  return blocks;
}

/** Gehört der Block dem Spieler (Grundkarte oder gekauft)? */
export function ownsBlock(land: Pick<LandState, 'blocks'> | undefined, cx: number, rz: number): boolean {
  if (cx < 0 || rz < 0 || cx >= LAND_COLS || rz >= LAND_ROWS) return false;
  if (isBaseBlock(cx, rz)) return true;
  return land?.blocks.includes(blockId(cx, rz)) ?? false;
}

/** Gehört der Punkt dem Spieler? Außerhalb der Karte nie. Die Grenzen der Grundkarte zählen noch dazu. */
export function ownsPoint(land: Pick<LandState, 'blocks'> | undefined, x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > HALF_X || Math.abs(z) > HALF_Z) return false;
  if (Math.abs(x) <= BASE_HALF) return true;
  const block = blockAtPoint(x, z);
  return block !== null && ownsBlock(land, block.cx, block.rz);
}

/** Ablehnungsgrund der Bauregeln, wenn etwas auf nicht gekauftem Land stehen würde (außerhalb der Karte meldet die Geländeprüfung selbst). */
export const LAND_NOT_OWNED = 'Land noch nicht gekauft';

/** Liegt jeder Punkt der Liste auf eigenem Land? */
export function ownsAll(land: Pick<LandState, 'blocks'> | undefined, points: readonly Vec2[]): boolean {
  return points.every((p) => ownsPoint(land, p.x, p.z));
}

/**
 * Punkte entlang des Linienzugs, im Abstand von höchstens `spacing` Metern (Eckpunkte eingeschlossen), für die Prüfung von
 * Linien (Lifte, Pisten), die zwischen zwei Punkten fremdes Land queren könnten.
 */
export function sampleLine(points: readonly Vec2[], spacing = 40): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < points.length; i++) {
    const b = points[i];
    if (!b) continue;
    const a = points[i - 1];
    if (a) {
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / spacing));
      for (let s = 1; s < n; s++) out.push({ x: a.x + ((b.x - a.x) * s) / n, z: a.z + ((b.z - a.z) * s) / n });
    }
    out.push(b);
  }
  return out;
}

/** Punkte auf dem Kreis (Mittelpunkt `center`, Radius `radius`) und der Mittelpunkt selbst, für die Prüfung von Pinseln. */
export function sampleDisc(center: Vec2, radius: number, steps = 16): Vec2[] {
  const out: Vec2[] = [center];
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    out.push({ x: center.x + Math.cos(angle) * radius, z: center.z + Math.sin(angle) * radius });
  }
  return out;
}

/**
 * Darf der Block gekauft werden? Er muss zur Karte gehören, darf noch nicht dem Spieler gehören (Grundkarte oder schon
 * gekauft) und muss an eigenes Land grenzen (Kante an Kante, nicht nur an der Ecke). Mit Blöcken von 1.000 m und einer
 * Erweiterung von 1.000 m je Seite grenzt jeder käufliche Block an die Grundkarte; die Regel gilt für jedes Layout.
 */
export function evaluateLandPurchase(land: Pick<LandState, 'blocks'> | undefined, cx: number, rz: number): { ok: true } | { ok: false; reason: string } {
  if (!Number.isInteger(cx) || !Number.isInteger(rz) || cx < 0 || rz < 0 || cx >= LAND_COLS || rz >= LAND_ROWS) {
    return { ok: false, reason: 'Außerhalb der Karte' };
  }
  if (isBaseBlock(cx, rz)) return { ok: false, reason: 'Gehört schon zu deinem Land' };
  if (ownsBlock(land, cx, rz)) return { ok: false, reason: 'Schon gekauft' };
  if (!touchesOwned((x, z) => ownsBlock(land, x, z), cx, rz)) return { ok: false, reason: 'Grenzt nicht an dein Land' };
  return { ok: true };
}

/** Grenzt der Block (Kante an Kante, nicht nur an der Ecke) an einen Block, für den `owns` wahr ist? Unabhängig vom Kartenlayout. */
export function touchesOwned(owns: (cx: number, rz: number) => boolean, cx: number, rz: number): boolean {
  return owns(cx - 1, rz) || owns(cx + 1, rz) || owns(cx, rz - 1) || owns(cx, rz + 1);
}

/** Rechtecke des eigenen Landes: die Grundkarte und je gekaufter Block (für Nebel und Darstellung). */
export function ownedRects(land: Pick<LandState, 'blocks'> | undefined): LandRect[] {
  const rects: LandRect[] = [{ x0: -BASE_HALF, z0: -HALF_Z, x1: BASE_HALF, z1: HALF_Z }];
  for (const id of land?.blocks ?? []) {
    const block = parseBlockId(id);
    if (block && !isBaseBlock(block.cx, block.rz)) rects.push(blockBounds(block.cx, block.rz));
  }
  return rects;
}

/**
 * Kleinstes Spiel mit gekauften Blöcken: Id hinzufügen, wenn sie gültig ist und noch fehlt (ohne Prüfung der Nachbarschaft;
 * die macht `evaluateLandPurchase`).
 */
export function addBlock(land: LandState, cx: number, rz: number): void {
  const id = blockId(cx, rz);
  if (!land.blocks.includes(id)) land.blocks.push(id);
}

/** Name eines Blocks für Anzeigen: „Land links, oben“ (Reihe 0 liegt am Gipfel, die letzte im Tal). */
export function blockLabel(cx: number, rz: number): string {
  const side = cx < LAND_BASE_FIRST_COL ? 'links' : cx > LAND_BASE_LAST_COL ? 'rechts' : 'Mitte';
  const rows = ['am Gipfel', 'oben', 'unten', 'im Tal'];
  const row = rows[Math.min(rows.length - 1, Math.round((rz * (rows.length - 1)) / Math.max(1, LAND_ROWS - 1)))] ?? '';
  return `Land ${side}, ${row}`;
}

/** Umriss eines Blocks als geschlossener Linienzug (vier Ecken und zurück zum Anfang). */
export function blockOutline(cx: number, rz: number): Vec2[] {
  const b = blockBounds(cx, rz);
  return [
    { x: b.x0, z: b.z0 },
    { x: b.x1, z: b.z0 },
    { x: b.x1, z: b.z1 },
    { x: b.x0, z: b.z1 },
    { x: b.x0, z: b.z0 },
  ];
}
