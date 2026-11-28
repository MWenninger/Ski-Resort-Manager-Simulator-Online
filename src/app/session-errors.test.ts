import { describe, expect, it } from 'vitest';
import { decideAutosaveNotice, runTeardown, sessionStartErrorText, updateViews } from './session-errors';

describe('decideAutosaveNotice', () => {
  it('meldet den ersten Fehlschlag', () => {
    expect(decideAutosaveNotice(false, false)).toEqual({ notify: true, notified: true });
  });
  it('meldet weitere Fehlschläge nicht noch einmal', () => {
    expect(decideAutosaveNotice(false, true)).toEqual({ notify: false, notified: true });
  });
  it('meldet bei Erfolg nichts und setzt die Merkung zurück', () => {
    expect(decideAutosaveNotice(true, true)).toEqual({ notify: false, notified: false });
    expect(decideAutosaveNotice(true, false)).toEqual({ notify: false, notified: false });
  });
  it('meldet nach einem Erfolg einen neuen Fehlschlag wieder', () => {
    const afterOk = decideAutosaveNotice(true, true);
    expect(decideAutosaveNotice(false, afterOk.notified).notify).toBe(true);
  });
});

describe('sessionStartErrorText', () => {
  it('nennt die Ursache, wenn es eine gibt', () => {
    expect(sessionStartErrorText(new Error('kaputt'))).toContain('kaputt');
  });
  it('kommt auch ohne Error-Objekt aus', () => {
    expect(sessionStartErrorText('x')).toMatch(/Hauptmenü/);
  });
});

describe('runTeardown', () => {
  it('führt alle Schritte in Reihenfolge aus und überspringt leere Einträge', () => {
    const log: string[] = [];
    const errors = runTeardown([() => log.push('a'), null, undefined, () => log.push('b')]);
    expect(log).toEqual(['a', 'b']);
    expect(errors).toEqual([]);
  });
  it('führt die übrigen Schritte auch aus, wenn einer wirft, und meldet den Fehler', () => {
    const log: string[] = [];
    const boom = new Error('kaputt');
    const errors = runTeardown([
      () => log.push('a'),
      () => {
        throw boom;
      },
      () => log.push('c'),
    ]);
    expect(log).toEqual(['a', 'c']);
    expect(errors).toEqual([boom]);
  });
});

describe('updateViews', () => {
  const view = (log: string[], name: string, fail = false) => ({
    update: () => {
      log.push(name);
      if (fail) throw new Error(name);
    },
  });

  it('ruft alle Ansichten in Reihenfolge auf', () => {
    const log: string[] = [];
    updateViews([view(log, 'a'), view(log, 'b')], 0.1, new Set(), () => log.push('gemeldet'));
    expect(log).toEqual(['a', 'b']);
  });

  it('wirft eine Ansicht, laufen die übrigen weiter, und es wird einmal gemeldet', () => {
    const log: string[] = [];
    const failed = new Set<{ update(frameSeconds: number): void }>();
    const views = [view(log, 'a'), view(log, 'kaputt', true), view(log, 'c')];
    updateViews(views, 0.1, failed, () => log.push('gemeldet'));
    updateViews(views, 0.1, failed, () => log.push('gemeldet'));
    expect(log).toEqual(['a', 'kaputt', 'gemeldet', 'c', 'a', 'kaputt', 'c']);
    expect(failed.size).toBe(1);
  });
});
