import { describe, expect, it } from 'vitest';
import { buildBushGeometry, buildRockGeometry, detailRange, DETAIL_RANGE_SHARE } from './detail-render';
import { ROCK_UNIT_RADIUS } from './rocks';
import { qualityProfile } from '../app/settings';

/** Mittlerer waagerechter Abstand der Ecken von der Mitte (Maßstab 1). */
function meanRadius(geometry: { getAttribute(name: 'position'): { count: number; getX(i: number): number; getZ(i: number): number } }): number {
  const position = geometry.getAttribute('position');
  let sum = 0;
  for (let i = 0; i < position.count; i++) sum += Math.hypot(position.getX(i), position.getZ(i));
  return sum / position.count;
}

describe('Nahes Gelände-Detail', () => {
  it('Brocken-Formen haben den Halbmesser ROCK_UNIT_RADIUS (Kollision und Bild teilen das Maß)', () => {
    for (const kind of [0, 1] as const) {
      const geometry = buildRockGeometry(kind);
      expect(meanRadius(geometry)).toBeGreaterThan(ROCK_UNIT_RADIUS * 0.9);
      expect(meanRadius(geometry)).toBeLessThan(ROCK_UNIT_RADIUS * 1.1);
      // Kein Zacken weit über dem Kreis: der Kollisionskreis bleibt ehrlich.
      const position = geometry.getAttribute('position');
      let widest = 0;
      for (let i = 0; i < position.count; i++) widest = Math.max(widest, Math.hypot(position.getX(i), position.getZ(i)));
      expect(widest).toBeLessThan(ROCK_UNIT_RADIUS * 1.7);
      geometry.dispose();
    }
  });

  it('wenige Dreiecke: Brocken höchstens 400, Büsche höchstens 80', () => {
    const rock = buildRockGeometry(1);
    expect(rock.getAttribute('position').count / 3).toBeLessThanOrEqual(400);
    const stone = buildRockGeometry(0);
    expect(stone.getAttribute('position').count / 3).toBeLessThanOrEqual(100);
    const bush = buildBushGeometry();
    expect(bush.getAttribute('position').count / 3).toBeLessThanOrEqual(80);
    for (const geometry of [rock, stone, bush]) {
      expect(geometry.getAttribute('color')).toBeDefined();
      geometry.dispose();
    }
  });

  it('Reichweite aus qualityProfile: auf niedrig aus, mittel kleiner als hoch', () => {
    expect(detailRange('low')).toBe(0);
    expect(detailRange('medium')).toBeCloseTo(qualityProfile('medium').treeNearRange * DETAIL_RANGE_SHARE, 6);
    expect(detailRange('high')).toBeGreaterThan(detailRange('medium'));
    expect(detailRange('medium')).toBeGreaterThan(50);
  });
});
