// Platzierungsregeln der Pistenausstattung: Stangen, Schild, Wegweiser, Polster, Netze, Hindernisse, Kennung.
import { describe, expect, it } from 'vitest';
import { CONNECTION_RADIUS } from '../core/connect';
import { distance, leftOf, polylineLength, rightOf } from '../core/geometry';
import { PISTE_COLORS } from '../core/piste-colors';
import { closestPointOnPolyline } from '../core/polyline';
import { pylonSpotsFor } from '../core/pylon-spots';
import type { GameState, Piste } from '../core/state';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import type { Terrain } from '../core/terrain';
import {
  DIRECTION_MAX_BOARDS,
  GEAR_LIMITS,
  MAX_POLES,
  NET_MAX_PER_PISTE,
  NET_PANELS,
  PAD_PISTE_DISTANCE,
  POLE_OUTSET,
  POLE_SPACING,
  gearSignature,
  gearSolids,
  pisteGear,
} from './piste-gear';

const terrain = createFixtureTerrain();
/** Flaches Gelände: keine steilen Kurven. */
const flat: Terrain = { ...terrain, heightAt: () => 0, slopeAt: () => 0 };

function fixture(): GameState {
  return createFixtureState();
}

/** Gerade Piste von (x, −200) nach (x, 150). */
function straight(id: string, x: number, width = 20, difficulty: Piste['difficulty'] = 'blue'): Piste {
  return {
    id,
    points: [
      { x, z: -200 },
      { x, z: 150 },
    ],
    difficulty,
    width,
    builtAt: 0,
    condition: 100,
  };
}

describe('Pistenausstattung: Stangen', () => {
  it('stehen an beiden Rändern, um eine halbe Teilung versetzt, in Pistenfarbe', () => {
    const state = fixture();
    state.lifts.length = 0;
    state.pistes = [straight('piste-5', 100, 20, 'blue')];
    const gear = pisteGear(state, flat);
    expect(gear.poles.length).toBeGreaterThan(10);
    const left = gear.poles.filter((p) => p.x > 100);
    const right = gear.poles.filter((p) => p.x < 100);
    // Gerade Piste nach +z (Fahrtrichtung +z): links der Fahrtrichtung liegt +x.
    expect(left.length).toBeGreaterThan(5);
    expect(right.length).toBeGreaterThan(5);
    for (const pole of gear.poles) {
      expect(Math.abs(pole.x - 100)).toBeCloseTo(10 + POLE_OUTSET, 6);
      expect(pole.color).toBe(PISTE_COLORS.blue);
    }
    const zs = (poles: typeof left): number[] => poles.map((p) => p.z).sort((a, b) => a - b);
    const l = zs(left);
    const r = zs(right);
    for (let i = 1; i < l.length; i++) expect((l[i] as number) - (l[i - 1] as number)).toBeCloseTo(POLE_SPACING, 6);
    // Versatz der Ränder: halbe Teilung.
    expect(((r[0] as number) - (l[0] as number)) % POLE_SPACING).toBeCloseTo(POLE_SPACING / 2, 6);
  });

  it('keine Stange im Körper einer anderen Piste und keine in der Freihaltezone einer Station', () => {
    const state = fixture();
    // Zwei sich überdeckende Bänder: breit bei x = 0 (−20 … 20), schmal bei x = 24 (14 … 34).
    state.lifts.length = 0;
    state.pistes = [straight('piste-5', 0, 40, 'blue'), straight('piste-6', 24, 20, 'red')];
    const xs = pisteGear(state, flat).poles.map((p) => Math.round(p.x * 100) / 100);
    // Die inneren Ränder (20,5 und 13,5) liegen im Band der anderen Piste: dort fehlen die Stangen, die äußeren stehen.
    expect(xs).not.toContain(20.5);
    expect(xs).not.toContain(13.5);
    expect(xs).toContain(-20.5);
    expect(xs).toContain(34.5);
    const withLift = fixture();
    const near = pisteGear(withLift, terrain);
    const lift = withLift.lifts[0]!;
    // Die Bergstation (0, −150) hat eine freie Zone: dort steht keine Stange.
    for (const pole of near.poles) expect(distance(pole, lift.top) > 3).toBe(true);
  });

  it('zu viele Stangen: die Teilung wird gestreckt, die Obergrenze gilt', () => {
    const state = fixture();
    state.lifts.length = 0;
    state.pistes = Array.from({ length: 80 }, (_, i) => straight(`piste-${i + 10}`, -480 + i * 12, 4));
    const gear = pisteGear(state, flat);
    expect(gear.poles.length).toBeLessThanOrEqual(MAX_POLES);
    expect(gear.poles.length).toBeGreaterThan(0);
  });
});

