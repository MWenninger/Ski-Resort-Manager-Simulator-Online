// Rückfragen vor teurem Abriss und Landkauf: Schwelle, Texte und der Ablauf in der Werkzeug-Maschine.
import { describe, expect, it } from 'vitest';
import { formatMoney } from '../app/format';
import type { Command, CommandResult, Quote } from '../core/commands';
import { createFixtureState } from '../core/testing/fixture';
import { DEMOLISH_CONFIRM_REFUND, demolishConfirmRequest, demolishNeedsConfirm, landConfirmRequest } from './confirm';
import { ToolController } from './tool-machine';
import type { ToolHost } from './tool-preview';

function createHost(quoteFor: (command: Command) => Quote): ToolHost & { executed: Command[] } {
  const executed: Command[] = [];
  return {
    state: createFixtureState(),
    executed,
    quote: quoteFor,
    execute(command): CommandResult {
      const quote = quoteFor(command);
      if (!quote.ok) return { ok: false, reason: quote.reason ?? 'Nicht möglich' };
      executed.push(command);
      return { ok: true, id: 'neu-9' };
    },
  };
}

describe('Entscheidung „braucht Rückfrage“', () => {
  it('fragt genau ab der Schwelle', () => {
    expect(demolishNeedsConfirm(DEMOLISH_CONFIRM_REFUND - 1)).toBe(false);
    expect(demolishNeedsConfirm(DEMOLISH_CONFIRM_REFUND)).toBe(true);
    expect(demolishNeedsConfirm(0)).toBe(false);
  });

  it('Texte nennen Namen, Betrag und „nicht rückgängig“', () => {
    const demolish = demolishConfirmRequest({ name: 'Gondelbahn 2' }, 45_000);
    expect(demolish.title).toBe('Gondelbahn 2 abreißen?');
    expect(demolish.text).toContain(formatMoney(45_000));
    expect(demolish.text).toContain('nicht rückgängig');
    expect(demolish.danger).toBe(true);
    const land = landConfirmRequest('0,3', 200_000);
    expect(land.text).toBe(`Land links, im Tal: Block kaufen für ${formatMoney(200_000)}? Nicht umkehrbar.`);
    expect(land.confirmLabel).toBe('Kaufen');
  });
});

describe('Werkzeug-Maschine mit Rückfragen', () => {
  const refundQuote = (refund: number) => (command: Command): Quote => (command.type === 'demolish' ? { ok: true, cost: -refund } : { ok: true, cost: 0 });

  it('teurer Abriss: erst die Rückfrage, ausgeführt wird erst nach „confirmed“', () => {
    const host = createHost(refundQuote(DEMOLISH_CONFIRM_REFUND));
    const tools = new ToolController(host);
    tools.setConfirmations(true);
    tools.setTool('demolish');
    const outcome = tools.click({ x: 3, z: 50 });
    expect(outcome.kind).toBe('confirm');
    expect(host.executed).toHaveLength(0);
    if (outcome.kind !== 'confirm') return;
    expect(outcome.request.title).toContain('Sessellift 1');
    expect(tools.confirmed(outcome).kind).toBe('demolished');
    expect(host.executed).toEqual([{ type: 'demolish', targetId: 'lift-1' }]);
  });

  it('billiger Abriss geht mit einem Klick, ohne Rückfrage-Schalter auch der teure', () => {
    const cheap = createHost(refundQuote(DEMOLISH_CONFIRM_REFUND - 1));
    const a = new ToolController(cheap);
    a.setConfirmations(true);
    a.setTool('demolish');
    expect(a.click({ x: 3, z: 50 }).kind).toBe('demolished');
    const dear = createHost(refundQuote(1_000_000));
    const b = new ToolController(dear);
    b.setTool('demolish');
    expect(b.click({ x: 3, z: 50 }).kind).toBe('demolished');
  });

  it('Landkauf: Rückfrage mit Preis; abgelehnter Kauf kommt ohne Rückfrage als Ablehnung', () => {
    const host = createHost((command) => (command.type === 'buyLand' ? { ok: true, cost: 120_000 } : { ok: true, cost: 0 }));
    const tools = new ToolController(host);
    tools.setConfirmations(true);
    tools.setTool('land');
    const outcome = tools.click({ x: -2500, z: 1500 });
    expect(outcome.kind).toBe('confirm');
    expect(host.executed).toHaveLength(0);
    if (outcome.kind === 'confirm') {
      expect(outcome.request.text).toContain(formatMoney(120_000));
      expect(tools.confirmed(outcome).kind).toBe('built');
      expect(host.executed).toEqual([{ type: 'buyLand', blockId: '0,3' }]);
    }
    const poor = createHost((command) => (command.type === 'buyLand' ? { ok: false, cost: 0, reason: 'Nicht genug Geld' } : { ok: true, cost: 0 }));
    const poorTools = new ToolController(poor);
    poorTools.setConfirmations(true);
    poorTools.setTool('land');
    expect(poorTools.click({ x: -2500, z: 1500 })).toEqual({ kind: 'rejected', reason: 'Nicht genug Geld' });
  });
});
