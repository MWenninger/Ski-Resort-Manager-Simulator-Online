import { describe, expect, it } from 'vitest';
import { formatMoney } from './format';

describe('formatMoney', () => {
  it('rundet kleine negative Beträge auf 0 € statt „-0 €“', () => {
    expect(formatMoney(-0.3)).toBe('0 €');
    expect(formatMoney(-0)).toBe('0 €');
    expect(formatMoney(1250000)).toBe('1.250.000 €');
    expect(formatMoney(-1500)).toBe('-1.500 €');
  });
});
