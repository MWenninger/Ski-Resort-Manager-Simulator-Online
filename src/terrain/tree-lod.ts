// Detailstufen des Waldes: Vollmodell nah, Mittelmodell dahinter, Bildtafel fern.
// Reine Rechnung (kein three.js): Reichweiten der Stufen aus `treeNearRange`, Zuordnung eines Baums zu den Stufen (im Übergangsband steht
// er in zwei Stufen, der Shader blendet nach dem genauen Abstand, `tree-fade.ts`) und die Kachelung der Bäume, damit three.js nicht
// anliegende Kacheln (Hauptbild und Schattenkarte) aussortiert. Die Dreiecke je Stufe belegt `forest-lod.test.ts`.

/** Breite des (äußeren) Übergangsbands in Metern: Mittelmodell → Bildtafel. */
export const TREE_FADE_BAND = 150;
/** Breite des inneren Übergangsbands in Metern: Vollmodell → Mittelmodell (die Formen sind ähnlich, ein schmales Band genügt). */
export const TREE_FADE_BAND_INNER = 60;

/** Grenzen für die Verteilung auf die Meshes (als Quadrate): 3D-Modell bis `modelMaxSquared`, Bildtafel ab `billboardMinSquared`; `margin` = Kamerabewegung bis zur Neuverteilung. */
export function lodRanges(near: number, band: number, margin: number): { modelMaxSquared: number; billboardMinSquared: number } {
  const modelMax = near + band + margin;
  const billboardMin = Math.max(0, near - margin);
  return { modelMaxSquared: modelMax * modelMax, billboardMinSquared: billboardMin * billboardMin };
}

/**
 * Anteil von `treeNearRange`, bis zu dem die Bäume die volle Form haben (rund 43 Dreiecke); dahinter folgen das innere Übergangsband
 * und das Mittelmodell (rund 12 Dreiecke). Hoch 364 m, mittel 280 m, niedrig 196 m. Im Fahrmodus (Kamera 3 bis 10 m über dem Boden)
 * sind Bäume dahinter Silhouetten von weniger als 2,5 Grad Höhe, in der Strategieansicht (150 bis 800 m Höhe) liegt der Blickpunkt meist weiter weg.
 */
export const FULL_RANGE_SHARE = 0.28;

/**
 * Anteil von `treeNearRange`, bis zu dem das Mittelmodell steht (dahinter folgt das äußere Band `TREE_FADE_BAND` zur Bildtafel):
 * hoch 715 m, mittel 550 m, niedrig 385 m.
 */
export const MID_RANGE_SHARE = 0.55;

/** Reserve für die Kamerabewegung bis zur Neuverteilung (m), wie `TREE_LOD_MOVE` in `forest-render.ts`. */
export const TREE_LOD_MARGIN = 40;

/** Kachelgrößen (m): Vollmodelle klein (Schattenkarte), Mittelmodelle und Bildtafeln größer (W8b: wenige Zeichenaufrufe; Mittelmodelle werfen keinen Schatten). */
export const MODEL_TILE_SIZE = 400;
export const MID_TILE_SIZE = 800;
/** Meshes je Kachel und Stufe: je Baumart eines (Tanne, Fichte), Bildtafeln eines je Kachel. */
export const MESHES_PER_TILE = 2;
/** Bildtafel-Kacheln (G0: 1.200 statt 800 m, in der Ich-Sicht mit 125° Sichtfeld lagen 28 Kacheln im Bild; die fernen Bäume kosten dann etwa die Hälfte der Aufrufe). */
export const BILLBOARD_TILE_SIZE = 1200;

export interface TreeLodRanges {
  /** Ende der Nahzone der Vollmodelle: dort beginnt das innere Band. */
  fullEnd: number;
  /** Ende der Nahzone der Mittelmodelle: dort beginnt das äußere Band. */
  midEnd: number;
}

