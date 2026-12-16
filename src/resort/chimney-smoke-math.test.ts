// Wächter G3: Rauch der Kamine (reine Rechnung): Spiegel des Shaders, Auswahl, Puffer, Lagen der Kamine.
import { describe, expect, it } from 'vitest';
import { HOTEL_DEPTH, HOTEL_WIDTH } from '../core/hotel';
import { lodgeWidth } from '../core/building-dims';
import {
  SMOKE_LIFE,
  SMOKE_OPACITY,
  SMOKE_PER_CHIMNEY,
  SMOKE_TIME_WRAP,
  SMOKE_VERTEX_BEGIN,
  SMOKE_VERTEX_SIZE,
  chooseChimneys,
  fillSmokePoints,
  smokeAge,
  smokeAlpha,
  smokeOffset,
  smokePuffPixels,
  smokeSize,
  smokeTime,
} from './chimney-smoke-math';
import { HOTEL_CHIMNEY_X, HOTEL_CHIMNEY_Z, LODGE_CHIMNEY_BASE, chimneyWorld, hotelChimneyTop, hotelSmokeSpot, lodgeChimneyXs, lodgeSmokeSpots } from './chimney-spots';
import { buildHotelParts } from './hotel-render';
import { createHutResources } from './hut-render';
import * as THREE from 'three';

describe('Rauch: Spiegel der Shader-Gleichungen', () => {
  it('Alter bleibt in [0, 1), wächst mit der Zeit und läuft nach der Lebensdauer um; Zeitumlauf bricht das Alter nicht', () => {
    for (const rand of [0, 0.37, 0.99]) {
      for (const t of [0, 1.7, 100, 3599.9]) {
        const a = smokeAge(t, rand);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThan(1);
      }
      expect(smokeAge(5 + SMOKE_LIFE, rand)).toBeCloseTo(smokeAge(5, rand), 9);
      // Der Umlauf der Zeit-Uniform (3600 s) ist ein ganzes Vielfaches der Lebensdauer: kein Sprung.
      expect(smokeAge(smokeTime(3600 + 2.5), rand)).toBeCloseTo(smokeAge(3600 + 2.5, rand), 9);
    }
    expect(SMOKE_TIME_WRAP % SMOKE_LIFE).toBe(0);
    expect(smokeTime(-1)).toBeCloseTo(SMOKE_TIME_WRAP - 1, 9);
    expect(smokeTime(Number.NaN)).toBe(0);
  });

  it('steigt mit dem Alter, Seitenwind in Windrichtung, Deckkraft 0 an den Enden und höchstens `SMOKE_OPACITY`', () => {
    const lower = smokeOffset(0.2, 0.3);
    const higher = smokeOffset(0.8, 0.3);
    expect(higher[1]).toBeGreaterThan(lower[1]);
    expect(smokeOffset(1, 0.3)[1]).toBeCloseTo(1.15 * SMOKE_LIFE, 9);
    expect(higher[0]).toBeGreaterThan(0);
    expect(smokeAlpha(0)).toBe(0);
    expect(smokeAlpha(1)).toBe(0);
    for (const a of [0.05, 0.1, 0.3, 0.6]) expect(smokeAlpha(a)).toBeLessThanOrEqual(SMOKE_OPACITY + 1e-9);
    expect(smokeAlpha(0.2)).toBeCloseTo(SMOKE_OPACITY, 9);
    expect(smokeSize(1)).toBeGreaterThan(smokeSize(0));
  });

  it('der Shader-Text enthält dieselben Zahlen wie die Spiegel (Wind, Aufstieg, Lebensdauer, Größe)', () => {
    expect(SMOKE_VERTEX_BEGIN).toContain('/ 8.0');
    expect(SMOKE_VERTEX_BEGIN).toContain('0.9 * smokeT');
    expect(SMOKE_VERTEX_BEGIN).toContain('1.15 * smokeT');
    expect(SMOKE_VERTEX_BEGIN).toContain('0.35 * smokeT');
    expect(SMOKE_VERTEX_BEGIN).toContain('* 0.5;');
    expect(SMOKE_VERTEX_SIZE).toContain('0.7 + 3.3 * smokeAge');
  });
});

