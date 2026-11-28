import { describe, expect, it } from 'vitest';
import { boxesOverlap, chooseVisibleLabels, labelBox, LABEL_PRIORITY, LIFT_LEVEL_BONUS } from './label-layout';

const box = (id: string, priority: number, x: number, y: number, depth = 100) => labelBox(id, priority, depth, x, y, 60, 20);

describe('Label-Aufteilung', () => {
  it('Rechteck steht mit dem unteren Rand mittig über dem Anker', () => {
    expect(labelBox('a', 1, 0, 100, 50, 60, 20)).toMatchObject({ left: 70, right: 130, top: 30, bottom: 50 });
  });

  it('erkennt Überdeckung und den Mindestabstand', () => {
    expect(boxesOverlap(box('a', 1, 100, 100), box('b', 1, 110, 100))).toBe(true);
    expect(boxesOverlap(box('a', 1, 100, 100), box('b', 1, 160, 100), 0)).toBe(false);
    expect(boxesOverlap(box('a', 1, 100, 100), box('b', 1, 163, 100), 3)).toBe(false);
    expect(boxesOverlap(box('a', 1, 100, 100), box('b', 1, 162, 100), 3)).toBe(true);
  });

  it('lässt getrennte Labels alle sichtbar', () => {
    const shown = chooseVisibleLabels([box('a', 100, 100, 100), box('b', 100, 400, 100)]);
    expect([...shown].sort()).toEqual(['a', 'b']);
  });

  it('Überlast schlägt Parkplatz schlägt Lift', () => {
    const boxes = [box('lift', LABEL_PRIORITY.lift + LIFT_LEVEL_BONUS.high, 100, 100), box('park', LABEL_PRIORITY.parking, 105, 100), box('over', LABEL_PRIORITY.overload, 110, 100)];
    expect([...chooseVisibleLabels(boxes)]).toEqual(['over']);
    expect([...chooseVisibleLabels(boxes.slice(0, 2))]).toEqual(['park']);
  });

  it('bei gleichem Vorrang bleibt das schon sichtbare, sonst das nähere', () => {
    const a = box('a', 100, 100, 100, 500);
    const b = box('b', 100, 105, 100, 200);
    expect([...chooseVisibleLabels([a, b])]).toEqual(['b']);
    expect([...chooseVisibleLabels([a, b], new Set(['a']))]).toEqual(['a']);
  });

  it('entscheidet unabhängig von der Reihenfolge der Eingabe', () => {
    const boxes = [box('a', 100, 100, 100, 100), box('b', 100, 105, 100, 100), box('c', 100, 300, 100, 100)];
    const x = [...chooseVisibleLabels(boxes)].sort();
    const y = [...chooseVisibleLabels([...boxes].reverse())].sort();
    expect(x).toEqual(y);
    expect(x).toEqual(['a', 'c']);
  });
});
