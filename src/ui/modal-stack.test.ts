// Genau ein modales Fenster zugleich: öffnen schließt andere, verwaiste Abdunklungen verschwinden.
import { afterEach, describe, expect, it } from 'vitest';
import { beginModal, closeAllModals, isModalOpen, openModalCount, type ModalHost } from './modal-stack';

/** Abdunklung als Platzhalter; `removed` zeigt, ob sie aus dem Host entfernt wurde. */
function fakeBackdrop(host: FakeHost): { remove(): void; removed: boolean } {
  const node = {
    removed: false,
    remove(): void {
      node.removed = true;
      host.nodes.delete(node);
    },
  };
  return node;
}

class FakeHost implements ModalHost {
  readonly nodes = new Set<{ remove(): void; removed: boolean }>();
  querySelectorAll(): Iterable<{ remove(): void }> {
    return [...this.nodes];
  }
}

afterEach(() => {
  closeAllModals();
});

describe('Modal-Verwaltung', () => {
  it('ein neues Fenster schließt das offene (dessen Abbruch wird aufgerufen) und meldet sich selbst an', () => {
    const host = new FakeHost();
    const first = fakeBackdrop(host);
    host.nodes.add(first);
    let firstClosed = false;
    let endFirst = (): void => {};
    endFirst = beginModal(host, 'settings', first, () => {
      firstClosed = true;
      endFirst();
      first.remove();
    });
    expect(isModalOpen('settings')).toBe(true);

    const second = fakeBackdrop(host);
    const endSecond = beginModal(host, 'dialog', second, () => {});
    host.nodes.add(second);
    expect(firstClosed).toBe(true);
    expect(isModalOpen('settings')).toBe(false);
    expect(isModalOpen('dialog')).toBe(true);
    expect(openModalCount()).toBe(1);
    endSecond();
    expect(openModalCount()).toBe(0);
  });

  it('verwaiste Abdunklungen im Host werden entfernt, die eigene bleibt', () => {
    const host = new FakeHost();
    const orphan = fakeBackdrop(host);
    host.nodes.add(orphan);
    const own = fakeBackdrop(host);
    host.nodes.add(own);
    const end = beginModal(host, 'dialog', own, () => {});
    expect(orphan.removed).toBe(true);
    expect(own.removed).toBe(false);
    end();
  });

  it('nicht schließbare Fenster (Saisonende) bleiben offen; ein neues stapelt sich darauf', () => {
    const host = new FakeHost();
    const season = fakeBackdrop(host);
    host.nodes.add(season);
    const endSeason = beginModal(host, 'season-end', season, null);
    const dialog = fakeBackdrop(host);
    const endDialog = beginModal(host, 'dialog', dialog, () => {});
    host.nodes.add(dialog);
    expect(season.removed).toBe(false);
    expect(openModalCount()).toBe(2);
    endDialog();
    endSeason();
    expect(openModalCount()).toBe(0);
  });

  it('nach dem Abmelden ist die Art wieder frei (kein hängendes „schon offen“)', () => {
    const host = new FakeHost();
    const end = beginModal(host, 'settings', fakeBackdrop(host), () => {});
    expect(isModalOpen('settings')).toBe(true);
    end();
    expect(isModalOpen('settings')).toBe(false);
  });

  it('closeAllModals ruft die Abbrüche aller schließbaren Fenster auf', () => {
    const host = new FakeHost();
    let calls = 0;
    beginModal(host, 'help', fakeBackdrop(host), () => {
      calls++;
    });
    closeAllModals();
    expect(calls).toBe(1);
  });
});
