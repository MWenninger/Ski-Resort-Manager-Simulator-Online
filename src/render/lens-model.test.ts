import { describe, expect, it } from 'vitest';
import {
  centerEquivalentAngle,
  centerMagnification,
  LENS_FRAGMENT_SHADER,
  LENS_MAX_CANVAS_RATIO,
  LENS_MAX_PIXEL_RATIO,
  LENS_STRENGTH_AT_MAX,
  LENS_STRENGTH_AT_MIN,
  lensPixelRatios,
  lensStrength,
  lensUniforms,
  paniniHalfWidth,
  paniniToRectilinear,
} from './lens-model';

describe('Weitwinkel-Linse (Panini) der Ich-Sicht', () => {
  it('Stärke wächst mit dem Sichtfeld zwischen den Enden', () => {
    expect(lensStrength(105)).toBeCloseTo(LENS_STRENGTH_AT_MIN, 9);
    expect(lensStrength(150)).toBeCloseTo(LENS_STRENGTH_AT_MAX, 9);
    expect(lensStrength(80)).toBeCloseTo(LENS_STRENGTH_AT_MIN, 9);
    expect(lensStrength(125)).toBeGreaterThan(lensStrength(110));
  });

  it('der Bildrand trifft genau den Rand des rechtwinkligen Bilds (Sichtfeld bleibt), die Mitte bleibt unverzerrt', () => {
    for (const deg of [105, 125, 150]) {
      const d = lensStrength(deg);
      const phi = (deg * Math.PI) / 360;
      const edge = paniniToRectilinear(paniniHalfWidth(phi, d), 0, d);
      expect(edge.x).toBeCloseTo(Math.tan(phi), 9);
      const centre = paniniToRectilinear(0, 0.4, d);
      expect(centre.x).toBe(0);
      expect(centre.y).toBeCloseTo(0.4, 12);
    }
  });

  it('Ecke trifft Ecke (Abbildung auf dem Strahl aus der Mitte): kein Bildpunkt fällt aus dem gezeichneten Bild', () => {
    const aspect = 16 / 9;
    const u = lensUniforms(125, lensStrength(125), aspect);
    const corner = paniniToRectilinear(u.extent.x, u.extent.y, u.d);
    expect(corner.x).toBeCloseTo(u.tangent.x, 9);
    expect(corner.y).toBeCloseTo(u.tangent.y, 9);
    // Am oberen Rand bleibt jeder Punkt innerhalb.
    for (let i = 0; i <= 10; i++) {
      const p = paniniToRectilinear((u.extent.x * i) / 10, u.extent.y, u.d);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(u.tangent.y + 1e-9);
    }
  });

  it('bei 105° aus (das Minimum sieht aus wie bisher), Mitte wirkt bei 125° wie rund 116°, bei 150° wie rund 122°', () => {
    expect(centerMagnification(105, lensStrength(105))).toBeCloseTo(1, 9);
    expect(centerEquivalentAngle(125, lensStrength(125))).toBeGreaterThan(114);
    expect(centerEquivalentAngle(125, lensStrength(125))).toBeLessThan(118);
    expect(centerEquivalentAngle(150, lensStrength(150))).toBeGreaterThan(120);
    // Breiter eingestellt wirkt auch die Mitte breiter (das Mausrad bleibt ein Zoom in die richtige Richtung).
    for (let deg = 105; deg < 150; deg += 5) expect(centerEquivalentAngle(deg + 5, lensStrength(deg + 5))).toBeGreaterThan(centerEquivalentAngle(deg, lensStrength(deg)));
  });

  it('Ränder werden gestaucht statt gedehnt: Mitte größer, mit dem Winkel stärker', () => {
    expect(centerMagnification(110, lensStrength(110))).toBeGreaterThan(1);
    expect(centerMagnification(150, lensStrength(150))).toBeGreaterThan(centerMagnification(125, lensStrength(125)));
    expect(centerMagnification(125, 0)).toBeCloseTo(1, 9);
  });

  it('Auflösung: Zeichenfläche in Bildschirmauflösung, Zwischenpuffer feiner (Mitte × Überabtastung), gedeckelt und gestuft', () => {
    // Retina (2) mit Profil „hoch“ (1,5): Zeichenfläche 2 statt 1,5, Zwischenpuffer am Deckel.
    const retina = lensPixelRatios(125, lensStrength(125), 1.5, 2);
    expect(retina.canvas).toBe(LENS_MAX_CANVAS_RATIO);
    expect(retina.scene).toBe(LENS_MAX_PIXEL_RATIO);
    // Normaler Bildschirm (1): Zwischenpuffer gut anderthalbfach.
    const plain = lensPixelRatios(125, lensStrength(125), 1, 1);
    expect(plain.canvas).toBe(1);
    expect(plain.scene).toBeGreaterThanOrEqual(1.5);
    expect((plain.scene * 8) % 1).toBe(0);
    // Nie gröber als ohne Linse, auch nicht bei sehr hohem Bildschirm-Pixelverhältnis.
    const dense = lensPixelRatios(105, 0, 3, 3);
    expect(dense.canvas).toBe(3);
    expect(dense.scene).toBe(3);
    // Kleine Änderungen des Sichtfelds (Tempo) ändern die Stufe selten.
    expect(lensPixelRatios(125, lensStrength(125), 1, 1).scene).toBe(lensPixelRatios(126, lensStrength(126), 1, 1).scene);
  });

  it('Shader rechnet wie paniniToRectilinear (gleiche Formel)', () => {
    expect(LENS_FRAGMENT_SHADER).toContain('(-isect * p.x + viewDist * sqrt(discrim)) / hyp');
    expect(LENS_FRAGMENT_SHADER).toContain('((cylMinusD + uD) / viewDist / cylMinusD)');
  });
});
