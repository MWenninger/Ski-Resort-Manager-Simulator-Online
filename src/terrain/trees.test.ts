import { describe, expect, it } from 'vitest';
import { createLiftUsage, type Lift, type Piste } from '../core/state';
import { createFixtureTerrain } from '../core/testing/fixture';
import type { Terrain } from '../core/terrain';
import { generateTerrain } from './index';
import { testMountain } from '../testing/mountain';
import { deltaBounds, cellKey } from '../core/terrain-edits';
import { HOTEL_BED_STEP, HOTEL_DEPTH, HOTEL_START_BEDS, HOTEL_WIDTH } from '../core/hotel';
import { accessRoadPoints, parkingBlocks, ROAD_WIDTH } from '../core/parking';
import {
  clearingKey,
  computeClearing,
  createForestDensity,
  FOREST_TRANSITION_WIDTH,
  HOTEL_CLEARING_MARGIN,
  meadowBlend,
  PISTE_CLEARING_MARGIN,
  placeTrees,
  ROAD_CLEARING_HALF_WIDTH,
  TreeField,
  isSolitarySpot,
  SOLITARY_MEADOW_END,
  TreeIndex,
  YOUNG_SCALE_MAX,
  treeLineDistance,
} from './trees';

describe('Bäume', () => {
  const terrain = testMountain(4242);
  const trees = placeTrees(terrain, 4242);

  it('stehen deterministisch im Waldgürtel, nur im Übergangsstreifen reichen sie in die Matte', () => {
    const again = placeTrees(terrain, 4242);
    expect(again.count).toBe(trees.count);
    expect(Array.from(again.x.slice(0, 50))).toEqual(Array.from(trees.x.slice(0, 50)));
    expect(trees.count).toBeGreaterThan(10_000);
    expect(trees.count).toBeLessThan(50_000);
    for (let k = 0; k < trees.count; k += 7) {
      const x = trees.x[k]!;
      const z = trees.z[k]!;
      const zone = terrain.zoneAt(x, z);
      expect(['forest', 'valley', 'meadow']).toContain(zone);
      // Hinter dem Streifen stehen nur Einzelbäume (`isSolitarySpot`), nie Wald.
      if (zone === 'meadow') expect(treeLineDistance(terrain, x, z) < FOREST_TRANSITION_WIDTH || isSolitarySpot(terrain, x, z)).toBe(true);
      else expect(trees.y[k]!).toBeLessThan(terrain.treeLine);
    }
  });

  it('werden zur Baumgrenze hin lichter', () => {
    const top = terrain.treeLine;
    let low = 0;
    let high = 0;
    for (let k = 0; k < trees.count; k++) {
      const h = trees.y[k]!;
      if (h >= top - 650 && h < top - 400) low++;
      else if (h >= top - 250) high++;
    }
    expect(high).toBeLessThan(low);
  });

  it('funktionieren auch mit anderem Gelände (Fixture)', () => {
    const fixtureTrees = placeTrees(createFixtureTerrain(), 1);
    expect(fixtureTrees.count).toBeGreaterThan(0);
  });

  it('werden unter Hütten, Garagen und Stationen ausgeblendet', () => {
    const t = placeTrees(createFixtureTerrain(), 7);
    const index = new TreeIndex(t);
    const lift: Lift = {
      id: 'lift-2',
      type: 'chair8',
      bottom: { x: -300, z: 150 },
      top: { x: -300, z: -100 },
      capacityPerMinute: 20,
      speed: 5,
      builtAt: 0,
      feeder: true,
      usage: createLiftUsage(0),
    };
    const hut = { position: { x: 200, z: 0 } };
    const garage = { position: { x: 400, z: 0 } };
    const cleared = computeClearing(t, index, [], [lift], undefined, [hut], [garage]);
    let inside = 0;
    for (let k = 0; k < t.count; k++) {
      const x = t.x[k]!;
      const z = t.z[k]!;
      const near = Math.hypot(x - 200, z) < 17 || Math.hypot(x - 400, z) < 27 || Math.hypot(x + 300, z - 150) < 17 || Math.hypot(x + 300, z + 100) < 17;
      if (near) {
        inside++;
        expect(cleared[k]).toBe(1);
      }
    }
    expect(inside).toBeGreaterThan(0);
    expect(clearingKey([], [], undefined, [{ id: 'hut-1', position: { x: 1, z: 2 } }])).not.toBe(clearingKey([], [], undefined, []));
  });

  it('werden unter Hotels (gedrehter Grundriss mit Rand) ausgeblendet, daneben bleiben sie', () => {
    const t = placeTrees(createFixtureTerrain(), 7);
    const index = new TreeIndex(t);
    for (const rotation of [0, 0.7, Math.PI / 2]) {
      const hotel = { position: { x: 100, z: 50 }, rotation };
      const cleared = computeClearing(t, index, [], [], undefined, [], [], [hotel]);
      let inside = 0;
      let outside = 0;
      for (let k = 0; k < t.count; k++) {
        // Lokale Koordinaten wie in der Darstellung: lokal +x ist (cos r, −sin r), lokal +z ist (sin r, cos r).
        const dx = t.x[k]! - 100;
        const dz = t.z[k]! - 50;
        const lx = dx * Math.cos(rotation) - dz * Math.sin(rotation);
        const lz = dx * Math.sin(rotation) + dz * Math.cos(rotation);
        if (Math.abs(lx) <= HOTEL_WIDTH / 2 && Math.abs(lz) <= HOTEL_DEPTH / 2 + HOTEL_CLEARING_MARGIN) {
          inside++;
          expect(cleared[k]).toBe(1);
        } else if (Math.abs(lx) > HOTEL_WIDTH / 2 + HOTEL_DEPTH / 2 + HOTEL_CLEARING_MARGIN + 1 || Math.abs(lz) > HOTEL_DEPTH / 2 + HOTEL_CLEARING_MARGIN + 1) {
          outside++;
          expect(cleared[k]).toBe(0);
        }
      }
      expect(inside).toBeGreaterThan(0);
      expect(outside).toBeGreaterThan(0);
    }
    // Ohne Hotels bleibt alles stehen.
    expect(computeClearing(t, index, [], []).some((c) => c === 1)).toBe(false);
  });

  it('Kennung der Schneisen ändert sich mit Hotel, Lage, Drehung und Ausbaustufe', () => {
    const hotel = { id: 'hotel-1', position: { x: 1, z: 2 }, beds: HOTEL_START_BEDS };
    const base = clearingKey([], [], undefined, [], []);
    const withHotel = clearingKey([], [], undefined, [], [hotel]);
    expect(withHotel).not.toBe(base);
    expect(clearingKey([], [], undefined, [], [hotel])).toBe(withHotel);
    expect(clearingKey([], [], undefined, [], [{ ...hotel, beds: HOTEL_START_BEDS + HOTEL_BED_STEP }])).not.toBe(withHotel);
    expect(clearingKey([], [], undefined, [], [{ ...hotel, position: { x: 5, z: 2 } }])).not.toBe(withHotel);
    expect(clearingKey([], [], undefined, [], [{ ...hotel, rotation: 1 }])).not.toBe(withHotel);
  });

  it('werden unter Pisten und Liften ausgeblendet', () => {
    const t = placeTrees(createFixtureTerrain(), 7);
    const index = new TreeIndex(t);
    const piste: Piste = {
      id: 'piste-1',
      points: [
        { x: 0, z: -100 },
        { x: 0, z: 150 },
      ],
      difficulty: 'red',
      width: 30,
      builtAt: 0,
      condition: 100,
    };
    const lift: Lift = {
      id: 'lift-2',
      type: 'chair4',
      bottom: { x: -200, z: 150 },
      top: { x: -200, z: -100 },
      capacityPerMinute: 20,
      speed: 5,
      builtAt: 0,
      feeder: true,
      usage: createLiftUsage(0),
    };
    const none = computeClearing(t, index, [], []);
    expect(none.every((v) => v === 0)).toBe(true);
    const cleared = computeClearing(t, index, [piste], [lift]);
    const radius = piste.width / 2 + PISTE_CLEARING_MARGIN;
    let removed = 0;
    for (let k = 0; k < t.count; k++) {
      const x = t.x[k]!;
      const z = t.z[k]!;
      const nearPiste = Math.abs(x) < radius && z > -100 && z < 150;
      const nearLift = Math.abs(x + 200) < 10 && z > -100 && z < 150;
      if (nearPiste || nearLift) expect(cleared[k]).toBe(1);
      if (cleared[k] === 1) removed++;
      // Weit weg bleibt alles stehen.
      if (Math.abs(x) > radius + 1 && Math.abs(x + 200) > 11) expect(cleared[k]).toBe(0);
    }
    expect(removed).toBeGreaterThan(0);
  });

  it('werden auf dem Parkplatz (mit Rand) und unter der Anfahrtsstraße ausgeblendet', () => {
    expect(ROAD_CLEARING_HALF_WIDTH).toBe(ROAD_WIDTH / 2 + PISTE_CLEARING_MARGIN);
    const t = placeTrees(createFixtureTerrain(), 7);
    const index = new TreeIndex(t);
    // Parkplatz mitten im Waldstück des Fixtures (z = 0 bis 183): zwei Flächen, dazu die Anfahrtsstraße nach Osten.
    const parking = { position: { x: 0, z: 90 }, capacity: 200 };
    const blocks = parkingBlocks(parking);
    const access = accessRoadPoints(parking);
    const cleared = computeClearing(t, index, [], [], parking);
    let removed = 0;
    for (let k = 0; k < t.count; k++) {
      const x = t.x[k]!;
      const z = t.z[k]!;
      const onLot = blocks.some((b) => x > b.x0 - 0.5 && x < b.x1 + 0.5 && z > b.z0 - 0.5 && z < b.z1 + 0.5);
      if (onLot) expect(cleared[k]).toBe(1);
      if (cleared[k] === 1) removed++;
    }
    expect(removed).toBeGreaterThan(0);
    // Weit weg von Fläche und Straße bleibt der Wald stehen.
    const near = (x: number, z: number): boolean =>
      blocks.some((b) => x > b.x0 - 14 && x < b.x1 + 14 && z > b.z0 - 14 && z < b.z1 + 14) ||
      access.some((p) => Math.hypot(p.x - x, p.z - z) < ROAD_CLEARING_HALF_WIDTH + 24);
    for (let k = 0; k < t.count; k++) if (!near(t.x[k]!, t.z[k]!)) expect(cleared[k]).toBe(0);
    // Die Kennung ändert sich mit dem Ausbau.
    expect(clearingKey([], [], parking)).not.toBe(clearingKey([], [], { ...parking, capacity: 300 }));
    expect(clearingKey([], [], parking)).not.toBe(clearingKey([], []));
  });

  it('erkennen Änderungen an Pisten und Liften über die Kennung', () => {
    const piste: Piste = {
      id: 'piste-1',
      points: [
        { x: 0, z: 0 },
        { x: 10, z: 100 },
      ],
      difficulty: 'blue',
      width: 30,
      builtAt: 0,
      condition: 100,
    };
    const a = clearingKey([piste], []);
    expect(clearingKey([piste], [])).toBe(a);
    expect(clearingKey([], [])).not.toBe(a);
    expect(clearingKey([{ ...piste, width: 40 }], [])).not.toBe(a);
    expect(clearingKey([{ ...piste, points: [{ x: 0, z: 0 }, { x: 20, z: 100 }] }], [])).not.toBe(a);
  });
});

