import { describe, expect, it } from 'vitest';
import { clampRig } from '../camera/rig';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { closestPointOnPolyline } from '../core/polyline';
import { CONNECTION_RADIUS } from '../core/connect';
import { queueZoneLayout } from '../core/queue-zone';
import { stationFrame, toWorld } from '../core/station-frame';
import type { GameState, Piste } from '../core/state';
import { DRIVE_EYE_POINT_NAMES, DRIVE_POINT_NAMES, firstChairLift, firstPiste, grafikPoints, GRAFIK_POINT_NAMES, idNumber, inQueueZone, OFFPISTE_GAP, pisteMiddle, resortBounds, STATION_QUEUE_MARGIN, STRATEGY_MID_DISTANCE, STRATEGY_NEAR_DISTANCE } from './grafik-points';

function withBluePiste(state: GameState): GameState {
  state.pistes.push({
    id: 'piste-10',
    points: [
      { x: -120, z: -140 },
      { x: -150, z: 20 },
      { x: -120, z: 200 },
    ],
    difficulty: 'blue',
    width: 20,
    builtAt: 0,
    condition: 100,
  });
  return state;
}

describe('Kamerapunkte für die Grafik-Messungen', () => {
  const terrain = createFixtureTerrain();

  it('liefert immer alle elf Namen in fester Reihenfolge (vier Verfolger, vier Ich-Sicht, drei Strategie)', () => {
    const points = grafikPoints(withBluePiste(createFixtureState()), terrain);
    expect(points.map((p) => p.name)).toEqual([...GRAFIK_POINT_NAMES]);
    expect(points.every((p) => p.ok)).toBe(true);
    expect(GRAFIK_POINT_NAMES).toHaveLength(11);
  });

  it('Ich-Sicht-Punkte teilen Ort und Blickrichtung mit ihrem Verfolger-Punkt und tragen das Merkmal eye', () => {
    const points = grafikPoints(withBluePiste(createFixtureState()), terrain);
    DRIVE_POINT_NAMES.forEach((base, index) => {
      const chase = points.find((p) => p.name === base)!;
      const eye = points.find((p) => p.name === DRIVE_EYE_POINT_NAMES[index])!;
      expect(chase.eye).toBeUndefined();
      expect(eye.eye).toBe(true);
      expect(eye.mode).toBe('drive');
      expect(eye.drive).toEqual(chase.drive);
    });
    expect(points.filter((p) => p.mode === 'strategy').every((p) => p.eye === undefined)).toBe(true);
  });

  it('ist deterministisch: gleicher Zustand gibt gleiche Punkte', () => {
    expect(grafikPoints(withBluePiste(createFixtureState()), terrain)).toEqual(grafikPoints(withBluePiste(createFixtureState()), terrain));
  });

  it('meldet fehlende Grundlagen mit Grund statt zu werfen', () => {
    const points = grafikPoints(createFixtureState(), terrain);
    const blue = points.find((p) => p.name === 'drive-blue');
    expect(blue).toMatchObject({ ok: false, mode: 'drive' });
    expect(blue?.reason).toContain('blaue');
    const empty = createFixtureState();
    empty.lifts.length = 0;
    empty.pistes.length = 0;
    const none = grafikPoints(empty, terrain);
    expect(none.filter((p) => p.ok).map((p) => p.name)).toEqual([]);
    expect(none).toHaveLength(11);
    expect(none.filter((p) => p.name.endsWith('-eye')).every((p) => p.eye === true && !p.ok)).toBe(true);
  });

  it('wählt die erste Piste nach Id-Nummer, nicht nach Text', () => {
    const state = withBluePiste(createFixtureState());
    const extra: Piste = { ...state.pistes[1]!, id: 'piste-9' };
    state.pistes.push(extra);
    expect(firstPiste(state, 'blue')?.id).toBe('piste-9');
    expect(idNumber('piste-9')).toBeLessThan(idNumber('piste-10'));
  });

  it('Fahrer sitzt auf der Mitte der Piste, Blick in Fahrtrichtung (talwärts)', () => {
    const state = withBluePiste(createFixtureState());
    const blue = grafikPoints(state, terrain).find((p) => p.name === 'drive-blue');
    const piste = firstPiste(state, 'blue')!;
    const middle = pisteMiddle(piste);
    expect(blue?.drive).toEqual({ x: middle.point.x, z: middle.point.z, heading: middle.heading });
    // Pisten laufen von oben (kleines z) nach unten: der Blick zeigt nach +z.
    expect(Math.sin(blue!.drive!.heading)).toBeGreaterThan(0);
  });

  it('drive-offpiste liegt OFFPISTE_GAP Meter vom Rand der roten Piste entfernt, im Kartenbereich', () => {
    const state = withBluePiste(createFixtureState());
    const point = grafikPoints(state, terrain).find((p) => p.name === 'drive-offpiste')!;
    const red = firstPiste(state, 'red')!;
    const middle = pisteMiddle(red);
    const distance = Math.hypot(point.drive!.x - middle.point.x, point.drive!.z - middle.point.z);
    expect(distance).toBeCloseTo(red.width / 2 + OFFPISTE_GAP, 6);
    expect(terrain.contains(point.drive!.x, point.drive!.z)).toBe(true);
    expect(point.drive!.heading).toBeCloseTo(middle.heading, 9);
  });

  it('drive-offpiste meidet die Seite mit der blauen Piste', () => {
    const state = withBluePiste(createFixtureState());
    const point = grafikPoints(state, terrain).find((p) => p.name === 'drive-offpiste')!;
    // Rote Piste liegt bei x > 0, blaue bei x < 0: die freie Seite hat größeren x.
    expect(point.drive!.x).toBeGreaterThan(pisteMiddle(firstPiste(state, 'red')!).point.x);
  });

  it('drive-station steht auf der Piste, die an der Talstation endet, außerhalb der Anstell-Zone, und blickt zur Station', () => {
    const state = createFixtureState();
    const lift = firstChairLift(state)!;
    const piste = state.pistes[0]!;
    const point = grafikPoints(state, terrain).find((p) => p.name === 'drive-station')!;
    const at = { x: point.drive!.x, z: point.drive!.z };
    expect(inQueueZone(lift, at, STATION_QUEUE_MARGIN)).toBe(false);
    expect(closestPointOnPolyline(piste.points, at)!.distance).toBeLessThan(0.5);
    // Blickrichtung zeigt von der Standstelle zur Talstation hin.
    const dot = Math.cos(point.drive!.heading) * (lift.bottom.x - at.x) + Math.sin(point.drive!.heading) * (lift.bottom.z - at.z);
    expect(dot).toBeGreaterThan(0);
    expect(Math.hypot(lift.bottom.x - at.x, lift.bottom.z - at.z)).toBeLessThan(CONNECTION_RADIUS + 120);
  });

  it('drive-station liegt für jeden Lifttyp außerhalb der Anstell-Zone (auch ohne Piste an der Station)', () => {
    for (const type of ['chair4', 'chair6', 'chair8', 'gondola'] as const) {
      for (const withPiste of [true, false]) {
        const state = createFixtureState();
        state.lifts[0]!.type = type;
        if (!withPiste) state.pistes.length = 0;
        const lift = firstChairLift(state)!;
        const point = grafikPoints(state, terrain).find((p) => p.name === 'drive-station')!;
        expect(point.ok).toBe(true);
        expect(inQueueZone(lift, { x: point.drive!.x, z: point.drive!.z }, STATION_QUEUE_MARGIN)).toBe(false);
      }
    }
  });

  it('inQueueZone: Mitte der Reihe neben der Halle liegt drin, ein Punkt weit davor nicht', () => {
    const state = createFixtureState();
    const lift = state.lifts[0]!;
    // Inzwischen liegt die Zone als gerade Reihe quer zur Wand rechts neben der Halle.
    const layout = queueZoneLayout(lift.type, 'bottom');
    const row = toWorld(stationFrame(lift, 'bottom'), (layout.columnSide + layout.rowEndSide) / 2, layout.gateAlong);
    expect(inQueueZone(lift, row)).toBe(true);
    expect(inQueueZone(lift, { x: lift.bottom.x, z: lift.bottom.z + 60 })).toBe(false);
  });

  it('Strategie-Punkte zielen auf die Talstation (nah 80 m, mittel 400 m)', () => {
    const state = createFixtureState();
    const lift = firstChairLift(state)!;
    const points = grafikPoints(state, terrain);
    const near = points.find((p) => p.name === 'strategy-near')!.rig!;
    const mid = points.find((p) => p.name === 'strategy-mid')!.rig!;
    expect(near.distance).toBe(STRATEGY_NEAR_DISTANCE);
    expect(mid.distance).toBe(STRATEGY_MID_DISTANCE);
    expect(clampRig(terrain, { ...near })).toEqual(near);
    expect(near.x).toBeCloseTo(lift.bottom.x, 6);
    expect(near.z).toBeCloseTo(lift.bottom.z, 6);
    expect(mid.x).toBeCloseTo(lift.bottom.x, 6);
  });

  it('strategy-far zeigt die Mitte des bebauten Gebiets mit größerem Abstand als strategy-mid', () => {
    const state = withBluePiste(createFixtureState());
    const bounds = resortBounds(state)!;
    const far = grafikPoints(state, terrain).find((p) => p.name === 'strategy-far')!.rig!;
    expect(far.x).toBeCloseTo((bounds.x0 + bounds.x1) / 2, 3);
    expect(far.z).toBeCloseTo((bounds.z0 + bounds.z1) / 2, 3);
    expect(far.distance).toBeGreaterThan(STRATEGY_MID_DISTANCE);
  });

  it('resortBounds: leerer Zustand ohne Umriss', () => {
    const state = createFixtureState();
    state.lifts.length = 0;
    state.pistes.length = 0;
    delete state.parking;
    expect(resortBounds(state)).toBeNull();
  });
});
