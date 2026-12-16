import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Quality } from '../app/settings';
import type { Lift } from '../core/state';
import { createDragTrack, DRAG_TRACK_LIFT, type DragTrackSource } from './drag-track-render';

function lift(over: Partial<Lift> = {}): Lift {
  return { id: 'd1', type: 'drag', bottom: { x: 0, z: 0 }, top: { x: 0, z: 200 }, capacityPerMinute: 10, speed: 2, builtAt: 0, feeder: true, usage: { perMinute: [], lastMinute: 0, since: 0 }, ...over } as Lift;
}

function setup(lifts: Lift[], quality: Quality = 'high') {
  const scene = new THREE.Scene();
  let revision = 1;
  let groundOffset = 0;
  let listener: (() => void) | null = null;
  const source: DragTrackSource = {
    lifts: () => lifts,
    terrainRevision: () => revision,
    ground: (x, z) => 50 - 0.2 * z + x * 0.01 + groundOffset,
    onGroundChange: (l) => {
      listener = l;
      return () => {
        listener = null;
      };
    },
    quality: () => quality,
  };
  const track = createDragTrack(scene, source);
  return { scene, track, bump: () => revision++, raise: (d: number) => { groundOffset = d; listener?.(); }, hasListener: () => listener !== null };
}

describe('Schlepplift-Spur (Zeichnung ohne GPU)', () => {
  it('ein Netz mit festem Namen, nur im Fahrmodus sichtbar; dispose meldet ab', () => {
    const { scene, track, hasListener } = setup([lift()]);
    expect(track.mesh.name).toBe('drag-track');
    expect(track.mesh.visible).toBe(false);
    track.update(false);
    expect(track.mesh.visible).toBe(false);
    track.update(true);
    expect(track.mesh.visible).toBe(true);
    expect(hasListener()).toBe(true);
    track.dispose();
    expect(hasListener()).toBe(false);
    expect(scene.children).not.toContain(track.mesh);
  });

  it('ohne Schlepplift unsichtbar, auf niedrig aus', () => {
    const none = setup([lift({ type: 'chair4' })]);
    none.track.update(true);
    expect(none.track.mesh.visible).toBe(false);
    const low = setup([lift()], 'low');
    low.track.update(true);
    expect(low.track.mesh.visible).toBe(false);
  });

  it('Höhen folgen dem Boden und werden bei Bodenwechsel neu gelesen', () => {
    const { track, raise } = setup([lift()]);
    track.update(true);
    const position = track.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const y0 = position.getY(0);
    expect(y0).toBeCloseTo(50 - 0.2 * position.getZ(0) + position.getX(0) * 0.01 + DRAG_TRACK_LIFT, 6);
    raise(2);
    track.update(true);
    expect((track.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).getY(0)).toBeCloseTo(y0 + 2, 6);
  });

  it('baut nur bei geänderter Kennung neu; Eckpunkte und Indizes passen zusammen', () => {
    const { track, bump } = setup([lift(), lift({ id: 'd2', bottom: { x: 50, z: 0 }, top: { x: 50, z: 120 } })]);
    track.update(true);
    const first = track.mesh.geometry.getAttribute('position');
    track.update(true);
    expect(track.mesh.geometry.getAttribute('position')).toBe(first);
    bump();
    track.update(true);
    expect(track.mesh.geometry.getAttribute('position')).not.toBe(first);
    const index = track.mesh.geometry.getIndex()!;
    const verts = (track.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).count;
    for (let i = 0; i < index.count; i++) expect(index.getX(i)).toBeLessThan(verts);
    expect(track.mesh.geometry.drawRange.count).toBe(index.count);
  });
});