describe('Pistenausstattung: Schild und Wegweiser', () => {
  it('Schild am Pistenanfang: rechts der Fahrtrichtung, dem Ankommenden (bergauf) zugewandt, mit dem Namen', () => {
    const state = fixture();
    // Ohne Lift (sonst weicht das Schild der Freihaltezone der Station auf die linke Seite aus).
    state.lifts.length = 0;
    const gear = pisteGear(state, terrain);
    const piste = state.pistes[0]!;
    const sign = gear.signs.find((s) => s.pisteId === piste.id)!;
    expect(sign.label).toBe('Rot 2');
    expect(sign.color).toBe(PISTE_COLORS.red);
    const start = piste.points[0]!;
    const next = piste.points[1]!;
    const dirLen = distance(start, next);
    const dir = { x: (next.x - start.x) / dirLen, z: (next.z - start.z) / dirLen };
    // Schauseite zeigt entgegen der Fahrtrichtung.
    expect(sign.nx * dir.x + sign.nz * dir.z).toBeLessThan(-0.9);
    // Rechts der Fahrtrichtung (rightOf), außerhalb der Piste.
    const right = rightOf(dir);
    const dx = sign.x - start.x;
    const dz = sign.z - start.z;
    expect(dx * right.x + dz * right.z).toBeGreaterThan(piste.width / 2);
  });

  it('Schild weicht der Freihaltezone einer Station auf die andere Seite aus, bleibt außerhalb der Piste', () => {
    const state = fixture();
    const gear = pisteGear(state, terrain);
    const sign = gear.signs[0]!;
    const piste = state.pistes[0]!;
    expect(closestPointOnPolyline(piste.points, sign)!.distance).toBeGreaterThan(piste.width / 2);
  });

  it('Wegweiser an der Bergstation: ein Brett je Piste im Verbindungsradius, Pfeil zur Pistenseite, Schauseite zur Station', () => {
    const state = fixture();
    const gear = pisteGear(state, terrain);
    const lift = state.lifts[0]!;
    expect(gear.directions).toHaveLength(1);
    const sign = gear.directions[0]!;
    expect(sign.liftId).toBe(lift.id);
    expect(sign.boards).toHaveLength(1);
    expect(sign.boards[0]!.label).toBe('Rot 2');
    const start = state.pistes[0]!.points[0]!;
    // Bergfahrt (0, 250) → (0, −150): Fahrtrichtung −z, rechts davon +x (Ausstiegsrichtung).
    const heading = { x: 1, z: 0 };
    expect(sign.nx * heading.x + sign.nz * heading.z).toBeCloseTo(-1, 6);
    const riderRight = rightOf(heading);
    const side = (start.x - sign.x) * riderRight.x + (start.z - sign.z) * riderRight.z;
    expect(sign.boards[0]!.arrow).toBe(side >= 0 ? 'right' : 'left');
    // Der Wegweiser steht außerhalb der Piste.
    expect(closestPointOnPolyline(state.pistes[0]!.points, sign)!.distance).toBeGreaterThan(state.pistes[0]!.width / 2);
  });

  it('Pisten außerhalb des Verbindungsradius bekommen kein Brett, höchstens vier Bretter', () => {
    const state = fixture();
    state.pistes = [
      ...Array.from({ length: 6 }, (_, i) => straight(`piste-${i + 10}`, 20 + i * 4, 3)),
      { ...straight('piste-30', 0), points: [{ x: 300, z: -150 }, { x: 300, z: 100 }] },
    ];
    const gear = pisteGear(state, flat);
    const boards = gear.directions[0]!.boards;
    expect(boards.length).toBe(DIRECTION_MAX_BOARDS);
    expect(boards.every((b) => b.pisteId !== 'piste-30')).toBe(true);
    expect(CONNECTION_RADIUS).toBeGreaterThan(0);
  });

  it('ohne Piste an der Bergstation gibt es keinen Wegweiser', () => {
    const state = fixture();
    state.pistes = [straight('piste-5', 300)];
    expect(pisteGear(state, flat).directions).toHaveLength(0);
  });
});

describe('Pistenausstattung: Polster', () => {
  it('nur an Stützen, die höchstens 15 m neben dem Pistenrand stehen', () => {
    const state = fixture();
    // Piste so legen, dass nur ein Teil der Stützenlinie nahe liegt.
    state.pistes = [{ ...straight('piste-5', 0), points: [{ x: 20, z: -140 }, { x: 20, z: 0 }], width: 20 }];
    const gear = pisteGear(state, terrain);
    const spots = pylonSpotsFor(terrain, state.lifts[0]!);
    expect(spots.length).toBeGreaterThan(3);
    const expected = spots.filter((s) => (closestPointOnPolyline(state.pistes[0]!.points, s)?.distance ?? 99) - 10 <= PAD_PISTE_DISTANCE);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(spots.length);
    expect(gear.pads.map((p) => `${p.x},${p.z}`).sort()).toEqual(expected.map((s) => `${s.x},${s.z}`).sort());
  });
});

