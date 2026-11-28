import { describe, expect, it } from 'vitest';
import { closeOpenPanel, panelOpened, registerPanel } from './panel-manager';

function fake(): { root: HTMLElement; closed: number } {
  const state = { root: { hidden: false } as HTMLElement, closed: 0 };
  return state;
}

describe('Fenster-Verwalter', () => {
  it('schließt beim Öffnen nur die anderen offenen Fenster', () => {
    const a = fake();
    const b = fake();
    const c = fake();
    c.root.hidden = true;
    const ids = ['day', 'loan', 'pisteTypes'] as const;
    const offs = [a, b, c].map((p, i) => registerPanel(ids[i] ?? 'day', p.root, () => { p.closed++; p.root.hidden = true; }));
    panelOpened(a.root);
    expect([a.closed, b.closed, c.closed]).toEqual([0, 1, 0]);
    expect(b.root.hidden).toBe(true);
    for (const off of offs) off();
    panelOpened(a.root);
    expect(a.closed).toBe(0);
  });

  it('closeOpenPanel schließt das offene Fenster und meldet, ob eines offen war', () => {
    const a = fake();
    const b = fake();
    b.root.hidden = true;
    const offs = [a, b].map((p, i) => registerPanel(i === 0 ? 'day' : 'info', p.root, () => { p.closed++; p.root.hidden = true; }));
    expect(closeOpenPanel()).toBe(true);
    expect([a.closed, b.closed]).toEqual([1, 0]);
    expect(closeOpenPanel()).toBe(false);
    for (const off of offs) off();
  });

  it('ein Fenster aus der anderen Spalte (Info rechts) wird beim Öffnen einer linken Bilanz ebenfalls geschlossen', () => {
    const info = fake();
    const day = fake();
    const offs = [
      registerPanel('info', info.root, () => { info.closed++; info.root.hidden = true; }),
      registerPanel('day', day.root, () => { day.closed++; day.root.hidden = true; }),
    ];
    panelOpened(day.root);
    expect([info.closed, day.closed]).toEqual([1, 0]);
    for (const off of offs) off();
  });

  it('ein modaler Dialog schließt vorher alle offenen Fenster (closeOpenPanel) und lässt geschlossene in Ruhe', () => {
    const open = [fake(), fake()];
    const shut = fake();
    shut.root.hidden = true;
    const ids = ['loan', 'pisteTypes', 'info'] as const;
    const offs = [...open, shut].map((p, i) => registerPanel(ids[i] ?? 'day', p.root, () => { p.closed++; p.root.hidden = true; }));
    expect(closeOpenPanel()).toBe(true);
    expect([open[0]?.closed, open[1]?.closed, shut.closed]).toEqual([1, 1, 0]);
    expect(closeOpenPanel()).toBe(false);
    for (const off of offs) off();
  });
});
