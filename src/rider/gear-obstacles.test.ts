// Hindernisse der Pistenausstattung im Fahrmodus: Schilder, Wegweiser und Netze stoppen den Fahrer, Stangen nicht.
import { describe, expect, it } from 'vitest';
import { createInitialState } from '../core/initial-state';
import type { Piste } from '../core/state';
import { createFixtureState, createFixtureTerrain } from '../core/testing/fixture';
import { gearSolids, pisteGear } from '../resort/piste-gear';
import { testMountain } from '../testing/mountain';
import { createObstacleSource } from './obstacle-source-render';
import { createObstacleField, moveAndCollide } from './obstacles';

const terrain = createFixtureTerrain();

/** Fährt mit 10 m/s von (x, z) in Richtung (dx, dz) für `seconds` und zählt die Stöße. */
function drive(field: ReturnType<typeof createObstacleField>, x: number, z: number, dx: number, dz: number, seconds: number): number {
  let hits = 0;
  let pos = { x, z, vx: dx * 10, vz: dz * 10 };
  for (let i = 0; i < seconds * 10; i++) {
    const r = moveAndCollide(field, { x: pos.x, z: pos.z }, { x: dx * 10, z: dz * 10 }, 0.1);
    if (r.hit) hits++;
    pos = { x: r.x, z: r.z, vx: r.vx, vz: r.vz };
  }
  return hits;
}

describe('Hindernisse der Pistenausstattung', () => {
  it('ein Schild stoppt den Fahrer von vorn; an seinem Ende vorbei geht es frei', () => {
    const state = createFixtureState();
    state.lifts.length = 0;
    const gear = pisteGear(state, terrain);
    const sign = gear.signs[0]!;
    const field = createObstacleField();
    field.setGear(gearSolids(gear).filter((s) => s.tag.startsWith('gear:sign:')));
    // Von vorn (Schauseite) genau auf die Mitte zu.
    expect(drive(field, sign.x + sign.nx * 8, sign.z + sign.nz * 8, -sign.nx, -sign.nz, 2)).toBeGreaterThan(0);
    // Seitlich 3 m neben dem Brettende vorbei (Brettbreite 2 m).
    const axis = { x: -sign.nz, z: sign.nx };
    expect(drive(field, sign.x + sign.nx * 8 + axis.x * 3, sign.z + sign.nz * 8 + axis.z * 3, -sign.nx, -sign.nz, 2)).toBe(0);
  });

  it('Stangen sind keine Hindernisse: Fahrt über die Stangenorte bleibt ungestört', () => {
    const state = createFixtureState();
    state.lifts.length = 0;
    const gear = pisteGear(state, terrain);
    const field = createObstacleField();
    field.setGear(gearSolids(gear));
    expect(gear.poles.length).toBeGreaterThan(0);
    for (const pole of gear.poles.slice(0, 12)) expect(drive(field, pole.x, pole.z, 0, 1, 0.1)).toBe(0);
  });

  it('die Hindernisquelle trägt die Ausstattung ein und baut sie nur bei geänderter Eingabe neu', () => {
    const seed = 4242;
    const mountain = testMountain(seed);
    const state = createInitialState(seed, { balance: 1_000_000, ticketPrice: 40 });
    const piste: Piste = { id: 'piste-1', points: [{ x: 0, z: -400 }, { x: 0, z: 300 }], difficulty: 'red', width: 30, builtAt: 0, condition: 100 };
    state.pistes.push(piste);
    const field = createObstacleField();
    const source = createObstacleSource(mountain, seed, field);
    expect(source.refresh(state)).toBe(true);
    expect(field.gearCount).toBeGreaterThanOrEqual(1);
    expect(source.refresh(state)).toBe(false);
    // Verschieben des Schilds durch eine andere Piste: neuer Satz.
    state.pistes.push({ ...piste, id: 'piste-2', points: [{ x: 120, z: -400 }, { x: 120, z: 300 }] });
    expect(source.refresh(state)).toBe(true);
    expect(field.gearCount).toBeGreaterThanOrEqual(2);
    state.pistes.length = 0;
    source.refresh(state);
    expect(field.gearCount).toBe(0);
  });
});