describe('Pistenausstattung: Fangnetze', () => {
  it('liegen außen an einer steilen Kurve, nicht auf flachem Gelände', () => {
    const state = fixture();
    const piste = state.pistes[0]!;
    const steep = pisteGear(state, terrain);
    expect(steep.nets.length).toBeGreaterThan(0);
    expect(steep.nets.length).toBeLessThanOrEqual(NET_MAX_PER_PISTE * NET_PANELS);
    // Biegt nach rechts: die Außenseite ist links, die Netze liegen dort außerhalb des Bandes.
    for (const net of steep.nets) {
      const mid = { x: (net.x0 + net.x1) / 2, z: (net.z0 + net.z1) / 2 };
      const hit = closestPointOnPolyline(piste.points, mid)!;
      expect(hit.distance).toBeGreaterThan(piste.width / 2);
      const dir = { x: 60 - 30, z: 150 };
      const left = leftOf({ x: dir.x / Math.hypot(dir.x, dir.z), z: dir.z / Math.hypot(dir.x, dir.z) });
      expect((mid.x - hit.point.x) * left.x + (mid.z - hit.point.z) * left.z).toBeGreaterThan(0);
    }
    expect(pisteGear(state, flat).nets).toHaveLength(0);
  });

  it('gerade Pisten haben keine Netze', () => {
    const state = fixture();
    state.pistes = [straight('piste-5', 100)];
    expect(pisteGear(state, terrain).nets).toHaveLength(0);
  });
});

describe('Pistenausstattung: Hindernisse und Kennung', () => {
  it('gearSolids: je Schild, Wegweiser und Netzfeld ein Rechteck, Achse quer zur Schauseite bzw. längs des Felds', () => {
    const gear = pisteGear(fixture(), terrain);
    const solids = gearSolids(gear);
    expect(solids).toHaveLength(gear.signs.length + gear.directions.length + gear.nets.length);
    const sign = gear.signs[0]!;
    const signSolid = solids.find((s) => s.tag.startsWith('gear:sign:'))!;
    expect(signSolid.ux * sign.nx + signSolid.uz * sign.nz).toBeCloseTo(0, 9);
    const net = gear.nets[0]!;
    const netSolid = solids.find((s) => s.tag.startsWith('gear:net:'))!;
    expect(netSolid.hu * 2).toBeCloseTo(Math.hypot(net.x1 - net.x0, net.z1 - net.z0), 6);
    expect(netSolid.x).toBeCloseTo((net.x0 + net.x1) / 2, 9);
    for (const s of solids) expect(Math.hypot(s.ux, s.uz)).toBeCloseTo(1, 9);
  });

  it('Kennung: gleich bei gleichem Zustand, anders bei Umbenennen, Verschieben, Breite, neuem Lift und Geländeänderung; Pistenzustand egal', () => {
    const state = fixture();
    const base = gearSignature(state, terrain);
    expect(gearSignature(fixture(), terrain)).toBe(base);
    const worn = fixture();
    worn.pistes[0]!.condition = 10;
    expect(gearSignature(worn, terrain)).toBe(base);
    const renamed = fixture();
    renamed.pistes[0]!.name = 'Ahorn';
    expect(gearSignature(renamed, terrain)).not.toBe(base);
    const moved = fixture();
    moved.pistes[0]!.points[1] = { x: 61, z: 0 };
    expect(gearSignature(moved, terrain)).not.toBe(base);
    const wide = fixture();
    wide.pistes[0]!.width = 31;
    expect(gearSignature(wide, terrain)).not.toBe(base);
    const lift = fixture();
    lift.lifts[0]!.top = { x: 5, z: -150 };
    expect(gearSignature(lift, terrain)).not.toBe(base);
    expect(gearSignature(state, terrain.withDeltas({}, 9))).not.toBe(base);
  });

  it('pisteGear liefert bei gleicher Eingabe dasselbe Ergebnis (Zwischenspeicher für Zeichnung und Hindernisse)', () => {
    const state = fixture();
    const a = pisteGear(state, terrain);
    expect(pisteGear(state, terrain)).toBe(a);
    state.pistes[0]!.name = 'Neu';
    expect(pisteGear(state, terrain)).not.toBe(a);
  });

  it('Stufen: niedrig ohne Stangen, mittel kleiner als hoch', () => {
    expect(GEAR_LIMITS.low.poleRange).toBe(0);
    expect(GEAR_LIMITS.medium.poleRange).toBeLessThan(GEAR_LIMITS.high.poleRange);
    expect(GEAR_LIMITS.medium.poleCap).toBeLessThan(GEAR_LIMITS.high.poleCap);
    expect(polylineLength([{ x: 0, z: 0 }, { x: 3, z: 4 }])).toBe(5);
  });
});