describe('Übergang Wald → Matte', () => {
  // Fixture: 30 % Steigung, Baumgrenze bei 60 m (z = 0); Richtung -z geht es bergauf, treeLineDistance = -z.
  const fixture = createFixtureTerrain();
  const density = createForestDensity(fixture, 4242);
  const columns: number[] = [];
  for (let x = -400; x <= 400; x += 20) columns.push(x);

  it('die Dichte springt an der Zonengrenze nicht (kleiner Grenzwert je 2 m, vorher fiel sie hart ab)', () => {
    let maxStep = 0;
    for (const x of columns) {
      let previous = density(x, 150);
      for (let z = 148; z >= -300; z -= 2) {
        const p = density(x, z);
        maxStep = Math.max(maxStep, Math.abs(p - previous));
        previous = p;
      }
      // Direkt beiderseits der Grenze (±1 m) liegen die Werte dicht beieinander.
      expect(Math.abs(density(x, 1) - density(x, -1)), `x=${x}`).toBeLessThan(0.01);
    }
    expect(maxStep).toBeLessThan(0.03);
  });

  it('in der Matte fällt die mittlere Dichte mit dem Abstand zur Grenze ab und ist nach der Übergangsbreite null', () => {
    const mean = (from: number, to: number): number => {
      let sum = 0;
      let n = 0;
      for (const x of columns) {
        for (let d = from; d < to; d += 2) {
          sum += density(x, -d);
          n++;
        }
      }
      return sum / n;
    };
    const bins = [0, 40, 80, 120, FOREST_TRANSITION_WIDTH].map((from, i, all) => (i + 1 < all.length ? mean(from, all[i + 1]!) : 0));
    for (let i = 1; i < bins.length - 1; i++) expect(bins[i]!, `Streifen ${i}`).toBeLessThan(bins[i - 1]!);
    expect(bins[0]!).toBeGreaterThan(0.05);
    for (const x of columns) {
      for (let d = FOREST_TRANSITION_WIDTH; d <= 300; d += 10) expect(density(x, -d)).toBe(0);
    }
  });

  it('Abstand zur Zonengrenze: negativ im Wald, positiv in der Matte, 0 an der Baumgrenze', () => {
    expect(treeLineDistance(fixture, 0, 0)).toBeCloseTo(0, 6);
    expect(treeLineDistance(fixture, 0, 50)).toBeCloseTo(-50, 6);
    expect(treeLineDistance(fixture, 0, -80)).toBeCloseTo(80, 6);
  });

  it('das Bodenmaß meadowBlend läuft beiderseits der Grenze stetig und monoton von Wald (0) zu Matte (1)', () => {
    expect(meadowBlend(fixture, 0, 0)).toBeCloseTo(0.5, 2);
    let previous = -1;
    let maxStep = 0;
    for (let z = 100; z >= -300; z -= 1) {
      const b = meadowBlend(fixture, 0, z);
      if (z < 100) {
        expect(b).toBeGreaterThanOrEqual(previous - 1e-9);
        maxStep = Math.max(maxStep, b - previous);
      }
      previous = b;
    }
    // Der Sprung des Bodenmaßes je Meter bleibt klein (vorher sprang die Farbe an der Grenze).
    expect(maxStep).toBeLessThan(0.02);
    expect(meadowBlend(fixture, 0, -FOREST_TRANSITION_WIDTH)).toBeCloseTo(1, 2);
    expect(meadowBlend(fixture, 0, FOREST_TRANSITION_WIDTH)).toBeLessThan(0.05);
  });

  it('Bäume stehen auch in der Matte, nur innerhalb des Streifens, und sind dort kleiner', () => {
    const set = placeTrees(fixture, 7);
    let meadowCount = 0;
    let meadowScale = 0;
    let forestCount = 0;
    let forestScale = 0;
    for (let k = 0; k < set.count; k++) {
      const x = set.x[k]!;
      const z = set.z[k]!;
      const zone = fixture.zoneAt(x, z);
      if (zone === 'meadow') {
        expect(treeLineDistance(fixture, x, z) < FOREST_TRANSITION_WIDTH || isSolitarySpot(fixture, x, z)).toBe(true);
        meadowCount++;
        meadowScale += set.scale[k]!;
      } else if (zone === 'forest') {
        forestCount++;
        forestScale += set.scale[k]!;
      }
    }
    expect(meadowCount).toBeGreaterThan(20);
    expect(forestCount).toBeGreaterThan(meadowCount);
    expect(meadowScale / meadowCount).toBeLessThan(forestScale / forestCount);
  });

  it('TreeField.update an der Waldgrenze gleicht einer vollständigen Neuberechnung', () => {
    const local = testMountain(4242);
    const field = new TreeField(local, 4242);
    // Waldgrenze des Bergs bei etwa (1720, -1240); Rasterpunkte ±100 m darum um 12 m anheben.
    const deltas: Record<string, number> = {};
    const ix0 = Math.round((1720 + 3000) / 10) - 10;
    const iz0 = Math.round((-1240 + 2000) / 10) - 10;
    for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) deltas[cellKey(ix0 + i, iz0 + j)] = 12;
    local.setDeltas(deltas, 1);
    field.update(deltaBounds(deltas)!);
    const fresh = placeTrees(local, 4242);
    const partial = field.toSet();
    expect(partial.count).toBe(fresh.count);
    expect(Array.from(partial.y)).toEqual(Array.from(fresh.y));
    expect(Array.from(partial.scale)).toEqual(Array.from(fresh.scale));
  });
});

