// SyncSet: anlegen, ersetzen, entfernen, Terraforming-Neuzeichnen und Freigabe-Zählung.
import { describe, expect, it } from 'vitest';
import { SyncSet } from './sync-set';

interface Item {
  id: string;
  kind: string;
  x?: number;
}
interface Visual {
  kind: string;
  disposed: number;
  dispose(): void;
}

function make() {
  const attached: Visual[] = [];
  const set = new SyncSet<Item, Visual>({
    create: (item) => {
      const v: Visual = {
        kind: item.kind,
        disposed: 0,
        dispose() {
          v.disposed++;
        },
      };
      return v;
    },
    attach: (v) => attached.push(v),
    isStale: (item, v) => v.kind !== item.kind,
  });
  return { set, attached };
}

describe('SyncSet', () => {
  it('legt neue Objekte genau einmal an und hängt sie an', () => {
    const { set, attached } = make();
    const items = [{ id: 'a', kind: 'x' }, { id: 'b', kind: 'x' }];
    set.sync(items);
    set.sync(items);
    expect(set.size).toBe(2);
    expect(attached.length).toBe(2);
  });

  it('gibt entfernte Objekte genau einmal frei', () => {
    const { set } = make();
    set.sync([{ id: 'a', kind: 'x' }, { id: 'b', kind: 'x' }]);
    const a = set.get('a')!;
    set.sync([{ id: 'b', kind: 'x' }]);
    set.sync([{ id: 'b', kind: 'x' }]);
    expect(a.disposed).toBe(1);
    expect(set.size).toBe(1);
    expect(set.disposed).toBe(1);
  });

  it('ersetzt überholte Objekte (anderer Typ)', () => {
    const { set, attached } = make();
    set.sync([{ id: 'a', kind: 'x' }]);
    const first = set.get('a')!;
    set.sync([{ id: 'a', kind: 'y' }]);
    expect(first.disposed).toBe(1);
    expect(set.get('a')).not.toBe(first);
    expect(set.get('a')!.kind).toBe('y');
    expect(attached.length).toBe(2);
  });

  it('redrawTouched gibt nur Anlagen frei, deren Umriss den Bereich samt Rand berührt', () => {
    const { set } = make();
    const items = [{ id: 'near', kind: 'x', x: 10 }, { id: 'far', kind: 'x', x: 500 }];
    set.sync(items);
    const far = set.get('far')!;
    set.redrawTouched(items, [{ x0: 0, z0: 0, x1: 20, z1: 20 }], (i) => [{ x: i.x!, z: 0 }], () => 5);
    expect(set.get('near')).toBeUndefined();
    expect(far.disposed).toBe(0);
    set.sync(items);
    expect(set.size).toBe(2);
  });

  it('disposeAll leert die Menge und zählt jede Freigabe', () => {
    const { set } = make();
    set.sync([{ id: 'a', kind: 'x' }, { id: 'b', kind: 'x' }]);
    set.disposeAll();
    expect(set.size).toBe(0);
    expect(set.disposed).toBe(2);
  });
});
