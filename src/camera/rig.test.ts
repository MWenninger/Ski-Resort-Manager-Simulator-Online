import { describe, expect, it } from 'vitest';
import { createFixtureTerrain } from '../core/testing/fixture';
import {
  MIN_CLEARANCE,
  MIN_DISTANCE,
  cameraPose,
  clampRig,
  defaultRig,
  dragPanRig,
  maxDistance,
  panRig,
  PITCH_BIAS_LIMIT,
  PITCH_NEAR,
  PITCH_NEAR_DISTANCE,
  pitchOf,
  screenYOf,
  smoothRig,
  START_FOCUS_SCREEN_Y,
  startRig,
  targetLimit,
  zoomRig,
} from './rig';

const terrain = createFixtureTerrain();

describe('Kamera-Gestell', () => {
  it('startet vor dem Berg: Kamera auf der +z-Seite, über dem Ziel, Blick nach unten', () => {
    const rig = defaultRig(terrain);
    const pose = cameraPose(terrain, rig);
    expect(pose.position.z).toBeGreaterThan(pose.target.z);
    expect(pose.position.y).toBeGreaterThan(pose.target.y);
    expect(pose.position.x).toBeCloseTo(pose.target.x, 6);
    const degrees = (pitchOf(terrain, rig) * 180) / Math.PI;
    expect(degrees).toBeGreaterThanOrEqual(25);
    expect(degrees).toBeLessThanOrEqual(65);
  });

  it('Startansicht zeigt den Parkplatz im unteren Bilddrittel, über der Werkzeugleiste', () => {
    const focus = terrain.arrival;
    const rig = startRig(terrain, focus, 45);
    const y = screenYOf(terrain, rig, { x: focus.x, y: terrain.heightAt(focus.x, focus.z), z: focus.z }, 45);
    expect(y).toBeCloseTo(START_FOCUS_SCREEN_Y, 2);
    // Der Berg liegt dahinter: Ziel bergwärts (−z) vom Parkplatz.
    expect(rig.z).toBeLessThan(focus.z);
    expect(startRig(terrain, null, 45)).toEqual(clampRig(terrain, defaultRig(terrain)));
  });

  it('hält Ziel, Zoom und Neigung in den Grenzen', () => {
    const rig = clampRig(terrain, { x: 99999, z: -99999, distance: 1, yaw: 3, pitchBias: 5 });
    // Das Ziel darf etwas über den Kartenrand hinaus, damit der Rand selbst in die Bildmitte passt.
    expect(rig.x).toBe(targetLimit(terrain).x);
    expect(rig.z).toBe(-targetLimit(terrain).z);
    expect(targetLimit(terrain).x).toBeGreaterThan(terrain.width / 2);
    expect(targetLimit(terrain).z).toBeGreaterThan(terrain.depth / 2);
    expect(rig.distance).toBe(MIN_DISTANCE);
    expect(rig.pitchBias).toBeLessThan(1);
    expect(clampRig(terrain, { ...rig, distance: 1e9 }).distance).toBe(maxDistance(terrain));
  });

  it('bleibt nie unter dem Gelände, auch von hinten über dem Gipfel', () => {
    for (let yaw = 0; yaw < Math.PI * 2; yaw += 0.3) {
      for (const distance of [MIN_DISTANCE, 150, 600, 1400]) {
        for (const z of [-500, -200, 0, 300]) {
          const pose = cameraPose(terrain, clampRig(terrain, { x: 0, z, distance, yaw, pitchBias: -0.4 }));
          expect(pose.position.y).toBeGreaterThanOrEqual(terrain.heightAt(pose.position.x, pose.position.z) + MIN_CLEARANCE - 1e-6);
        }
      }
    }
  });

  it('verschiebt relativ zur Blickrichtung', () => {
    const rig = { x: 0, z: 0, distance: 500, yaw: 0, pitchBias: 0 };
    const ahead = panRig(rig, 0, 100);
    expect(ahead.z).toBeCloseTo(-100);
    expect(ahead.x).toBeCloseTo(0);
    const turned = panRig({ ...rig, yaw: Math.PI / 2 }, 0, 100);
    expect(turned.x).toBeCloseTo(-100);
    expect(turned.z).toBeCloseTo(0);
    expect(panRig(rig, 100, 0).x).toBeCloseTo(100);
  });

  it('Ziehen bewegt die Welt mit der Maus (Ziel läuft gegenläufig)', () => {
    const rig = { x: 0, z: 0, distance: 500, yaw: 0, pitchBias: 0 };
    const dragged = dragPanRig(terrain, rig, 100, 0, 800, 45);
    expect(dragged.x).toBeLessThan(0);
    // Nach unten ziehen holt das Entferntere (Richtung -z) zur Bildmitte
    expect(dragPanRig(terrain, rig, 0, 100, 800, 45).z).toBeLessThan(0);
  });

  it('zoomt zum Ankerpunkt hin und begrenzt den Zoom', () => {
    const rig = { x: 0, z: 0, distance: 800, yaw: 0, pitchBias: 0 };
    const zoomed = zoomRig(terrain, rig, 0.5, { x: 100, z: -100 });
    expect(zoomed.distance).toBeCloseTo(400);
    expect(zoomed.x).toBeCloseTo(50);
    expect(zoomed.z).toBeCloseTo(-50);
    expect(zoomRig(terrain, rig, 0.0001, null).distance).toBe(MIN_DISTANCE);
    expect(zoomRig(terrain, rig, 1000, null).distance).toBe(maxDistance(terrain));
  });

  it('neigt beim Heranzoomen flacher', () => {
    const near = pitchOf(terrain, { x: 0, z: 0, distance: MIN_DISTANCE, yaw: 0, pitchBias: 0 });
    const far = pitchOf(terrain, { x: 0, z: 0, distance: maxDistance(terrain), yaw: 0, pitchBias: 0 });
    expect(near).toBeLessThan(far);
  });

  it('Nahgrenze 30 m: unter 60 m bleibt die Neigung bei PITCH_NEAR, darüber steigt sie stetig (kein Kippen)', () => {
    expect(MIN_DISTANCE).toBe(30);
    const at = (distance: number): number => pitchOf(terrain, { x: 0, z: 0, distance, yaw: 0, pitchBias: 0 });
    expect(at(MIN_DISTANCE)).toBeCloseTo(PITCH_NEAR, 9);
    expect(at(PITCH_NEAR_DISTANCE)).toBeCloseTo(PITCH_NEAR, 9);
    let last = at(MIN_DISTANCE);
    for (let d = MIN_DISTANCE; d <= 2000; d *= 1.05) {
      const pitch = at(d);
      expect(pitch).toBeGreaterThanOrEqual(last - 1e-12);
      expect(pitch - last).toBeLessThan(0.02);
      last = pitch;
    }
  });

  it('die Kamera bleibt auch bei 30 m Abstand über dem Gelände und deutlich hinter der Nahebene 4', () => {
    for (let yaw = 0; yaw < Math.PI * 2; yaw += 0.5) {
      const pose = cameraPose(terrain, clampRig(terrain, { x: 0, z: -300, distance: MIN_DISTANCE, yaw, pitchBias: -PITCH_BIAS_LIMIT }));
      expect(pose.position.y).toBeGreaterThanOrEqual(terrain.heightAt(pose.position.x, pose.position.z) + MIN_CLEARANCE - 1e-6);
    }
  });

  it('glättet zum Ziel hin und erreicht es', () => {
    const goal = { x: 100, z: -50, distance: 300, yaw: 1, pitchBias: 0.1 };
    let rig = { x: 0, z: 0, distance: 900, yaw: 0, pitchBias: 0 };
    const first = smoothRig(rig, goal, 0.016);
    expect(first.x).toBeGreaterThan(0);
    expect(first.x).toBeLessThan(100);
    for (let i = 0; i < 600; i++) rig = smoothRig(rig, goal, 0.016);
    expect(rig).toEqual(goal);
    // dt = 0 ändert nichts
    expect(smoothRig({ ...goal, x: 0 }, goal, 0).x).toBe(0);
  });
});
