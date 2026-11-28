// Kartenerweiterung: Landbesitz, Blöcke, Kauf-Regeln, Speichern.
import { describe, expect, it } from 'vitest';
import {
  LAND_BASE_FIRST_COL,
  LAND_BASE_LAST_COL,
  LAND_BLOCK_SIZE,
  LAND_COLS,
  LAND_ROWS,
  addBlock,
  blockAtPoint,
  blockBounds,
  blockId,
  blockLabel,
  blockOutline,
  createLand,
  evaluateLandPurchase,
  isBaseBlock,
  ownedRects,
  ownsAll,
  ownsBlock,
  ownsPoint,
  parseBlockId,
  purchasableBlocks,
  sampleDisc,
  sampleLine,
  touchesOwned,
} from './land';
import { loadGame, parseSave, saveGame } from './save';
import { createInitialState } from './initial-state';
import { TERRAIN_BASE_WIDTH, TERRAIN_MAP_DEPTH, TERRAIN_MAP_WIDTH } from './terrain-edits';
import { createMemoryStore } from '../testing/helpers';

describe('Karte und Blöcke', () => {
  it('Karte 6.000 m × 4.000 m, Grundkarte 4.000 m in der Mitte, Blöcke zu 1.000 m', () => {
    expect(TERRAIN_MAP_WIDTH).toBe(6000);
    expect(TERRAIN_MAP_DEPTH).toBe(4000);
    expect(TERRAIN_BASE_WIDTH).toBe(4000);
    expect(LAND_BLOCK_SIZE).toBe(1000);
    expect(LAND_COLS).toBe(6);
    expect(LAND_ROWS).toBe(4);
    expect(LAND_BASE_FIRST_COL).toBe(1);
    expect(LAND_BASE_LAST_COL).toBe(4);
  });

  it('acht käufliche Blöcke: je Seite vier, vom Gipfel bis zum Tal', () => {
    const blocks = purchasableBlocks();
    expect(blocks).toHaveLength(8);
    expect(blocks.filter((b) => b.cx === 0)).toHaveLength(4);
    expect(blocks.filter((b) => b.cx === LAND_COLS - 1)).toHaveLength(4);
    for (const b of blocks) expect(isBaseBlock(b.cx, b.rz)).toBe(false);
    expect(isBaseBlock(2, 3)).toBe(true);
  });

  it('Block-Rechtecke schließen lückenlos an die Grundkarte an', () => {
    expect(blockBounds(0, 0)).toEqual({ x0: -3000, z0: -2000, x1: -2000, z1: -1000 });
    expect(blockBounds(5, 3)).toEqual({ x0: 2000, z0: 1000, x1: 3000, z1: 2000 });
    expect(blockBounds(1, 0).x0).toBe(blockBounds(0, 0).x1);
  });

  it('Id und Punktzuordnung', () => {
    expect(blockId(0, 3)).toBe('0,3');
    expect(parseBlockId('5,2')).toEqual({ cx: 5, rz: 2 });
    for (const bad of ['', '6,0', '0,4', '-1,0', '1.5,0', '01,0', 'a,b', '1,2,3']) expect(parseBlockId(bad)).toBeNull();
    expect(blockAtPoint(-2500, -1500)).toEqual({ cx: 0, rz: 0 });
    expect(blockAtPoint(2500, 1500)).toEqual({ cx: 5, rz: 3 });
    expect(blockAtPoint(3000, 2000)).toEqual({ cx: 5, rz: 3 });
    expect(blockAtPoint(0, 0)).toEqual({ cx: 3, rz: 2 });
    expect(blockAtPoint(3001, 0)).toBeNull();
    expect(blockAtPoint(0, -2001)).toBeNull();
    expect(blockAtPoint(Number.NaN, 0)).toBeNull();
  });

  it('Umriss und Name', () => {
    const outline = blockOutline(0, 0);
    expect(outline).toHaveLength(5);
    expect(outline[0]).toEqual(outline[4]);
    expect(blockLabel(0, 0)).toBe('Land links, am Gipfel');
    expect(blockLabel(5, 3)).toBe('Land rechts, im Tal');
  });
});

