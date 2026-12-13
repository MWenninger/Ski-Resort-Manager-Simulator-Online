import { describe, expect, it } from 'vitest';
import { liftName } from '../core/names';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { Lift } from '../core/state';
import { jumpTargets, STATION_KIND_LABELS, STATION_SIDE_CLEARANCE, stationOffset } from './stations';
import { pickStart, startOffset, STATION_FRONT_CLEARANCE } from './start';
import { STATION_SPECS } from '../core/station-specs';
import { exitRampLayout } from '../core/exit-ramp';

function extraLift(base: Lift, patch: Partial<Lift>): Lift {
  return { ...base, ...patch };
}

describe('Sprungziele der Stationen', () => {
  const terrain = createFixtureTerrain();

  it('liefert für jeden Lift Tal- und Bergstation mit Namen, Tal zuerst', () => {
    const state = createFixtureState();
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    const targets = jumpTargets(state, terrain);
    expect(targets.map((t) => t.kind)).toEqual(['bottom', 'top']);
    expect(targets[0]?.label).toBe(`${liftName(lift)} · ${STATION_KIND_LABELS.bottom}`);
    expect(targets[1]?.label).toBe(`${liftName(lift)} · Bergstation`);
    expect(targets[0]?.id).toBe(`${lift.id}:bottom`);
  });

  it('die Talstation liegt wie der Start ohne Piste talwärts hinter der Anstell-Zone, Blick bergab', () => {
    const state = createFixtureState();
    state.pistes = [];
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    const bottom = jumpTargets(state, terrain)[0];
    const start = pickStart(state, { x: lift.bottom.x, z: lift.bottom.z + 500 });
    // nicht mehr halbe Hallenlänge + 5 m (mitten in der Zone), sondern hinter der Zone plus Abstand.
    expect(stationOffset(lift)).toBe(startOffset(lift.type));
    expect(stationOffset(lift)).toBeGreaterThan(STATION_SPECS[lift.type].length / 2 + STATION_FRONT_CLEARANCE);
    expect(bottom?.x).toBeCloseTo(start.x, 6);
    expect(bottom?.z).toBeCloseTo(start.z, 6);
    expect(bottom?.heading).toBeCloseTo(start.heading, 6);
  });

  it('die Bergstation liegt neben der Halle (nicht in ihr), Blick bergab', () => {
    const state = createFixtureState();
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    const top = jumpTargets(state, terrain)[1];
    if (!top) throw new Error('keine Bergstation');
    // Seitlich versetzt (hinter der Ausstiegsrampe plus Abstand), nicht in Fahrtrichtung.
    const ramp = exitRampLayout(lift.type);
    expect(Math.abs(top.x - lift.top.x)).toBeCloseTo(Math.max(STATION_SPECS[lift.type].width / 2, ramp.hasRamp ? ramp.side1 : 0) + STATION_SIDE_CLEARANCE, 6);
    expect(top.z).toBeCloseTo(lift.top.z, 6);
    expect(top.stationX).toBe(lift.top.x);
    expect(top.stationZ).toBe(lift.top.z);
    // Blick von der Berg- zur Talstation: +z
    expect(top.heading).toBeCloseTo(Math.PI / 2, 6);
  });

  it('Gondel mit Mittelstation: drei Ziele je Lift in der Reihenfolge Tal, Mitte, Berg', () => {
    const state = createFixtureState();
    const base = state.lifts[0];
    if (!base) throw new Error('Fixture ohne Lift');
    state.lifts.push(extraLift(base, { id: 'lift-9', type: 'gondola', bottom: { x: 200, z: 250 }, middle: { x: 200, z: 50 }, top: { x: 200, z: -150 } }));
    const targets = jumpTargets(state, terrain);
    expect(targets.map((t) => t.id)).toEqual([
      `${base.id}:bottom`,
      `${base.id}:top`,
      'lift-9:bottom',
      'lift-9:middle',
      'lift-9:top',
    ]);
    // Der Abstand liegt hinter dem Hallenende.
    expect(stationOffset({ type: 'gondola' })).toBeGreaterThan(STATION_SPECS.gondola.length / 2);
    const bottom = targets[2];
    expect(Math.hypot((bottom?.x ?? 0) - 200, (bottom?.z ?? 0) - 250)).toBeCloseTo(stationOffset({ type: 'gondola' }), 6);
    expect(targets[3]?.label.endsWith('Mittelstation')).toBe(true);
  });

  it('ohne Lifte keine Ziele, und das Ergebnis ist deterministisch', () => {
    const state = createFixtureState();
    expect(jumpTargets(state, terrain)).toEqual(jumpTargets(state, terrain));
    state.lifts.length = 0;
    expect(jumpTargets(state, terrain)).toEqual([]);
  });

  it('liegt der Standort außerhalb der Karte, weicht er auf die andere Seite oder die Stationsmitte aus', () => {
    const state = createFixtureState();
    const lift = state.lifts[0];
    if (!lift) throw new Error('Fixture ohne Lift');
    // Fixture-Karte ist 1000 m breit (x ±500): Bergstation am rechten Rand, die Ausstiegsseite wäre draußen.
    lift.top = { x: 495, z: -150 };
    lift.bottom = { x: 495, z: 250 };
    const top = jumpTargets(state, terrain)[1];
    expect(terrain.contains(top?.x ?? 1e9, top?.z ?? 1e9)).toBe(true);
  });
});
