// Mittelstation der Gondel (Feinschliff): Zone und Treppe liegen neben dem Gebäude, nichts läuft durchs Haus,
// die Gruppe steht nur für die Mittelstation, wenn dort jemand ansteht, und die Kabinen fahren dort langsam durch.
import { describe, expect, it } from 'vitest';
import { STATION_SPECS, queueZoneLayout, queueZonePath } from '../core/station-layout';
import type { LiftType } from '../core/state';
import { queueStationOf } from '../skiers/queue-flow';

const CABLE_TYPES: readonly LiftType[] = ['chair4', 'chair6', 'chair8', 'gondola'];

describe('Mittelstation: Zone und Treppe', () => {
  it('Gassen und Treppe liegen außerhalb der Halle: hinter der Rückwand bzw. neben der rechten Wand', () => {
    for (const type of CABLE_TYPES) {
      const half = STATION_SPECS[type].width / 2;
      const length = STATION_SPECS[type].length;
      const path = queueZonePath(type, 'middle');
      for (let i = 0; i < path.points.length; i++) {
        const p = path.points[i]!;
        const kind = path.sections.find((s) => (path.cumulative[i] ?? 0) >= s.from && (path.cumulative[i] ?? 0) <= s.to)?.kind;
        const inHall = Math.abs(p.side) < half - 0.3 && Math.abs(p.along) < length / 2;
        if (kind === 'deck') continue;
        expect(inHall).toBe(false);
      }
    }
  });

  it('die Reihe der Mittelstation liegt rechts neben der Rampe, nie über der Station', () => {
    for (const type of CABLE_TYPES) {
      const layout = queueZoneLayout(type, 'middle');
      const path = queueZonePath(type, 'middle');
      expect(layout.columnSide).toBeGreaterThan(STATION_SPECS[type].width / 2);
      // Alle Punkte der Reihe liegen rechts der Stationsmitte (kleinste Seite > Wandmitte).
      for (let i = 0; i < path.points.length; i++) {
        const d = path.cumulative[i] ?? 0;
        const inLane = path.sections.some((s) => s.kind === 'lane' && d >= s.from && d <= s.to);
        if (inLane) expect(path.points[i]!.side).toBeGreaterThan(STATION_SPECS[type].width / 2);
      }
    }
  });

  it('Drehkreuz und Wartelinie sind bei Tal- und Mittelstation gleich (die Gruppe tritt gleich vor)', () => {
    for (const type of CABLE_TYPES) {
      const a = queueZoneLayout(type, 'bottom');
      const b = queueZoneLayout(type, 'middle');
      expect(b.waitSide).toBe(a.waitSide);
      expect(b.waitAlong).toBe(a.waitAlong);
      expect(b.opening).toEqual(a.opening);
    }
  });

  it('die Mittelstation wird nur über `<id>:middle` erkannt (Schritt 3c der Ansicht stellt dafür die Gruppe)', () => {
    expect(queueStationOf('lift-1:middle')).toEqual({ liftId: 'lift-1', which: 'middle' });
    expect(queueStationOf('lift-1')).toEqual({ liftId: 'lift-1', which: 'bottom' });
    expect(queueStationOf('lift-1:down')).toBeNull();
  });
});
