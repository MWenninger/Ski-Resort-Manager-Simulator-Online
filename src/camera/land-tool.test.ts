// Werkzeug „Land kaufen“: Vorschau (Block, Preis, Grund) und Klick.
import { describe, expect, it } from 'vitest';
import { formatMoney } from '../app/format';
import { blockOutline } from '../core/land';
import { createSharedTestGame } from '../testing/test-resort';
import { landPrice } from '../resort/land';
import { ToolController } from './tool-machine';

describe('Werkzeug Land kaufen', () => {
  it('ohne Zeiger über dem Gelände: Hinweistext und die acht käuflichen Blöcke gestrichelt', () => {
    const { game } = createSharedTestGame();
    const tool = new ToolController(game);
    tool.setTool('land');
    const preview = tool.preview();
    expect(preview.tool).toBe('land');
    expect(preview.status).toBe('neutral');
    expect(preview.reach).toHaveLength(8);
    expect(preview.reach[0]).toEqual(blockOutline(0, 0));
  });

  it('Vorschau über einem Block zeigt Name, Preis und den Umriss in der Prüffarbe', () => {
    const { game, terrain } = createSharedTestGame();
    const tool = new ToolController(game);
    tool.setTool('land');
    tool.hover({ x: -2500, z: 1500 });
    const preview = tool.preview();
    expect(preview.status).toBe('valid');
    expect(preview.text).toBe(`Land links, im Tal · ${formatMoney(landPrice(terrain, 0, 3))}`);
    expect(preview.hint).toBe('Klick kauft den Block');
    expect(preview.command).toEqual({ type: 'buyLand', blockId: '0,3' });
    expect(preview.path).toEqual(blockOutline(0, 3));
  });

  it('Klick kauft; danach zeigt die Vorschau „gehört dir“, und es bleiben sieben gestrichelte Blöcke', () => {
    const { game } = createSharedTestGame();
    const tool = new ToolController(game);
    tool.setTool('land');
    const outcome = tool.click({ x: -2500, z: 1500 });
    expect(outcome.kind).toBe('built');
    expect(game.state.land.blocks).toEqual(['0,3']);
    tool.hover({ x: -2500, z: 1500 });
    const preview = tool.preview();
    expect(preview.text).toContain('gehört dir');
    expect(preview.reach).toHaveLength(7);
  });

  it('Grundkarte: gehört dir; zu wenig Geld und Außerhalb werden abgelehnt', () => {
    const rich = createSharedTestGame().game;
    const tool = new ToolController(rich);
    tool.setTool('land');
    tool.hover({ x: 0, z: 0 });
    expect(tool.preview().text).toContain('gehört dir');
    expect(tool.click({ x: 0, z: 0 })).toEqual({ kind: 'rejected', reason: 'Gehört schon zu deinem Land' });
    expect(tool.click({ x: 1e6, z: 0 })).toEqual({ kind: 'rejected', reason: 'Außerhalb der Karte' });

    const poor = createSharedTestGame(1000).game;
    const poorTool = new ToolController(poor);
    poorTool.setTool('land');
    poorTool.hover({ x: 2500, z: 0 });
    const preview = poorTool.preview();
    expect(preview.status).toBe('invalid');
    expect(preview.text).toContain('Nicht genug Geld');
    expect(poorTool.click({ x: 2500, z: 0 })).toEqual({ kind: 'rejected', reason: expect.stringMatching(/^Nicht genug Geld/) });
  });

  it('Mittelstation einer Gondel auf nicht gekauftem Land: die Vorschau lehnt schon dort ab', () => {
    const { game } = createSharedTestGame();
    const tool = new ToolController(game);
    tool.setLiftOptions({ type: 'gondola', middle: true });
    tool.setTool('lift');
    expect(tool.click({ x: -1900, z: 1300 }).kind).toBe('progress');
    tool.hover({ x: -2500, z: 1000 });
    const preview = tool.preview();
    expect(preview.status).toBe('invalid');
    expect(preview.text).toBe('Land noch nicht gekauft');
  });
});
