import { describe, expect, it } from 'vitest';
import { pisteHint } from './piste-picker';

describe('Pisten-Fenster: Bedienhinweis', () => {
  it('Freihand zeigt seinen Hinweis auch ohne „Automatisch andocken“', () => {
    expect(pisteHint({ width: 30, drawMode: 'freehand', snap: false }, false)).toBe('Maustaste halten und ziehen, loslassen baut');
  });
  it('Klick-Modus: Abzweig-Hinweis nur mit Andocken; beim Bearbeiten keiner', () => {
    expect(pisteHint({ width: 30, drawMode: 'click', snap: true }, false)).toBe('Anfang auf einer Piste setzen: Abzweig');
    expect(pisteHint({ width: 30, drawMode: 'click', snap: false }, false)).toBeNull();
    expect(pisteHint({ width: 30, drawMode: 'freehand', snap: false }, true)).toBeNull();
  });
});
