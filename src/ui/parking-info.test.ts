import { describe, expect, it } from 'vitest';
import { findDemolishTarget } from '../camera/picking';
import { createParking } from '../core/parking';
import { createFixtureGame } from '../core/testing/fixture';
import { parkingInfoRows } from './info-panel';

describe('Parkplatz im Info-Fenster', () => {
  it('zeigt Belegung (Autos), Plätze und Gebühr', () => {
    const rows = parkingInfoRows(createParking({ x: 0, z: 0 }), 31);
    expect(rows[0]?.value).toBe('11 / 100 Plätze');
    expect(rows.map((r) => r.label)).toEqual(['Belegung', 'Plätze', 'Gebühr', 'Betrieb']);
  });

  it('der Parkplatz ist nur mit dem Info-Werkzeug wählbar', () => {
    const game = createFixtureGame();
    game.state.parking = createParking({ x: 0, z: 400 });
    expect(findDemolishTarget(game.state, { x: 3, z: 405 })?.kind).not.toBe('parking');
    expect(findDemolishTarget(game.state, { x: 3, z: 405 }, undefined, true)?.kind).toBe('parking');
  });
});
