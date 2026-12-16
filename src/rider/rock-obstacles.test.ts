// Felsbrocken als Hindernisse im Fahrmodus: die großen Brocken aus `terrain/rocks.ts` stoppen den Fahrer, gesucht wird nur um ihn.
import { describe, expect, it } from 'vitest';
import { createInitialState } from '../core/initial-state';
import type { Piste } from '../core/state';
import { rockObstaclesNear, type RockObstacle } from '../terrain/rocks';
import { testMountain } from '../testing/mountain';
import { createObstacleSource, ROCK_SYNC_CELL } from './obstacle-source-render';
import { createObstacleField, moveAndCollide } from './obstacles';

const seed = 4242;
const mountain = testMountain(seed);
const empty = createInitialState(seed, { balance: 1_000_000, ticketPrice: 40 });

/** Sucht oben am Berg einen großen Brocken (fester Seed, also immer derselbe). */
function findRock(): RockObstacle {
  for (let z = -mountain.depth / 2 + 100; z < 0; z += 150) {
    for (let x = -1500; x <= 1500; x += 150) {
      const near = rockObstaclesNear(mountain, seed, empty, x, z, 75);
      if (near.length > 0) return near[0]!;
    }
  }
  throw new Error('kein Felsbrocken gefunden');
}

/** Fährt mit 10 m/s von (x, z) in Richtung (dx, dz) für `seconds` und zählt die Stöße. */
function drive(field: ReturnType<typeof createObstacleField>, x: number, z: number, dx: number, dz: number, seconds: number): number {
  let hits = 0;
  let pos = { x, z };
  for (let i = 0; i < seconds * 10; i++) {
    const r = moveAndCollide(field, pos, { x: dx * 10, z: dz * 10 }, 0.1);
    if (r.hit) hits++;
    pos = { x: r.x, z: r.z };
  }
  return hits;
}

describe('Felsbrocken als Hindernisse', () => {
  const rock = findRock();

  it('ein großer Brocken stoppt den Fahrer; daneben vorbei geht es frei', () => {
    const field = createObstacleField();
    const source = createObstacleSource(mountain, seed, field);
    source.refresh(empty);
    expect(source.syncRocks(empty, rock.x, rock.z)).toBe(true);
    expect(field.rockCount).toBeGreaterThan(0);
    // Nur ein Brocken, damit kein Nachbar die Gegenprobe stört.
    field.setRocks([{ kind: 'circle', x: rock.x, z: rock.z, r: rock.r, tag: `rock:${rock.id}` }]);
    expect(drive(field, rock.x, rock.z - 8, 0, 1, 2)).toBeGreaterThan(0);
    expect(drive(field, rock.x + rock.r + 2, rock.z - 8, 0, 1, 2)).toBe(0);
  });

  it('neu gesucht wird nur beim Zellenwechsel oder nach geänderter Räumung', () => {
    const field = createObstacleField();
    const source = createObstacleSource(mountain, seed, field);
    source.refresh(empty);
    expect(source.syncRocks(empty, rock.x, rock.z)).toBe(true);
    expect(source.syncRocks(empty, rock.x, rock.z)).toBe(false);
    expect(source.syncRocks(empty, rock.x + ROCK_SYNC_CELL, rock.z)).toBe(true);
    // Eine Piste über den Brocken räumt ihn (wie in der Zeichnung).
    const state = createInitialState(seed, { balance: 1_000_000, ticketPrice: 40 });
    const piste: Piste = {
      id: 'piste-1',
      points: [{ x: rock.x, z: rock.z - 150 }, { x: rock.x, z: rock.z + 150 }],
      difficulty: 'red',
      width: 40,
      builtAt: 0,
      condition: 100,
    };
    state.pistes.push(piste);
    expect(source.refresh(state)).toBe(true);
    expect(source.syncRocks(state, rock.x, rock.z)).toBe(true);
    expect(drive(field, rock.x, rock.z - 8, 0, 1, 2)).toBe(0);
  });
});