/** Reichweiten der Stufen für eine Qualitätsstufe (`treeNearRange`). */
export function treeLodRanges(nearRange: number): TreeLodRanges {
  return { fullEnd: nearRange * FULL_RANGE_SHARE, midEnd: nearRange * MID_RANGE_SHARE };
}

/** Grenzen der Verteilung als Quadrate der Abstände (Kamera → Baum). */
export interface TreeLodLimits {
  /** Vollmodell bis hier (Ende des inneren Bands plus Reserve). */
  fullMaxSquared: number;
  /** Mittelmodell von hier (Beginn des inneren Bands minus Reserve) ... */
  midMinSquared: number;
  /** ... bis hier (Ende des äußeren Bands plus Reserve). */
  midMaxSquared: number;
  /** Bildtafel ab hier (Beginn des äußeren Bands minus Reserve). */
  billboardMinSquared: number;
}

export function treeLodLimits(ranges: TreeLodRanges, margin: number = TREE_LOD_MARGIN): TreeLodLimits {
  const inner = lodRanges(ranges.fullEnd, TREE_FADE_BAND_INNER, margin);
  const outer = lodRanges(ranges.midEnd, TREE_FADE_BAND, margin);
  return {
    fullMaxSquared: inner.modelMaxSquared,
    midMinSquared: inner.billboardMinSquared,
    midMaxSquared: outer.modelMaxSquared,
    billboardMinSquared: outer.billboardMinSquared,
  };
}

/** In welchen Stufen ein Baum im Abstand² `d2` steht (im Band zwei, sonst eine). */
export interface TreeLodMembership {
  full: boolean;
  mid: boolean;
  billboard: boolean;
}

export function treeLodMembership(d2: number, limits: TreeLodLimits): TreeLodMembership {
  return {
    full: d2 < limits.fullMaxSquared,
    mid: d2 >= limits.midMinSquared && d2 < limits.midMaxSquared,
    billboard: d2 >= limits.billboardMinSquared,
  };
}

/** Kachelraster über die Karte (Mitte im Ursprung): Spalten, Zeilen und Index der Kachel eines Punkts. */
export interface TileLayout {
  size: number;
  cols: number;
  rows: number;
  /** Linker bzw. oberer Rand der Karte (x bzw. z der Kachel 0). */
  originX: number;
  originZ: number;
}

export function createTileLayout(width: number, depth: number, size: number): TileLayout {
  return { size, cols: Math.max(1, Math.ceil(width / size)), rows: Math.max(1, Math.ceil(depth / size)), originX: -width / 2, originZ: -depth / 2 };
}

/** Index der Kachel; Punkte außerhalb (Randbäume im Übergang) gehören zur nächsten Randkachel. */
export function tileIndexOf(layout: TileLayout, x: number, z: number): number {
  const col = Math.min(layout.cols - 1, Math.max(0, Math.floor((x - layout.originX) / layout.size)));
  const row = Math.min(layout.rows - 1, Math.max(0, Math.floor((z - layout.originZ) / layout.size)));
  return row * layout.cols + col;
}

/** Kleinster waagerechter Abstand² von (x, z) zum Rechteck der Kachel (0 innerhalb). */
export function tileDistanceSquared(layout: TileLayout, tile: number, x: number, z: number): number {
  const col = tile % layout.cols;
  const row = Math.floor(tile / layout.cols);
  const x0 = layout.originX + col * layout.size;
  const z0 = layout.originZ + row * layout.size;
  const dx = Math.max(x0 - x, 0, x - (x0 + layout.size));
  const dz = Math.max(z0 - z, 0, z - (z0 + layout.size));
  return dx * dx + dz * dz;
}

/** Größter waagerechter Abstand² von (x, z) zu einem Punkt des Kachelrechtecks. */
export function tileFarDistanceSquared(layout: TileLayout, tile: number, x: number, z: number): number {
  const col = tile % layout.cols;
  const row = Math.floor(tile / layout.cols);
  const x0 = layout.originX + col * layout.size;
  const z0 = layout.originZ + row * layout.size;
  const dx = Math.max(Math.abs(x - x0), Math.abs(x - (x0 + layout.size)));
  const dz = Math.max(Math.abs(z - z0), Math.abs(z - (z0 + layout.size)));
  return dx * dx + dz * dz;
}