describe('Seed-Determinismus (Berg und Bäume)', () => {
  /** Fingerabdruck aller Baumdaten (Standort, Größe, Drehung, Helligkeit). */
  function treeHash(seed: number, terrain: Terrain): { count: number; hash: string } {
    const set = placeTrees(terrain, seed);
    let h = 2166136261 >>> 0;
    const mix = (value: number): void => {
      h ^= Math.round(value * 1000) | 0;
      h = Math.imul(h, 16777619) >>> 0;
    };
    for (let k = 0; k < set.count; k++) {
      mix(set.x[k]!);
      mix(set.y[k]!);
      mix(set.z[k]!);
      mix(set.scale[k]!);
      mix(set.rotation[k]!);
      mix(set.shade[k]!);
    }
    return { count: set.count, hash: h.toString(16) };
  }

  /** Je Seed einmal gerechnet (auf dem zwischengespeicherten Berg); der Determinismus-Test vergleicht dagegen einen frisch erzeugten. */
  const cachedHashes = new Map<number, { count: number; hash: string }>();
  function cachedTreeHash(seed: number): { count: number; hash: string } {
    let result = cachedHashes.get(seed);
    if (!result) {
      result = treeHash(seed, testMountain(seed));
      cachedHashes.set(seed, result);
    }
    return result;
  }

  it('gleicher Seed gibt bei mehreren Seeds identische Baumstandorte', () => {
    for (const seed of [1, 4242, 987654]) {
      const first = cachedTreeHash(seed);
      expect(first.count).toBeGreaterThan(1000);
      // zweiter Lauf unabhängig: frisch erzeugter Berg, kein Zwischenspeicher
      expect(treeHash(seed, generateTerrain(seed))).toEqual(first);
    }
  }, 60_000);

  it('der Berg selbst ist reproduzierbar (Höhen, Ankunftsort, Baumgrenze)', () => {
    const a = testMountain(4242);
    const b = generateTerrain(4242); // unabhängig frisch erzeugt
    expect(b.arrival).toEqual(a.arrival);
    expect(b.treeLine).toBe(a.treeLine);
    for (const [x, z] of [[0, 0], [-700, 400], [900, -1200], [300, 1500]] as const) {
      expect(b.heightAt(x, z)).toBe(a.heightAt(x, z));
      expect(b.zoneAt(x, z)).toBe(a.zoneAt(x, z));
    }
  });

  it('andere Seeds geben andere Bäume', () => {
    const seen = new Set<string>();
    for (const seed of [1, 2, 4242, 987654]) seen.add(cachedTreeHash(seed).hash);
    expect(seen.size).toBe(4);
  });

  it('TreeField.update im Änderungsbereich gleicht einer vollständigen Neuberechnung', () => {
    const local = testMountain(4242);
    const field = new TreeField(local, 4242);
    // Rasterpunkte um den Ankunftsort ± 600 m im Waldgürtel: eine Beule von 20 m.
    const deltas: Record<string, number> = {};
    const ix0 = Math.round((local.arrival.x + 3000) / 10) + 40;
    const iz0 = Math.round((local.arrival.z + 2000) / 10) + 40;
    for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) deltas[cellKey(ix0 + i, iz0 + j)] = 20;
    local.setDeltas(deltas, 1);
    const bounds = deltaBounds(deltas)!;
    field.update(bounds);
    const fresh = placeTrees(local, 4242);
    const partial = field.toSet();
    expect(partial.count).toBe(fresh.count);
    expect(Array.from(partial.y)).toEqual(Array.from(fresh.y));
    expect(Array.from(partial.scale)).toEqual(Array.from(fresh.scale));
  });
});

