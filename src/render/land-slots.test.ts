// Der Shader hat feste Plätze für die Rechtecke des eigenen Landes; sie müssen für jedes Kartenlayout reichen.
import { describe, expect, it } from 'vitest';
import { addBlock, createLand, ownedRects, purchasableBlocks } from '../core/land';
import { LAND_RECT_SLOTS } from './atmosphere-model';

describe('Land im Shader (LAND_RECT_SLOTS)', () => {
  it('die Plätze sind die Grundkarte plus alle käuflichen Blöcke', () => {
    expect(LAND_RECT_SLOTS).toBe(1 + purchasableBlocks().length);
  });

  it('sind alle käuflichen Blöcke gekauft, passen alle Rechtecke in die Plätze', () => {
    const land = createLand();
    for (const block of purchasableBlocks()) addBlock(land, block.cx, block.rz);
    const rects = ownedRects(land);
    expect(rects).toHaveLength(LAND_RECT_SLOTS);
    expect(rects.length).toBeLessThanOrEqual(LAND_RECT_SLOTS);
  });
});