/** Was eine Bildtafel-Kachel zeigt: nichts, alle ihre Bäume oder nur einen Teil (dann je Baum prüfen). */
export type TileCoverage = 'none' | 'all' | 'partial';

/**
 * Ob die Bäume einer Kachel (Höhen von `yMin` bis `yMax`) von der Kamera (cx, cy, cz) aus alle weiter weg liegen als `minSquared`
 * (`all`), alle näher (`none`) oder gemischt (`partial`). Rechnet dreidimensional: Wer nur waagerecht misst, hält eine Kachel
 * unter einer hohen Kamera fälschlich für „alles nah“ (der wahre Abstand ist größer als der waagerechte), und Bäume fielen aus Mittel- und Bildtafelstufe.
 */
export function tileCoverage(layout: TileLayout, tile: number, cx: number, cy: number, cz: number, yMin: number, yMax: number, minSquared: number): TileCoverage {
  const verticalGap = Math.max(yMin - cy, 0, cy - yMax);
  if (tileDistanceSquared(layout, tile, cx, cz) + verticalGap * verticalGap >= minSquared) return 'all';
  const verticalFar = Math.max(Math.abs(cy - yMin), Math.abs(cy - yMax));
  if (tileFarDistanceSquared(layout, tile, cx, cz) + verticalFar * verticalFar < minSquared) return 'none';
  return 'partial';
}

/** Bäume je Kachel (Zähl-Sortierung): `start[t]..start[t + 1]` in `order` sind die Baumnummern der Kachel `t`. */
export interface TileBuckets {
  start: Uint32Array;
  order: Uint32Array;
}

export function bucketTrees(layout: TileLayout, count: number, x: ArrayLike<number>, z: ArrayLike<number>): TileBuckets {
  const tiles = layout.cols * layout.rows;
  const start = new Uint32Array(tiles + 1);
  const tileOf = new Uint32Array(count);
  for (let k = 0; k < count; k++) {
    const t = tileIndexOf(layout, x[k]!, z[k]!);
    tileOf[k] = t;
    start[t + 1]!++;
  }
  for (let t = 0; t < tiles; t++) start[t + 1]! += start[t]!;
  const fill = start.slice(0, tiles);
  const order = new Uint32Array(count);
  for (let k = 0; k < count; k++) order[fill[tileOf[k]!]!++] = k;
  return { start, order };
}

/**
 * Obergrenze der Zeichenaufrufe der Bäume je Bild und Durchgang (Hauptbild oder eine Schattenkarte), wenn alle Kacheln sichtbar wären:
 * Vollmodelle je 400-m-Kachel im Umkreis der Vollstufe, Mittelmodelle je 800-m-Kachel im Umkreis der Mittelstufe (Bildtafeln nicht gezählt).
 * Nur Vollmodelle gehen in die Schattenpässe (`shadow`).
 */
export function treeDrawCallBound(nearRange: number, margin: number = TREE_LOD_MARGIN): { main: number; shadow: number } {
  const ranges = treeLodRanges(nearRange);
  const full = ranges.fullEnd + TREE_FADE_BAND_INNER + margin;
  const mid = ranges.midEnd + TREE_FADE_BAND + margin;
  // Ein Kreis vom Radius r trifft höchstens (2 * ceil(r / size) + 1)² Kacheln.
  const tilesWithin = (radius: number, size: number): number => (2 * Math.ceil(radius / size) + 1) ** 2;
  const fullCalls = tilesWithin(full, MODEL_TILE_SIZE) * MESHES_PER_TILE;
  const midCalls = tilesWithin(mid, MID_TILE_SIZE) * MESHES_PER_TILE;
  return { main: fullCalls + midCalls, shadow: fullCalls };
}