describe('Stabile Baum-Kennung und Schneisen-Kennung', () => {
  it('Kandidaten-Id je Baum: gleiche (x, z) behalten ihre Id nach einer Geländeänderung mit anderer Baumzahl', () => {
    const local = testMountain(4242);
    const field = new TreeField(local, 4242);
    const before = field.toSet();
    expect(before.id).toBeInstanceOf(Uint32Array);
    const idAt = new Map<string, number>();
    for (let k = 0; k < before.count; k++) idAt.set(`${before.x[k]},${before.z[k]}`, before.id[k]!);
    const deltas: Record<string, number> = {};
    // Mitten im Wald: um den mittleren Baum des Satzes herum.
    const mid = Math.floor(before.count / 2);
    const ix0 = Math.round((before.x[mid]! + 3000) / 10) - 10;
    const iz0 = Math.round((before.z[mid]! + 2000) / 10) - 10;
    // Schachbrett aus Spitzen: steile Hänge, damit Bäume verschwinden und die Baumzahl sinkt.
    for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) deltas[cellKey(ix0 + i, iz0 + j)] = (i + j) % 2 === 0 ? 60 : 0;
    local.setDeltas(deltas, 1);
    field.update(deltaBounds(deltas)!);
    const after = field.toSet();
    expect(after.count).not.toBe(before.count);
    let common = 0;
    for (let k = 0; k < after.count; k++) {
      const old = idAt.get(`${after.x[k]},${after.z[k]}`);
      if (old === undefined) continue;
      common++;
      expect(after.id[k]).toBe(old);
    }
    expect(common).toBeGreaterThan(1000);
  });

  it('clearingKey ändert sich, wenn ein Mittelpunkt um (k, −3k) verschoben wird (die alte Prüfsumme x·3+z blieb gleich)', () => {
    const base: Piste = {
      id: 'p1',
      width: 20,
      difficulty: 'red',
      points: [
        { x: 0, z: 0 },
        { x: 100, z: 50 },
        { x: 200, z: 100 },
      ],
    } as unknown as Piste;
    const moved = { ...base, points: base.points.map((q, i) => (i === 1 ? { x: q.x + 1, z: q.z - 3 } : { ...q })) };
    expect(clearingKey([moved], [])).not.toBe(clearingKey([base], []));
  });
});

