import { describe, expect, it } from 'vitest';
import { CONNECTION_RADIUS } from '../core/connect';
import { CLOSE_SECONDS, OPEN_SECONDS } from '../core/day';
import { BLUE_MAX_SLOPE, RED_MAX_SLOPE } from '../core/geometry';
import { HOTEL_MAX_BEDS, HOTEL_NIGHT_PRICE, HOTEL_START_BEDS, LODGING_SHARE } from '../core/hotel';
import { SEASON_DAYS } from '../core/season';
import { DEMOLISH_REFUND_RATE } from '../resort/rules';
import { GUESTS_PER_UNIT } from '../skiers';
import { GARAGE_HINT } from './info-panel';
import { HELP_SECTIONS } from './help-panel';
import { COMPACT_HEIGHT } from './index';
import { TOOL_HINTS } from './intro-steps';
import { clockOf, GARAGE_STEP_PERCENT, percentOf } from './rule-text';
import { nodeFs, readText } from '../testing/node';

function helpText(): string {
  return JSON.stringify(HELP_SECTIONS);
}

describe('Hilfetexte nennen die Konstanten', () => {
  it('Zeiten, Saison, Verbindungsradius, Erstattung, Hotels und Pistenfarben stimmen mit den Spielwerten', () => {
    const text = helpText();
    expect(text).toContain(`${clockOf(OPEN_SECONDS)} bis ${clockOf(CLOSE_SECONDS)}`);
    expect(text).toContain(`${SEASON_DAYS} Skitage`);
    expect(text).toContain(`höchstens ${CONNECTION_RADIUS} m`);
    expect(text).toContain(`erstattet ${percentOf(DEMOLISH_REFUND_RATE)} %`);
    expect(text).toContain(`Rund ${percentOf(LODGING_SHARE)} % der Gäste`);
    expect(text).toContain(`je ${HOTEL_START_BEDS} Betten`);
    expect(text).toContain(`bis ${HOTEL_MAX_BEDS} Betten`);
    expect(text).toContain(`${HOTEL_NIGHT_PRICE} € je belegtem Bett`);
    expect(text).toContain(`blau bis ${percentOf(BLUE_MAX_SLOPE)} %, rot bis ${percentOf(RED_MAX_SLOPE)} %`);
  });

  it('Werkzeug-Hinweise und Garagen-Hinweis nennen die Konstanten', () => {
    expect(TOOL_HINTS.demolish).toContain(`${percentOf(DEMOLISH_REFUND_RATE)} %`);
    expect(TOOL_HINTS.hotel).toContain(`${percentOf(LODGING_SHARE)} %`);
    expect(GARAGE_HINT).toContain(`${GARAGE_STEP_PERCENT} %`);
    expect(GUESTS_PER_UNIT).toBeGreaterThan(0);
  });

  it('COMPACT_HEIGHT entspricht der Medienabfrage in hud.css', () => {
    if (!nodeFs()) return;
    const css = readText('src/ui/hud.css');
    expect(css).toContain(`@media (max-height: ${COMPACT_HEIGHT}px)`);
  });
});
