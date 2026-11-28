import type { Piste } from '../core/state';

/**
 * Formkennung einer Piste für die Darstellung: ändert sich, sobald die Punkte (neues Feld nach `editPiste`),
 * die Breite, die Schwierigkeit oder die Zustandsstufe wechseln. Statt einer linearen Prüfsumme über die Koordinaten
 * (kollidiert bei Verschiebungen wie (7k, −3k)) zählt die Identität des Punkte-Felds: der Handler ersetzt das Feld bei
 * jeder Bearbeitung, verändert es aber nie an Ort und Stelle.
 */
export function createPisteShapeKey(levelOf: (piste: Piste) => string | number): (piste: Piste) => string {
  const ids = new WeakMap<object, number>();
  let next = 0;
  return (piste) => {
    let points = ids.get(piste.points);
    if (points === undefined) {
      points = next++;
      ids.set(piste.points, points);
    }
    return `${points}:${piste.width}:${piste.points.length}:${piste.difficulty}:${levelOf(piste)}`;
  };
}
