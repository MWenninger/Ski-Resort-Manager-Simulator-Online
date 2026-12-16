import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Quality } from '../app/settings';
import { flowSeed, polylineTable } from './flow-seeds';
import { GUEST_LIFE_LIMITS, NearGuests } from './guest-swing';
import { createGuestTracks } from './guest-tracks-render';

const TABLE = polylineTable([
  { x: 0, z: 0 },
  { x: 0, z: 600 },
]);
const ground = (x: number, z: number): number => 100 - 0.3 * z + 0.01 * x;

/** Füllt `count` nahe Gäste in einer Reihe auf der Piste (Kamera bei (0, 100)). */
function fill(near: NearGuests, count: number, quality: Quality): void {
  near.begin(true, 0, 100, 1, GUEST_LIFE_LIMITS[quality].guests);
  for (let i = 0; i < count; i++) {
    const seed = flowSeed(`p#${i}`);
    const slot = near.claim(i * 4 + 1);
    if (!slot) continue;
    slot.table = TABLE;
    slot.seed = seed;
    slot.along = 100 + i * 3;
    slot.width = 30;
    slot.speed = 7;
    slot.weight = 1;
    slot.x = 0;
    slot.y = ground(0, slot.along);
    slot.z = slot.along;
    slot.dirX = 0;
    slot.dirZ = 1;
    slot.heading = 0;
    slot.lean = 0.5;
    slot.key = i;
  }
}

describe('Spuren und Staub der Gäste (ohne GPU)', () => {
  it('zwei Objekte mit festen Namen, nur im Fahrmodus mit Gästen sichtbar', () => {
    const scene = new THREE.Scene();
    const tracks = createGuestTracks(scene, () => 'high');
    expect(scene.children).toContain(tracks.trails);
    expect(scene.children).toContain(tracks.dust);
    expect(tracks.trails.name).toBe('guest-trails');
    expect(tracks.dust.name).toBe('guest-spray');
    expect(tracks.trails.visible).toBe(false);
    const near = new NearGuests();
    near.begin(false, 0, 0, 1, 12);
    tracks.update(near, ground, 1 / 60);
    expect(tracks.trails.visible).toBe(false);
    expect(tracks.dust.visible).toBe(false);
    tracks.dispose();
    expect(scene.children).not.toContain(tracks.trails);
  });

  it('Spur: je naher Gast ein Block, nur so viele wie die Stufe erlaubt; auf niedrig nichts', () => {
    const near = new NearGuests();
    for (const quality of ['low', 'medium', 'high'] as const) {
      const scene = new THREE.Scene();
      const tracks = createGuestTracks(scene, () => quality);
      fill(near, 14, quality);
      tracks.update(near, ground, 1 / 60);
      const expected = Math.min(14, GUEST_LIFE_LIMITS[quality].guests);
      expect(tracks.trails.visible).toBe(expected > 0);
      if (expected > 0) {
        const indicesPerGuest = (tracks.trails.geometry.getIndex()!.count) / 16;
        expect(tracks.trails.geometry.drawRange.count).toBe(expected * indicesPerGuest);
      }
      tracks.dispose();
    }
  });

  it('Spur: Punkte folgen dem Gelände, liegen hinter dem Gast und werden zum Ende hin durchsichtig', () => {
    const scene = new THREE.Scene();
    const near = new NearGuests();
    const tracks = createGuestTracks(scene, () => 'high');
    fill(near, 1, 'high');
    tracks.update(near, ground, 1 / 60);
    const position = tracks.trails.geometry.getAttribute('position') as THREE.BufferAttribute;
    const color = tracks.trails.geometry.getAttribute('color') as THREE.BufferAttribute;
    // Erster Spurpunkt (Block 0): in der Nähe des Gastes bei z = 100.
    expect(position.getZ(0)).toBeGreaterThan(95);
    expect(position.getZ(0)).toBeLessThan(105);
    // Höhe = Boden + kleiner Abstand.
    expect(position.getY(0)).toBeCloseTo(ground(position.getX(0), position.getZ(0)) + 0.04, 3);
    // Spur zieht sich zu kleineren z (hinter den Gast, Gast fährt nach +z).
    const lastSample = 17 * 8;
    expect(position.getZ(lastSample)).toBeLessThan(position.getZ(0));
    // Alpha der äußeren Linie nimmt zum Ende hin ab.
    expect(color.getW(1)).toBeGreaterThan(color.getW(lastSample + 1));
    tracks.dispose();
  });

  it('Staub: Kurvenlage und Tempo lösen Partikel aus, deterministisch, begrenzt; ohne Fahrmodus verschwindet er', () => {
    const run = (): number[] => {
      const scene = new THREE.Scene();
      const near = new NearGuests();
      const tracks = createGuestTracks(scene, () => 'high');
      const counts: number[] = [];
      for (let i = 0; i < 120; i++) {
        fill(near, 12, 'high');
        tracks.update(near, ground, 1 / 60);
        counts.push((tracks.dust.geometry.getAttribute('position') as THREE.BufferAttribute).count && tracks.dust.geometry.drawRange.count);
      }
      expect(Math.max(...counts)).toBeGreaterThan(5);
      expect(Math.max(...counts)).toBeLessThanOrEqual(GUEST_LIFE_LIMITS.high.dust);
      expect(tracks.dust.visible).toBe(true);
      near.begin(false, 0, 100, 1, 12);
      tracks.update(near, ground, 1 / 60);
      expect(tracks.dust.visible).toBe(false);
      tracks.dispose();
      return counts;
    };
    expect(run()).toEqual(run());
  });

  it('Pause (Anzeigefaktor 0 → Tempo 0): kein neuer Staub', () => {
    const scene = new THREE.Scene();
    const near = new NearGuests();
    const tracks = createGuestTracks(scene, () => 'high');
    for (let i = 0; i < 30; i++) {
      fill(near, 6, 'high');
      for (let k = 0; k < near.count; k++) (near.at(k) as { speed: number }).speed = 0;
      tracks.update(near, ground, 1 / 60);
    }
    expect(tracks.dust.visible).toBe(false);
    tracks.dispose();
  });
});
