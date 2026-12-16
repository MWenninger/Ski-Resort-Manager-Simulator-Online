// Textur-Atlas der Pistenausstattung, reine Aufteilung in Zellen ohne Zeichnen: eine Textur für alle Schilder, Wegweiser
// und das Netz, damit ein Zeichenaufruf genügt. Zelle 0 ist einfarbig weiß (Pfosten, Bretterrücken, Polster: die Farbe kommt aus
// den Scheitelpunktfarben), Zelle 1 das Netzmuster (durchsichtig zwischen den Maschen), danach je Piste drei Zellen: Schild
// (nur der Name), Wegweiser mit Pfeil nach links, Wegweiser mit Pfeil nach rechts. Gezeichnet wird in `piste-gear-render.ts`.
import type { Id } from '../core/state';

/** Größe einer Zelle in Pixeln (Seitenverhältnis 4 : 1, wie die Bretter) und Spalten des Atlas. */
export const CELL_WIDTH = 256;
export const CELL_HEIGHT = 64;
export const ATLAS_COLUMNS = 4;
/** Höchste Zeilenzahl: 64 × 64 = 4096 Pixel Höhe. */
export const ATLAS_MAX_ROWS = 64;
/** Höchste Zahl Pisten mit eigener Beschriftung (zwei Zellen sind fest, je Piste drei). */
export const ATLAS_MAX_PISTES = Math.floor((ATLAS_MAX_ROWS * ATLAS_COLUMNS - 2) / 3);

export type CellKind = 'solid' | 'net' | 'sign' | 'arrowLeft' | 'arrowRight';

/** Eine Zelle: Lage im Atlas in Pixeln (von links oben) und als Texturkoordinaten (v nach oben, wie `CanvasTexture`). */
export interface AtlasCell {
  readonly index: number;
  readonly kind: CellKind;
  readonly pisteId?: Id;
  readonly label?: string;
  readonly color?: number;
  /** Pixel links oben und Größe. */
  readonly px: number;
  readonly py: number;
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

export interface AtlasLayout {
  readonly width: number;
  readonly height: number;
  readonly cells: readonly AtlasCell[];
  readonly solid: AtlasCell;
  readonly net: AtlasCell;
  /** Zelle der Art `kind` für Piste `pisteId`; ohne Eintrag (zu viele Pisten) die einfarbige Zelle. */
  cellFor(kind: Exclude<CellKind, 'solid' | 'net'>, pisteId: Id): AtlasCell;
}

/** Beschriftung einer Piste im Atlas. */
export interface AtlasPiste {
  readonly id: Id;
  readonly label: string;
  readonly color: number;
}

/** Halbe Pixelbreite Einzug an den Zellrändern gegen Übersprechen der Nachbarzellen beim Filtern. */
const INSET_PIXELS = 1.5;

/** Legt die Zellen fest: zwei feste, dann je Piste (bis `ATLAS_MAX_PISTES`) drei. */
export function atlasLayout(pistes: readonly AtlasPiste[]): AtlasLayout {
  const used = pistes.slice(0, ATLAS_MAX_PISTES);
  const count = 2 + used.length * 3;
  const rows = Math.max(1, Math.ceil(count / ATLAS_COLUMNS));
  const width = ATLAS_COLUMNS * CELL_WIDTH;
  const height = rows * CELL_HEIGHT;
  const cells: AtlasCell[] = [];
  const add = (kind: CellKind, extra: { pisteId?: Id; label?: string; color?: number } = {}): AtlasCell => {
    const index = cells.length;
    const px = (index % ATLAS_COLUMNS) * CELL_WIDTH;
    const py = Math.floor(index / ATLAS_COLUMNS) * CELL_HEIGHT;
    const cell: AtlasCell = {
      index,
      kind,
      ...extra,
      px,
      py,
      u0: (px + INSET_PIXELS) / width,
      u1: (px + CELL_WIDTH - INSET_PIXELS) / width,
      v0: 1 - (py + CELL_HEIGHT - INSET_PIXELS) / height,
      v1: 1 - (py + INSET_PIXELS) / height,
    };
    cells.push(cell);
    return cell;
  };
  const solid = add('solid');
  const net = add('net');
  const byKey = new Map<string, AtlasCell>();
  for (const piste of used) {
    const extra = { pisteId: piste.id, label: piste.label, color: piste.color };
    byKey.set(`sign:${piste.id}`, add('sign', extra));
    byKey.set(`arrowLeft:${piste.id}`, add('arrowLeft', extra));
    byKey.set(`arrowRight:${piste.id}`, add('arrowRight', extra));
  }
  return {
    width,
    height,
    cells,
    solid,
    net,
    cellFor: (kind, pisteId) => byKey.get(`${kind}:${pisteId}`) ?? solid,
  };
}
