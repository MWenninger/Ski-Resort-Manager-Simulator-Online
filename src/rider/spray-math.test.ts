import { describe, expect, it } from 'vitest';
import type { RiderState } from './physics';
import { createEmissionBuffer, hardBrake, HARD_BRAKE_FROM, HARD_BRAKE_FULL, softDiscPixels, SprayPool, sprayEmissions, sprayEmissionsInto, SPRAY_LIFE_MAX, SPRAY_MAX_PARTICLES, SPRAY_MAX_SPAWN_PER_FRAME } from './spray-math';
import { SKI_HALF_SPACING } from './trail-math';

function rider(over: Partial<RiderState> = {}): RiderState {
  return { x: 0, y: 5, z: 0, vx: 10, vy: 0, vz: 0, heading: 0, edge: 0, tuck: false, braking: false, grounded: true, pisteId: 'p', pisteDistance: 1, rock: false, pushing: false, pushPhase: 0, ...over };
}

describe('Schneestaub: Auslösung', () => {
  it('der Puffer ist für die höchste Stufe angelegt (400 Partikel = sprayMax von „hoch“)', () => {
    expect(SPRAY_MAX_PARTICLES).toBe(400);
  });

  it('sprayEmissionsInto liefert dasselbe wie sprayEmissions, ohne Zuteilung (feste Objekte)', () => {
    const buffer = createEmissionBuffer();
    const first = buffer[0]!;
    const n = sprayEmissionsInto(rider({ braking: true, pisteId: null, pisteDistance: null, edge: 0.7 }), buffer);
    expect(n).toBe(3);
    expect(buffer.slice(0, n).map((e) => e.kind)).toEqual(['brake', 'carve', 'powder']);
    expect(buffer[0]).toBe(first);
    expect(sprayEmissionsInto(rider(), buffer)).toBe(0);
  });

  it('Überdrehen (Kantwinkel am Anschlag) verstärkt den Carve-Staub', () => {
    const soft = sprayEmissions(rider({ edge: 0.7 }))[0]!;
    const hard = sprayEmissions(rider({ edge: 1 }))[0]!;
    expect(hard.rate).toBeGreaterThan(soft.rate * 1.3);
  });

  it('auf der Piste im Geradeausfahren nichts', () => {
    expect(sprayEmissions(rider())).toEqual([]);
  });

  it('Bremsen löst Staub aus, erst ab etwas Tempo', () => {
    expect(sprayEmissions(rider({ braking: true })).map((e) => e.kind)).toEqual(['brake']);
    expect(sprayEmissions(rider({ braking: true, vx: 1 }))).toEqual([]);
  });

  it('starke Kurvenlage über 0,5 und Tempo über 6 m/s löst Carving-Staub aus, in beiden Richtungen', () => {
    expect(sprayEmissions(rider({ edge: 0.6 })).map((e) => e.kind)).toEqual(['carve']);
    expect(sprayEmissions(rider({ edge: -0.6 })).map((e) => e.kind)).toEqual(['carve']);
    expect(sprayEmissions(rider({ edge: 0.4 }))).toEqual([]);
    expect(sprayEmissions(rider({ edge: 0.8, vx: 5 }))).toEqual([]);
  });

  it('Tiefschnee löst die Pulverwolke aus (mehr als Carving), Bremsen im Pulver beides; in der Luft nichts', () => {
    const powder = sprayEmissions(rider({ pisteId: null, pisteDistance: null }));
    expect(powder.map((e) => e.kind)).toEqual(['powder']);
    const kinds = sprayEmissions(rider({ pisteId: null, pisteDistance: null, braking: true })).map((e) => e.kind);
    expect(kinds).toEqual(['brake', 'powder']);
    expect(sprayEmissions(rider({ pisteId: null, pisteDistance: null, rock: true }))).toEqual([]);
    expect(sprayEmissions(rider({ braking: true, grounded: false }))).toEqual([]);
    const carve = sprayEmissions(rider({ edge: 0.6 }))[0]!;
    expect(powder[0]!.rate).toBeGreaterThan(carve.rate);
  });
});