describe('Junge Bäume und Einzelbäume', () => {
  const terrain = testMountain(4242);
  const trees = placeTrees(terrain, 4242);
  const density = createForestDensity(terrain, 4242);

  it('im lichten Saum stehen mehr junge (kleine) Bäume als im dichten Wald', () => {
    let fringe = 0;
    let fringeYoung = 0;
    let dense = 0;
    let denseYoung = 0;
    for (let k = 0; k < trees.count; k++) {
      const x = trees.x[k]!;
      const z = trees.z[k]!;
      if (isSolitarySpot(terrain, x, z) && density(x, z) === 0) continue;
      const d = density(x, z);
      // Junge Bäume haben höchstens `YOUNG_SCALE_MAX` der Größe 0,75 bis 1,35 (mal Höhenfaktor): deutlich unter 0,75 mal 0,65.
      const young = trees.scale[k]! < 0.75 * YOUNG_SCALE_MAX * 1.35;
      if (d < 0.1) {
        fringe++;
        if (young) fringeYoung++;
      } else if (d > 0.45) {
        dense++;
        if (young) denseYoung++;
      }
    }
    expect(fringe).toBeGreaterThan(100);
    expect(dense).toBeGreaterThan(1000);
    expect(fringeYoung / fringe).toBeGreaterThan(2 * (denseYoung / dense));
    expect(fringeYoung / fringe).toBeGreaterThan(0.3);
  });

  it('Einzelbäume stehen hinter dem Übergangsstreifen bis SOLITARY_MEADOW_END, sparsam und nie im Wald', () => {
    let beyond = 0;
    for (let k = 0; k < trees.count; k++) {
      const x = trees.x[k]!;
      const z = trees.z[k]!;
      if (terrain.zoneAt(x, z) !== 'meadow') continue;
      const d = treeLineDistance(terrain, x, z);
      if (d >= FOREST_TRANSITION_WIDTH) {
        beyond++;
        expect(d).toBeLessThan(SOLITARY_MEADOW_END);
        expect(terrain.slopeAt(x, z)).toBeLessThanOrEqual(0.5);
      }
    }
    expect(beyond).toBeGreaterThan(5);
    // Einzelbäume sind spärlich: viel weniger als Bäume im Streifen.
    expect(beyond).toBeLessThan(trees.count * 0.05);
  });

  it('die bisherigen Wald-Standorte bleiben bis auf Einzelbäume unverändert (Zufallsstrom des Seeds unberührt)', () => {
    // Zwei Läufe gleich; Einzelbäume nur dort, wo `isSolitarySpot` gilt, alle übrigen Bäume stehen auf Rasterzellen mit Walddichte.
    const again = placeTrees(terrain, 4242);
    expect(Array.from(again.id)).toEqual(Array.from(trees.id));
    let forestTrees = 0;
    for (let k = 0; k < trees.count; k++) if (density(trees.x[k]!, trees.z[k]!) > 0) forestTrees++;
    expect(forestTrees).toBeGreaterThan(trees.count * 0.9);
  });
});
