import { describe, expect, it } from 'vitest';
import { scaleLensRatios } from './lens-model';
import {
  chaseCanvasRatio,
  GOVERNOR_LEVELS,
  GOVERNOR_START_LEVEL,
  createGovernor,
  governorScale,
  restartGovernor,
  stepGovernor,
} from './resolution-governor';

/** Lässt `seconds` lang Bilder mit dem Abstand `ms` laufen. */
function run(g: ReturnType<typeof createGovernor>, ms: number, seconds: number): void {
  for (let t = 0; t < seconds * 1000; t += ms) stepGovernor(g, ms);
}

describe('Auflösungsregler der Ich-Sicht', () => {
  it('startet mittel, wird bei 18 Bildern/s schnell gröber bis zur gröbsten Stufe', () => {
    const g = createGovernor();
    expect(g.level).toBe(GOVERNOR_START_LEVEL);
    run(g, 1000 / 18, 2);
    expect(g.level).toBeGreaterThan(GOVERNOR_START_LEVEL);
    run(g, 1000 / 18, 10);
    expect(g.level).toBe(GOVERNOR_LEVELS.length - 1);
  });

  it('wird bei reichlich Luft (60 Bilder/s) feiner bis zur vollen Auflösung', () => {
    const g = createGovernor();
    run(g, 1000 / 60, 20);
    expect(governorScale(g)).toBe(1);
  });

  it('bleibt in einem Bereich zwischen 45 und 56 Bildern/s stehen', () => {
    const g = createGovernor();
    run(g, 1000 / 50, 30);
    expect(g.level).toBe(GOVERNOR_START_LEVEL);
  });

  it('springt nicht ständig: nach einem Fehlversuch nach oben wartet er länger', () => {
    const g = createGovernor();
    // Feine Stufe zu langsam (40 Bilder/s), gröbere schnell genug (60): Regler pendelt, aber immer seltener.
    let changes = 0;
    let previous = g.level;
    for (let i = 0; i < 60 * 60; i++) {
      stepGovernor(g, g.level <= 1 ? 25 : 1000 / 60);
      if (g.level !== previous) changes++;
      previous = g.level;
    }
    expect(changes).toBeLessThan(16);
  });

  it('übergeht Pausen und Hintergrund-Bilder; nach dem Neustart erst Aufwärmzeit', () => {
    const g = createGovernor();
    for (let i = 0; i < 20; i++) stepGovernor(g, 1000);
    expect(g.level).toBe(GOVERNOR_START_LEVEL);
    restartGovernor(g);
    stepGovernor(g, 100);
    expect(g.level).toBe(GOVERNOR_START_LEVEL);
  });

  it('scaleLensRatios: Zeichenfläche nie unter 1, Zwischenpuffer nie gröber als die Fläche, Faktor 1 unverändert', () => {
    const full = { canvas: 2, scene: 2.25 };
    expect(scaleLensRatios(full, 1)).toEqual(full);
    expect(scaleLensRatios(full, 0.75)).toEqual({ canvas: 1.5, scene: 1.75 });
    const low = scaleLensRatios(full, 0.4);
    expect(low.canvas).toBe(1);
    expect(low.scene).toBe(1);
  });
});

describe('Auflösung der Verfolgersicht im Fahrmodus', () => {
  it('Profil mal Faktor, nie unter 1 und nie über dem Profil', () => {
    expect(chaseCanvasRatio(1.5, 1)).toBe(1.5);
    expect(chaseCanvasRatio(1.5, 0.75)).toBeCloseTo(1.125, 9);
    expect(chaseCanvasRatio(1.5, 0.4)).toBe(1);
    expect(chaseCanvasRatio(1, 0.5)).toBe(1);
    expect(chaseCanvasRatio(1.25, 2)).toBe(1.25);
  });
});