describe('Rauch: Auswahl und Puffer', () => {
  const chimneys = [0, 10, 0, 50, 10, 0, 500, 10, 0, 20, 10, 20];

  it('wählt die nächsten im Umkreis, höchstens `max`, nächster zuerst; Reichweite 0, Höhe und Obergrenze 0 geben nichts', () => {
    expect(chooseChimneys(chimneys, 0, 0, 0, 100, 10)).toEqual([0, 3, 1]);
    expect(chooseChimneys(chimneys, 0, 0, 0, 100, 2)).toEqual([0, 3]);
    expect(chooseChimneys(chimneys, 0, 0, 0, 0, 10)).toEqual([]);
    expect(chooseChimneys(chimneys, 0, 0, 120, 100, 10)).toEqual([]);
    expect(chooseChimneys(chimneys, 0, 0, 0, 100, 0)).toEqual([]);
  });

  it('füllt je Kamin `SMOKE_PER_CHIMNEY` Punkte mit der Lage des Kamins, Zufallszahlen in [0, 1), fest und gleichmäßig', () => {
    const positions = new Float32Array(3 * 40);
    const rands = new Float32Array(40);
    const chosen = [3, 1];
    const n = fillSmokePoints(positions, rands, chimneys, chosen, SMOKE_PER_CHIMNEY);
    expect(n).toBe(2 * SMOKE_PER_CHIMNEY);
    expect([positions[0], positions[1], positions[2]]).toEqual([20, 10, 20]);
    expect([positions[SMOKE_PER_CHIMNEY * 3], positions[SMOKE_PER_CHIMNEY * 3 + 1], positions[SMOKE_PER_CHIMNEY * 3 + 2]]).toEqual([50, 10, 0]);
    for (let i = 0; i < n; i++) {
      expect(rands[i]).toBeGreaterThanOrEqual(0);
      expect(rands[i]).toBeLessThan(1 + 1e-6);
    }
    const again = new Float32Array(40);
    fillSmokePoints(new Float32Array(3 * 40), again, chimneys, chosen, SMOKE_PER_CHIMNEY);
    expect(Array.from(again)).toEqual(Array.from(rands));
    // Die Punkte eines Kamins verteilen sich über das ganze Alter (Abstand 1/n).
    const ages = Array.from(rands.slice(0, SMOKE_PER_CHIMNEY)).map((r) => smokeAge(0, r)).sort((a, b) => a - b);
    for (let i = 1; i < ages.length; i++) expect(ages[i]! - ages[i - 1]!).toBeCloseTo(1 / SMOKE_PER_CHIMNEY, 5);
    // Der Puffer deckelt (Obergrenze).
    expect(fillSmokePoints(new Float32Array(3 * 5), new Float32Array(5), chimneys, [0, 1], SMOKE_PER_CHIMNEY)).toBe(5);
  });

  it('weiche Scheibe: Mitte deckend, Rand durchsichtig', () => {
    const px = smokePuffPixels(16);
    expect(px[(8 * 16 + 8) * 4 + 3]).toBeGreaterThan(200);
    expect(px[3]).toBe(0);
  });
});

describe('Kamine: Lage stimmt mit den Modellen überein', () => {
  it('Berghütte: Rauchöffnungen über den Kaminen (jeder zweite), Welt = gedrehte Lage', () => {
    for (const level of [1, 2, 3]) {
      const spots = lodgeSmokeSpots(level);
      const xs = lodgeChimneyXs(lodgeWidth(level), level);
      expect(xs).toHaveLength(level + 1);
      expect(spots).toHaveLength(Math.ceil(xs.length / 2));
      for (const spot of spots) expect(spot.y).toBeGreaterThan(LODGE_CHIMNEY_BASE + 3.5);
    }
    // Das Modell der Stufe 1 reicht mindestens bis zur Rauchöffnung (Kamin gebaut).
    const resources = createHutResources();
    const box = new THREE.Box3().setFromBufferAttribute(resources.partsFor('lodge', 1)[0]!.geometry.getAttribute('position') as THREE.BufferAttribute);
    expect(box.max.y).toBeGreaterThanOrEqual(lodgeSmokeSpots(1)[0]!.y - 0.3);
    expect(box.max.y).toBeLessThanOrEqual(lodgeSmokeSpots(1)[0]!.y + 2);
    resources.dispose();
    const world = chimneyWorld({ x: 3, y: 10, z: 0 }, { x: 100, z: 200 }, 50, Math.PI / 2);
    expect(world.x).toBeCloseTo(100, 9);
    expect(world.z).toBeCloseTo(200 - 3, 9);
    expect(world.y).toBe(60);
  });

  it('Hotel: Rauchöffnung über der gebauten Kaminkappe, folgt den Stockwerken', () => {
    for (const floors of [3, 4, 5]) {
      const spot = hotelSmokeSpot(floors);
      expect(spot.x).toBeCloseTo(HOTEL_WIDTH * 0.25, 9);
      expect(spot.z).toBeCloseTo(-(HOTEL_DEPTH / 2) * 0.3, 9);
      expect(spot.x).toBe(HOTEL_CHIMNEY_X);
      expect(spot.z).toBe(HOTEL_CHIMNEY_Z);
      expect(spot.y).toBeGreaterThan(hotelChimneyTop(floors) + 0.3);
      // Die Kaminkappe liegt im gebauten Modell: dort gibt es Eckpunkte knapp unter der Rauchöffnung, in Kaminnähe.
      const parts = buildHotelParts(floors, HOTEL_WIDTH, HOTEL_DEPTH);
      const position = parts.solid.getAttribute('position') as THREE.BufferAttribute;
      let top = -Infinity;
      for (let i = 0; i < position.count; i++) {
        if (Math.abs(position.getX(i) - spot.x) < 0.5 && Math.abs(position.getZ(i) - spot.z) < 0.5) top = Math.max(top, position.getY(i));
      }
      expect(top).toBeGreaterThan(spot.y - 0.6);
      expect(top).toBeLessThan(spot.y);
      parts.solid.dispose();
      parts.glow.dispose();
    }
  });
});