describe('Schneestaub: Pool', () => {
  it('Rate × Zeit ergibt Partikel; ohne Auslösung keine', () => {
    const pool = new SprayPool(400, 150);
    expect(pool.emit(rider(), 1)).toBe(0);
    const spawned = pool.emit(rider({ braking: true }), 0.25);
    expect(spawned).toBeGreaterThan(5);
    expect(pool.count).toBe(spawned);
  });

  it('Kapazität 0 nimmt nichts auf; der Pool läuft nie über', () => {
    const none = new SprayPool(400, 0);
    expect(none.emit(rider({ braking: true }), 1)).toBe(0);
    const pool = new SprayPool(400, 20);
    for (let i = 0; i < 20; i++) pool.emit(rider({ braking: true }), 0.1);
    expect(pool.count).toBeLessThanOrEqual(20);
  });

  it('deckelt die Zahl neuer Partikel je Bild', () => {
    const pool = new SprayPool(400, 400);
    expect(pool.emit(rider({ braking: true }), 5)).toBeLessThanOrEqual(SPRAY_MAX_SPAWN_PER_FRAME);
  });

  it('ist deterministisch: gleiche Folge, gleiche Partikel', () => {
    const run = () => {
      const pool = new SprayPool(400, 150);
      for (let i = 0; i < 30; i++) {
        pool.emit(rider({ braking: true, x: i }), 1 / 30);
        pool.step(1 / 30);
      }
      return [pool.count, ...Array.from(pool.px.slice(0, 5)), ...Array.from(pool.vy.slice(0, 5))];
    };
    expect(run()).toEqual(run());
  });

  it('Partikel fliegen seitlich und nach oben, fallen und sind nach der Lebensdauer weg', () => {
    const pool = new SprayPool(400, 150);
    pool.spawn('brake', rider({ vx: 10 }));
    expect(pool.count).toBe(1);
    // Seitlich: bei Richtung +x ist quer die z-Achse.
    expect(Math.abs(pool.vz[0]!)).toBeGreaterThan(1);
    expect(pool.vy[0]!).toBeGreaterThan(1);
    const y0 = pool.py[0]!;
    pool.step(0.05);
    const peak = pool.py[0]!;
    expect(peak).toBeGreaterThan(y0);
    let vyBefore = pool.vy[0]!;
    pool.step(0.1);
    expect(pool.vy[0]!).toBeLessThan(vyBefore);
    vyBefore = 0;
    for (let t = 0; t < SPRAY_LIFE_MAX + 0.2; t += 0.05) pool.step(0.05);
    expect(pool.count).toBe(0);
  });

  it('auf Fels oder Straße (snow = false) entsteht nichts', () => {
    const pool = new SprayPool(400, 150);
    expect(pool.emit(rider({ braking: true }), 0.5, false)).toBe(0);
    expect(pool.count).toBe(0);
    expect(pool.emit(rider({ braking: true }), 0.5, true)).toBeGreaterThan(0);
  });

  it('Bremsen/Pflug: Partikel starten an den Skiern und fliegen nach vorn-außen (relativ zum Fahrer)', () => {
    const pool = new SprayPool(400, 150);
    for (let i = 0; i < 60; i++) pool.spawn('brake', rider({ vx: 0, vz: 0 }));
    for (let i = 0; i < 60; i++) {
      expect(pool.px[i]!).toBeGreaterThan(0);
      expect(Math.abs(pool.pz[i]!)).toBeGreaterThanOrEqual(0.1 - 1e-6);
      expect(pool.vx[i]!).toBeGreaterThan(0);
      expect(Math.abs(pool.vz[i]!)).toBeGreaterThan(1);
      expect(Math.sign(pool.vz[i]!)).toBe(Math.sign(pool.pz[i]!));
    }
    const sides = new Set(Array.from(pool.pz.slice(0, 60)).map(Math.sign));
    expect(sides.size).toBe(2);
  });

  it('Carven: Partikel starten am äußeren Kantenski, hinter der Mitte, und fliegen nach außen und leicht zurück', () => {
    const pool = new SprayPool(400, 150);
    for (let i = 0; i < 40; i++) pool.spawn('carve', rider({ edge: 0.7, vx: 0, vz: 0 }));
    for (let i = 0; i < 40; i++) {
      // Neigung nach rechts: der linke Ski (negatives z bei Richtung +x) ist außen.
      expect(pool.pz[i]!).toBeLessThan(0);
      expect(pool.pz[i]!).toBeLessThanOrEqual(-SKI_HALF_SPACING + 1e-6);
      expect(pool.px[i]!).toBeLessThan(0);
      expect(pool.vx[i]!).toBeLessThanOrEqual(0);
    }
    const left = new SprayPool(400, 150);
    for (let i = 0; i < 20; i++) left.spawn('carve', rider({ edge: -0.7, vx: 0, vz: 0 }));
    for (let i = 0; i < 20; i++) expect(left.pz[i]!).toBeGreaterThan(0);
  });

  it('Carving wirft nach außen: Neigung nach rechts wirft nach links', () => {
    const pool = new SprayPool(400, 150);
    for (let i = 0; i < 20; i++) pool.spawn('carve', rider({ edge: 0.7, vx: 0 }));
    // Rechts bei Richtung +x ist +z, nach links heißt negatives z.
    for (let i = 0; i < 20; i++) expect(pool.vz[i]!).toBeLessThan(0);
  });

  it('Pulverwolke wird höher geworfen als Bremsstaub', () => {
    const a = new SprayPool(400, 150);
    const b = new SprayPool(400, 150);
    for (let i = 0; i < 40; i++) {
      a.spawn('brake', rider({ vx: 0 }));
      b.spawn('powder', rider({ vx: 0 }));
    }
    const mean = (p: SprayPool) => Array.from(p.vy.slice(0, 40)).reduce((s, v) => s + v, 0) / 40;
    expect(mean(b)).toBeGreaterThan(mean(a));
  });

  it('blendet ein und verblasst: Alpha am Anfang 0, in der Mitte hoch, am Ende klein', () => {
    const pool = new SprayPool(400, 150);
    pool.spawn('brake', rider());
    expect(pool.alpha(0)).toBe(0);
    pool.age[0] = pool.life[0]! * 0.2;
    const mid = pool.alpha(0);
    pool.age[0] = pool.life[0]! * 0.95;
    expect(mid).toBeGreaterThan(0.5);
    expect(pool.alpha(0)).toBeLessThan(0.02);
  });

  it('reset leert den Pool und setzt die Kapazität', () => {
    const pool = new SprayPool(400, 150);
    pool.emit(rider({ braking: true }), 0.5);
    pool.reset(50);
    expect(pool.count).toBe(0);
    expect(pool.capacity).toBe(50);
  });
});

