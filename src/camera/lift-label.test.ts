import { describe, expect, it } from 'vitest';
import { NUMBER_FORMAT } from '../core/format';
import { LIFT_TYPE_SPECS } from '../resort/lift-rules';
import { liftStatsText } from './lift-label';

describe('Lift-Label: Länge und Leistung', () => {
  it('zeigt Länge in m und Personen pro Stunde aus den Spielwerten', () => {
    const perHour = NUMBER_FORMAT.format(LIFT_TYPE_SPECS.chair6.capacityPerMinute * 60);
    expect(liftStatsText('chair6', [{ x: 0, z: 0 }, { x: 300, z: 400 }])).toBe(`500 m · ${perHour} P/h`);
  });

  it('zählt bei Mittelstation beide Abschnitte', () => {
    const text = liftStatsText('gondola', [{ x: 0, z: 0 }, { x: 0, z: 300 }, { x: 400, z: 300 }]);
    expect(text.startsWith('700 m')).toBe(true);
  });
});
