import { describe, expect, it } from 'vitest';
import { ToolState } from '../app/view';
import { ToolController, type ToolHost } from '../camera/tool-machine';
import type { Command, CommandResult } from '../core/commands';
import { formatMoney } from '../app/format';
import { HUT_TYPES, hutSpec } from '../core/huts';
import { createFixtureState } from '../core/testing/fixture';
import { hutInfoRows } from './info-panel';
import { hutTypeDetails, stayText } from './hut-picker';

describe('Hütten-Auswahlfenster', () => {
  it('zeigt je Typ nur Kaufpreis und „Gewinn bis zu x € / Tag“', () => {
    const lodge = hutTypeDetails('lodge');
    expect(Object.keys(lodge).sort()).toEqual(['cost', 'profit']);
    expect(lodge.cost).toBe(formatMoney(150_000));
    expect(lodge.profit).toBe(`Gewinn bis zu ${formatMoney(10_400)} / Tag`);
    const summit = hutTypeDetails('summit');
    expect(summit.cost).toBe(formatMoney(600_000));
    expect(summit.profit).toBe(`Gewinn bis zu ${formatMoney(38_880)} / Tag`);
    for (const type of HUT_TYPES) {
      expect(hutTypeDetails(type).cost).toContain('€');
      expect(hutTypeDetails(type).profit).toMatch(/^Gewinn bis zu .*€ \/ Tag$/);
    }
    expect(stayText('lodge')).toBe('15–30 Min.');
    expect(stayText('summit')).toBe('30–45 Min.');
  });

  it('ToolState: Berghütte vorgewählt, Wechsel meldet sich, gleicher Typ ist still', () => {
    const tools = new ToolState();
    const seen: string[] = [];
    tools.onHutOptionsChange((o) => seen.push(o.type));
    expect(tools.hutOptions.type).toBe('lodge');
    tools.setHutOptions({ type: 'lodge' });
    tools.setHutOptions({ type: 'summit' });
    expect(tools.hutOptions.type).toBe('summit');
    expect(seen).toEqual(['summit']);
  });
});

describe('Info-Fenster: Hütte', () => {
  it('Berghütte: Belegung, Stufe, Betrieb und Gewinn-Richtwert je Stufe', () => {
    expect(hutInfoRows({ type: 'lodge', level: 1 }, 7)).toEqual([
      { label: 'Typ', value: 'Berghütte' },
      { label: 'Belegung', value: '7 / 40 Plätze', level: expect.any(String) },
      { label: 'Ausbaustufe', value: '1 von 3 (max. 120 Plätze)' },
      { label: 'Ausgabe je Gast', value: expect.stringContaining('15') },
      { label: 'Aufenthalt', value: '15–30 Min.' },
      { label: 'Betrieb', value: expect.stringContaining('300') },
      { label: 'Gewinn', value: expect.stringContaining('10.400') },
    ]);
    const level3 = hutInfoRows({ type: 'lodge', level: 3 }, 500);
    // Belegung wird auf die Plätze begrenzt.
    expect(level3.find((r) => r.label === 'Belegung')?.value).toBe('120 / 120 Plätze');
    expect(level3.find((r) => r.label === 'Ausbaustufe')?.value).toBe('3 von 3 (max. 120 Plätze)');
    expect(level3.find((r) => r.label === 'Betrieb')?.value).toContain('600');
  });

  it('Gipfelrestaurant: 120 Plätze, keine Ausbaustufe', () => {
    const rows = hutInfoRows({ type: 'summit', level: 1 }, 0);
    expect(rows.map((r) => r.label)).toEqual(['Typ', 'Belegung', 'Ausgabe je Gast', 'Aufenthalt', 'Betrieb', 'Gewinn']);
    expect(rows[1]?.value).toBe('0 / 120 Plätze');
    expect(rows[0]?.value).toBe('Gipfelrestaurant');
  });
});

describe('Hütten-Werkzeug mit Typ', () => {
  function host(): ToolHost & { executed: Command[] } {
    const executed: Command[] = [];
    return {
      state: createFixtureState(),
      executed,
      quote: (command) => ({ ok: true, cost: command.type === 'buildHut' ? hutSpec(command.hutType ?? 'lodge').cost : 0 }),
      execute(command): CommandResult {
        executed.push(command);
        return { ok: true, id: 'neu-9' };
      },
    };
  }

  it('Befehl und Vorschau tragen den gewählten Typ und dessen Preis', () => {
    const h = host();
    const tools = new ToolController(h);
    tools.setTool('hut');
    expect(tools.preview().text).toBe('Berghütte setzen');
    tools.setHutOptions({ type: 'summit' });
    expect(tools.preview().text).toBe('Gipfelrestaurant setzen');
    tools.hover({ x: 100, z: 0 });
    expect(tools.preview().text).toMatch(/^Gipfelrestaurant · .*600\.000/);
    tools.click({ x: 100, z: 0 });
    expect(h.executed[0]).toMatchObject({ type: 'buildHut', hutType: 'summit' });
  });
});