describe('Schneestaub: Scheiben-Textur', () => {
  it('weich: Mitte deckend, Rand und Ecken durchsichtig', () => {
    const n = 16;
    const data = softDiscPixels(n);
    expect(data.length).toBe(n * n * 4);
    const alphaAt = (x: number, y: number) => data[(y * n + x) * 4 + 3]!;
    expect(alphaAt(7, 7)).toBeGreaterThan(200);
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(0, 7)).toBeLessThan(30);
    expect(alphaAt(7, 7)).toBeGreaterThan(alphaAt(3, 7));
  });
});

describe('Hartes Bremsen', () => {
  it('die Härte ist 0 unter der Schwelle, 1 ab voller Härte und dazwischen stetig', () => {
    expect(hardBrake(HARD_BRAKE_FROM - 1)).toBe(0);
    expect(hardBrake(HARD_BRAKE_FULL + 5)).toBe(1);
    let last = 0;
    for (let v = HARD_BRAKE_FROM; v <= HARD_BRAKE_FULL; v += 0.5) {
      expect(hardBrake(v)).toBeGreaterThanOrEqual(last);
      last = hardBrake(v);
    }
  });

  it('bei hohem Tempo bremst der Staubschwall deutlich dichter als die einfache Formel', () => {
    const slow = sprayEmissions(rider({ braking: true, vx: 5 }))[0]!;
    const fast = sprayEmissions(rider({ braking: true, vx: 18 }))[0]!;
    expect(slow.rate).toBeCloseTo(50 + 6 * 5, 9);
    expect(fast.rate).toBeGreaterThan(2 * (50 + 6 * 18) * 0.99);
  });

  it('harte Bremsung wirft den Staub höher, weiter und länger als eine sanfte', () => {
    const soft = new SprayPool(400);
    const hard = new SprayPool(400);
    for (let i = 0; i < 100; i++) {
      soft.spawn('brake', rider({ braking: true, vx: 4 }));
      hard.spawn('brake', rider({ braking: true, vx: 18 }));
    }
    const mean = (a: Float32Array, n: number): number => a.slice(0, n).reduce((sum, v) => sum + v, 0) / n;
    expect(mean(hard.vy, 100)).toBeGreaterThan(mean(soft.vy, 100) * 1.3);
    expect(mean(hard.life, 100)).toBeGreaterThan(mean(soft.life, 100) * 1.2);
    expect(mean(hard.vx.map(Math.abs), 100)).toBeGreaterThan(mean(soft.vx.map(Math.abs), 100));
  });
});
