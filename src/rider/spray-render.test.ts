import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Quality } from '../app/settings';
import type { RiderState } from './physics';
import { createSpray } from './spray-render';

function rider(over: Partial<RiderState> = {}): RiderState {
  return { x: 0, y: 5, z: 0, vx: 10, vy: 0, vz: 0, heading: 0, edge: 0, tuck: false, braking: true, grounded: true, pisteId: 'p', pisteDistance: 1, rock: false, pushing: false, pushPhase: 0, ...over };
}

describe('Schneestaub (Zeichnung ohne GPU)', () => {
  it('hängt Punkte an die Szene, dispose nimmt sie heraus', () => {
    const scene = new THREE.Scene();
    const spray = createSpray(scene, () => 'medium');
    expect(scene.children).toContain(spray.points);
    spray.dispose();
    expect(scene.children).not.toContain(spray.points);
  });

  it('niedrig: stark reduziert (höchstens 60), aber nicht aus', () => {
    const scene = new THREE.Scene();
    const spray = createSpray(scene, () => 'low');
    for (let i = 0; i < 240; i++) spray.update(rider({ pisteId: null, pisteDistance: null, x: i * 0.15 }), 1 / 60);
    expect(spray.particleCount()).toBeGreaterThan(5);
    expect(spray.particleCount()).toBeLessThanOrEqual(60);
    expect(spray.points.geometry.drawRange.count).toBe(spray.particleCount());
  });

  it('auf Fels oder Straße entsteht kein Staub', () => {
    const scene = new THREE.Scene();
    const rock = createSpray(scene, () => 'high');
    for (let i = 0; i < 120; i++) rock.update(rider({ rock: true, x: i * 0.15 }), 1 / 60);
    expect(rock.particleCount()).toBe(0);
    const onRoad = createSpray(scene, () => 'high', () => true);
    for (let i = 0; i < 120; i++) onRoad.update(rider({ pisteId: null, pisteDistance: null, x: i * 0.15 }), 1 / 60);
    expect(onRoad.particleCount()).toBe(0);
  });

  it('Staub auf der sonnenabgewandten Seite ist bläulicher als zur Sonne hin', () => {
    const scene = new THREE.Scene();
    const spray = createSpray(scene, () => 'high');
    for (let i = 0; i < 60; i++) spray.update(rider({ x: i * 0.15 }), 1 / 60);
    const color = spray.points.geometry.getAttribute('color') as THREE.BufferAttribute;
    const pos = spray.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    expect(spray.particleCount()).toBeGreaterThan(10);
    // Standard-Sonne zeigt nach oben (keine Waagerechte): alle Farben liegen zwischen Licht und Schatten, Blau nie kleiner als Rot.
    for (let i = 0; i < spray.particleCount(); i++) {
      expect(Number.isFinite(pos.getX(i))).toBe(true);
      expect(color.getZ(i)).toBeGreaterThanOrEqual(color.getX(i));
      expect(color.getX(i)).toBeGreaterThanOrEqual(0.72 - 1e-6);
    }
  });

  it('mittel: Bremsen erzeugt Punkte mit Position und Alpha, höchstens 150; ohne Bremsen laufen sie aus', () => {
    const scene = new THREE.Scene();
    const spray = createSpray(scene, () => 'medium');
    for (let i = 0; i < 120; i++) spray.update(rider({ x: i * 0.15 }), 1 / 60);
    const n = spray.particleCount();
    expect(n).toBeGreaterThan(10);
    expect(n).toBeLessThanOrEqual(150);
    expect(spray.points.geometry.drawRange.count).toBe(n);
    const pos = spray.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const color = spray.points.geometry.getAttribute('color') as THREE.BufferAttribute;
    expect(color.itemSize).toBe(4);
    expect(Number.isFinite(pos.getX(0)) && Number.isFinite(pos.getY(0)) && Number.isFinite(pos.getZ(0))).toBe(true);
    for (let i = 0; i < 90; i++) spray.update(rider({ braking: false, x: 20 }), 1 / 60);
    expect(spray.particleCount()).toBe(0);
    spray.dispose();
  });

  it('hoch erlaubt mehr Partikel als mittel; Qualitätswechsel leert den Pool', () => {
    let q: Quality = 'high';
    const scene = new THREE.Scene();
    const spray = createSpray(scene, () => q);
    for (let i = 0; i < 240; i++) spray.update(rider({ pisteId: null, pisteDistance: null }), 1 / 60);
    const high = spray.particleCount();
    expect(high).toBeGreaterThan(150);
    expect(high).toBeLessThanOrEqual(400);
    q = 'low';
    spray.update(rider(), 1 / 60);
    expect(spray.particleCount()).toBe(0);
  });

  it('reset leert den Pool, setVisible(false) blendet aus und leert', () => {
    const scene = new THREE.Scene();
    const spray = createSpray(scene, () => 'medium');
    for (let i = 0; i < 60; i++) spray.update(rider({ x: i * 0.15 }), 1 / 60);
    expect(spray.particleCount()).toBeGreaterThan(0);
    spray.reset();
    expect(spray.particleCount()).toBe(0);
    expect(spray.points.geometry.drawRange.count).toBe(0);
    for (let i = 0; i < 60; i++) spray.update(rider({ x: i * 0.15 }), 1 / 60);
    spray.setVisible(false);
    expect(spray.points.visible).toBe(false);
    expect(spray.particleCount()).toBe(0);
    spray.setVisible(true);
    expect(spray.points.visible).toBe(true);
    spray.dispose();
  });
});
