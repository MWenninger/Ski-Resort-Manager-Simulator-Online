// Hinweis „Anfang ohne Anschluss“ in der Pisten-Vorschau.
import { describe, expect, it } from 'vitest';
import { connectionLinks } from '../core/connect';
import { startNote } from './tool-preview';

const lift = { id: 'l', bottom: { x: 0, z: 300 }, top: { x: 0, z: 0 } };
const other = { id: 'p', points: [{ x: 0, z: 0 }, { x: 0, z: 300 }] };

const note = (start: { x: number; z: number }, pistes = [other]) => {
  const state = { lifts: [lift], pistes };
  const world = { lifts: [lift], pistes: [...pistes, { id: 'vorschau', points: [start] }] };
  const links = connectionLinks(world).filter((link) => link.fromId === 'vorschau' || link.toId === 'vorschau');
  return startNote(state, start, links);
};

describe('startNote', () => {
  it('schweigt an der Bergstation und neben einer Piste', () => {
    expect(note({ x: 5, z: 5 })).toBeNull();
    expect(note({ x: 20, z: 200 })).toBeNull();
  });

  it('warnt weit weg von allem, mit dem Radius aus den Spielwerten', () => {
    expect(note({ x: 900, z: 900 })).toMatch(/Anfang ohne Anschluss: höchstens 80 m/);
  });

  it('schweigt ohne Lift', () => {
    expect(startNote({ lifts: [], pistes: [] }, { x: 900, z: 900 }, [])).toBeNull();
  });
});