describe('Besitz', () => {
  it('die Grundkarte gehört von Anfang an dazu, die Erweiterung nicht', () => {
    const land = createLand();
    expect(ownsPoint(land, 0, 0)).toBe(true);
    expect(ownsPoint(land, -2000, -2000)).toBe(true);
    expect(ownsPoint(land, 2000, 2000)).toBe(true);
    expect(ownsPoint(land, -2000.5, 0)).toBe(false);
    expect(ownsPoint(land, 2500, 0)).toBe(false);
    expect(ownsPoint(land, 1e6, 0)).toBe(false);
    expect(ownsPoint(land, 0, 2500)).toBe(false);
    expect(ownsPoint(undefined, 0, 0)).toBe(true);
  });

  it('ein gekaufter Block gehört dazu, die Nachbarn nicht', () => {
    const land = createLand();
    addBlock(land, 0, 2);
    addBlock(land, 0, 2);
    expect(land.blocks).toEqual(['0,2']);
    expect(ownsPoint(land, -2500, 500)).toBe(true);
    expect(ownsPoint(land, -2500, -500)).toBe(false);
    expect(ownsPoint(land, -2500, 1500)).toBe(false);
    expect(ownsPoint(land, 2500, 500)).toBe(false);
    expect(ownsBlock(land, 0, 2)).toBe(true);
    expect(ownsBlock(land, 0, 1)).toBe(false);
    expect(ownsBlock(land, 9, 9)).toBe(false);
  });

  it('ownsAll und die Stichproben für Linien und Pinsel', () => {
    const land = createLand();
    expect(ownsAll(land, [{ x: 0, z: 0 }, { x: 1999, z: 10 }])).toBe(true);
    expect(ownsAll(land, [{ x: 0, z: 0 }, { x: 2001, z: 10 }])).toBe(false);
    // Eine Linie, deren Enden auf eigenem Land liegen, die aber dazwischen fremdes Land quert.
    addBlock(land, 0, 0);
    addBlock(land, 0, 2);
    const line = sampleLine([{ x: -2500, z: -1500 }, { x: -2500, z: 500 }]);
    expect(line.length).toBeGreaterThan(40);
    expect(ownsAll(land, [{ x: -2500, z: -1500 }, { x: -2500, z: 500 }])).toBe(true);
    expect(ownsAll(land, line)).toBe(false);
    const disc = sampleDisc({ x: -2010, z: 0 }, 40);
    expect(disc).toHaveLength(17);
    expect(ownsAll(createLand(), disc)).toBe(false);
  });

  it('ownedRects: Grundkarte plus gekaufte Blöcke', () => {
    const land = createLand();
    expect(ownedRects(land)).toEqual([{ x0: -2000, z0: -2000, x1: 2000, z1: 2000 }]);
    addBlock(land, 5, 1);
    expect(ownedRects(land)).toEqual([{ x0: -2000, z0: -2000, x1: 2000, z1: 2000 }, { x0: 2000, z0: -1000, x1: 3000, z1: 0 }]);
    land.blocks.push('kaputt', '2,2');
    expect(ownedRects(land)).toHaveLength(2);
  });
});

describe('Kauf-Regeln', () => {
  it('Grundkarte und schon Gekauftes lassen sich nicht kaufen', () => {
    const land = createLand();
    expect(evaluateLandPurchase(land, 2, 1)).toEqual({ ok: false, reason: 'Gehört schon zu deinem Land' });
    expect(evaluateLandPurchase(land, 0, 0)).toEqual({ ok: true });
    addBlock(land, 0, 0);
    expect(evaluateLandPurchase(land, 0, 0)).toEqual({ ok: false, reason: 'Schon gekauft' });
    expect(evaluateLandPurchase(land, 9, 0).ok).toBe(false);
    expect(evaluateLandPurchase(land, 0, 1.5).ok).toBe(false);
  });

  it('mit 1.000 m Erweiterung je Seite grenzt jeder käufliche Block an die Grundkarte', () => {
    for (const b of purchasableBlocks()) expect(evaluateLandPurchase(createLand(), b.cx, b.rz)).toEqual({ ok: true });
  });

  it('Nachbarschaft gilt für jedes Layout: Kante an Kante, nicht an der Ecke', () => {
    // Synthetisch: ein breiteres Land mit Besitz nur bei (2, 2).
    const owns = (cx: number, rz: number): boolean => cx === 2 && rz === 2;
    expect(touchesOwned(owns, 3, 2)).toBe(true);
    expect(touchesOwned(owns, 1, 2)).toBe(true);
    expect(touchesOwned(owns, 2, 1)).toBe(true);
    expect(touchesOwned(owns, 2, 3)).toBe(true);
    expect(touchesOwned(owns, 3, 3)).toBe(false);
    expect(touchesOwned(owns, 0, 0)).toBe(false);
    expect(touchesOwned(() => false, 2, 2)).toBe(false);
  });
});

describe('Speichern', () => {
  it('der Landbesitz geht durch Speichern und Laden', () => {
    const store = createMemoryStore();
    const state = createInitialState(7, { balance: 1, ticketPrice: 40 });
    expect(state.land).toEqual({ blocks: [] });
    addBlock(state.land, 5, 2);
    addBlock(state.land, 0, 0);
    saveGame(store, 's', 's', 'S', state, 0);
    const loaded = loadGame(store, 's');
    expect(loaded.ok && loaded.state.land).toEqual({ blocks: ['5,2', '0,0'] });
  });

  it('ein Spielstand ohne Landbesitz ist unvollständig', () => {
    const store = createMemoryStore();
    const state = createInitialState(7, { balance: 1, ticketPrice: 40 });
    saveGame(store, 's', 's', 'S', state, 0);
    const raw = store.getItem('ski-sim:save:s') ?? '';
    const broken = raw.replace('"land":{"blocks":[]}', '"land":3');
    expect(broken).not.toBe(raw);
    expect(parseSave(broken)).toEqual({ ok: false, reason: 'Spielstand ist unvollständig' });
  });
});
